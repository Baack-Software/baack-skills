/**
 * rename_entity: moves an entity to another path in place, keeping its URN, items, history, status and its place in
 * entity lists, for a page whose address changes. Ported from the site's rename script.
 *
 * The API refuses to rename a published entity, so `viaDraft` takes it back to draft, renames it and publishes it
 * again; refused while drafts are waiting on it, which that publish would take live. The old address needs a redirect
 * where the site is served, and links to it a replace_in_content (href). Renaming back undoes it.
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { sleep } from './api.ts';
import { FileAudit, recorded } from './audit.ts';
import { normalisePath, parseEntityName, readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError } from './errors.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { findEntity, headerOf, PUBLISHED_KEY, type EntityHeader, type WriteContext } from './publish.ts';
import { fingerprint, readEntityState } from './state.ts';

export interface RenameArgs {
  entity: EntityLocator;
  toPath: string;
  /** For a published entity: take it to draft, rename it and publish it again. */
  viaDraft?: boolean | undefined;
}

export interface RenamePlan extends PlanBase {
  entity: EntityHeader;
  from: string;
  to: string;
  /** The entity's full name after, with its company's prefix. */
  toName: string;
  viaDraft: boolean;
}

const TOOL = 'rename_entity';

export async function planRename(ctx: WriteContext, args: RenameArgs): Promise<RenamePlan> {
  const entity = await readEntity(ctx.client, args.entity);
  const state = await readEntityState(ctx.client, entity.urn);
  const parsed = parseEntityName(entity.name);
  const blocked: string[] = [];
  const warnings: string[] = [];
  const to = normalisePath(args.toPath);
  const toName = parsed.kind === 'content' ? `/${parsed.company}/content${to === '/' ? '' : to}` : '';
  if (parsed.kind !== 'content') blocked.push(`${entity.name} isn't page content (it's a ${parsed.kind} entity): only content is renamed by path.`);
  if (parsed.path === to) blocked.push(`The entity is at ${to} already.`);

  const taken = await findEntity(ctx.client, { path: to, language: entity.language, variant: entity.variant ?? '' });
  if (taken) blocked.push(`${to} has a ${entity.language} entity already: ${taken.urn}.`);

  const published = entity.status !== 'DRAFT_UNPUBLISHED';
  const drafts = [...state.items.values()].filter((item) => item.hasDraft).map((item) => item.key);
  if (published && !args.viaDraft) {
    blocked.push('A published entity can\'t be renamed in place: viaDraft takes it to draft, renames it and publishes it again.');
  }
  if (published && args.viaDraft) {
    if (drafts.length || entity.status === 'PUBLISHED_WITH_DRAFTS') {
      blocked.push(`Drafts are waiting (${drafts.join(', ') || 'by its status'}), and publishing it again would take them live: publish or discard them first.`);
    }
    if (entity.status === 'PUBLISH') blocked.push('A publish of this entity is in progress.');
    warnings.push('The entity is unpublished for a moment while it is renamed, then published again.');
    if (!state.items.has(PUBLISHED_KEY)) {
      warnings.push('Publishing it again moves its publish time, which pages show as its date with no published item: call set_published_date first for a dated page.');
    }
  }
  warnings.push(`The old address ${parsed.path ?? entity.name} needs a redirect where the site is served, and links to it a replace_in_content on their hrefs.`);

  const changes = { entity: headerOf(entity), from: parsed.path ?? entity.name, to, toName, viaDraft: published && Boolean(args.viaDraft) };
  return {
    planId: planIdOf({ tool: TOOL, args, apiUrl: ctx.apiUrl, changes, state: fingerprint(state) }),
    tool: TOOL,
    ...changes,
    blocked,
    warnings,
  };
}

export async function applyRename(ctx: WriteContext, args: RenameArgs, planId: string | undefined) {
  const plan = checkApply(await planRename(ctx, args), planId);
  const urn = plan.entity.urn;
  const entity = await ctx.client.read<Entity>(Endpoint.ENTITY, urn);
  if (!entity.owner?.urn) throw new BaackMcpError('NO_OWNER', `Entity ${urn} came back without its owner.`);
  const put = (step: string, fields: Partial<Entity>) =>
    recorded(
      ctx.audit,
      { tool: TOOL, planId: plan.planId, action: step === 'publish' ? 'publish' : 'update', endpoint: Endpoint.ENTITY, urn, key: step, before: { name: entity.name, status: entity.status } },
      () =>
        ctx.client.update<Entity>(Endpoint.ENTITY, urn, {
          urn,
          owner: { urn: entity.owner!.urn },
          name: entity.name,
          language: entity.language,
          variant: entity.variant ?? '',
          status: entity.status,
          ...fields,
        }),
    );

  try {
    if (plan.viaDraft) {
      const draft = await put('to draft', { status: 'DRAFT_UNPUBLISHED' });
      if (draft.status !== 'DRAFT_UNPUBLISHED') throw new BaackMcpError('RENAME_FAILED', `Taking it to draft answered ${draft.status}.`);
    }
    // Only an unpublished entity is renamed: one never published, or one taken to draft above.
    await put('rename', { name: plan.toName, status: 'DRAFT_UNPUBLISHED' });
    if (plan.viaDraft) await put('publish', { name: plan.toName, status: 'PUBLISH' });
  } catch (error) {
    const now = await ctx.client.read<Entity>(Endpoint.ENTITY, urn).catch(() => undefined);
    throw new BaackMcpError(
      'RENAME_FAILED',
      `The rename stopped part way: the entity is now ${now?.name ?? 'unknown'}, ${now?.status ?? 'status unknown'}. ` +
        `${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let after = await ctx.client.read<Entity>(Endpoint.ENTITY, urn);
  for (const delay of [250, 500, 1_000, 2_000, 4_000, 8_000]) {
    if (after.status !== 'PUBLISH') break;
    await sleep(delay);
    after = await ctx.client.read<Entity>(Endpoint.ENTITY, urn);
  }
  if (after.name !== plan.toName) {
    throw new BaackMcpError('RENAME_FAILED', `The entity is named ${after.name}, not ${plan.toName}.`);
  }
  return {
    applied: true,
    entity: headerOf(after),
    from: plan.from,
    to: plan.to,
    ...(after.status !== entity.status ? { statusChanged: `${entity.status} > ${after.status}` } : {}),
    undo: `rename_entity from ${plan.to} to ${plan.from}${plan.viaDraft ? ' with viaDraft' : ''}`,
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
