/**
 * Publishing an entity (safety rules 4 and 5). A publish moves every item to its newest version, so it takes every
 * waiting draft live, whoever saved it. It's refused while drafts are waiting that the call didn't write in the same
 * plan or list as checked, or while an item's history can't be read (unless `allowUnverified`). It also resets the
 * entity's publish time, which pages show as a post's date unless a `published` date-time item exists: the plan warns
 * when there's none.
 */

import { Endpoint, isBaackApiError, type BaackClient, type Entity } from '@baack-software/baack-ts-client';
import { sleep } from './api.ts';
import { recorded, type Audit } from './audit.ts';
import { parseEntityName, readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError } from './errors.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { fingerprint, itemKey, readEntityState, type EntityState, type ItemState } from './state.ts';

export interface WriteContext {
  client: BaackClient;
  apiUrl: string;
  audit: Audit;
}

export const PUBLISHED_KEY = itemKey('dateTime', 'published', 0);

/** An entity as a write plan shows it. */
export interface EntityHeader {
  urn: string;
  name: string;
  path?: string;
  language: string;
  variant: string;
  status: Entity['status'];
  publishTimestamp: string | null;
}

export function headerOf(entity: Entity): EntityHeader {
  const path = parseEntityName(entity.name).path;
  return {
    urn: entity.urn,
    name: entity.name,
    ...(path ? { path } : {}),
    language: entity.language,
    variant: entity.variant ?? '',
    status: entity.status,
    publishTimestamp: entity.publishTimestamp ?? null,
  };
}

/** A waiting draft: what is live, what would go live, and whether the call has it covered. */
export interface DraftReport {
  key: string;
  live: unknown;
  latest: unknown;
  /** This call writes it, or lists it in checkedDrafts. */
  covered: boolean;
}

/** Whether a list of keys names an item, as `kind name:sortOrder` or `name:sortOrder`. */
export function names(listed: Iterable<string>, item: Pick<ItemState, 'key' | 'name' | 'sortOrder'>): boolean {
  for (const entry of listed) {
    const trimmed = entry.trim();
    if (trimmed === item.key || trimmed === `${item.name}:${item.sortOrder}`) return true;
  }
  return false;
}

const valueOf = (summary: Record<string, unknown>) => {
  const { kind: _kind, name: _name, sortOrder: _sortOrder, urn: _urn, isPublished: _p, createdTimestamp: _c, ...rest } = summary;
  return rest;
};

/**
 * The checks before a publish: the drafts it would take live, which of them the call covers (`covered` keys: written
 * by this plan or already matching it; or listed in `checkedDrafts`), and what blocks it.
 */
export function publishChecks(
  state: EntityState,
  covered: Set<string>,
  checkedDrafts: string[],
  allowUnverified: boolean,
): { drafts: DraftReport[]; unverified: string[]; blocked: string[]; warnings: string[] } {
  const drafts: DraftReport[] = [];
  const unverified: string[] = [];
  for (const item of state.items.values()) {
    if (!item.verified) unverified.push(item.key);
    if (!item.hasDraft) continue;
    drafts.push({
      key: item.key,
      live: valueOf(item.live),
      latest: valueOf(item.latest),
      covered: covered.has(item.key) || names(checkedDrafts, item),
    });
  }
  const blocked: string[] = [];
  const warnings: string[] = [];
  const uncovered = drafts.filter((draft) => !draft.covered).map((draft) => draft.key);
  if (uncovered.length) {
    blocked.push(
      `Publishing would take drafts live that this call didn't write: ${uncovered.join(', ')}. ` +
        'Check them (each draft\'s live and latest values are in the plan) and list them in checkedDrafts to publish them.',
    );
  }
  if (unverified.length) {
    const message = `No history could be read for ${unverified.join(', ')}, so their drafts are unknown.`;
    if (allowUnverified) warnings.push(message);
    else blocked.push(`${message} Pass allowUnverified to publish anyway.`);
  }
  if (state.entity.status === 'PUBLISH') blocked.push('A publish of this entity is already in progress.');
  if (!state.items.has(PUBLISHED_KEY)) {
    warnings.push(
      'The entity has no published date-time item, so publishing moves the date pages show for it (its publish time) ' +
        'to now. If it is a post or page with a date, call set_published_date first.',
    );
  }
  return { drafts, unverified, blocked, warnings };
}

/** Requests a publish and waits for it to finish. Answers the entity's status after. */
export async function publishEntity(
  ctx: WriteContext,
  tool: string,
  planId: string,
  urn: string,
): Promise<Entity['status']> {
  const entity = await ctx.client.read<Entity>(Endpoint.ENTITY, urn);
  if (!entity.owner?.urn) throw new BaackMcpError('NO_OWNER', `Entity ${urn} came back without its owner.`);
  await recorded(
    ctx.audit,
    {
      tool,
      planId,
      action: 'publish',
      endpoint: Endpoint.ENTITY,
      urn,
      before: { status: entity.status, publishTimestamp: entity.publishTimestamp ?? null },
    },
    () =>
      ctx.client.update<Entity>(Endpoint.ENTITY, urn, {
        owner: { urn: entity.owner!.urn },
        name: entity.name,
        language: entity.language,
        variant: entity.variant ?? '',
        status: 'PUBLISH',
      }),
  );
  let status: Entity['status'] = 'PUBLISH';
  for (const delay of [250, 500, 1_000, 2_000, 4_000, 8_000, 16_000]) {
    status = (await ctx.client.read<Entity>(Endpoint.ENTITY, urn)).status;
    if (status !== 'PUBLISH') break;
    await sleep(delay);
  }
  return status;
}

/**
 * Finds the entity a write is about: its URN, or undefined when a path has no exact match (none, or only a fallback
 * to another language, variant or entity). A URN that can't be read is an error.
 */
export async function findEntity(client: BaackClient, locator: EntityLocator): Promise<Entity | undefined> {
  try {
    return await readEntity(client, locator);
  } catch (error) {
    if ('urn' in locator) throw error;
    if (isBaackApiError(error) && error.status === 404) return undefined;
    if (error instanceof BaackMcpError && error.code === 'ENTITY_MISMATCH') return undefined;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// publish_entity
// ---------------------------------------------------------------------------------------------------------------------

export interface PublishArgs {
  entity: EntityLocator;
  /** Waiting drafts the caller has checked and means to publish, as `kind name:sortOrder` or `name:sortOrder`. */
  checkedDrafts?: string[] | undefined;
  allowUnverified?: boolean | undefined;
}

export interface PublishPlan extends PlanBase {
  entity: EntityHeader;
  /** False when there's nothing to publish: the entity is published and nothing is waiting. */
  willPublish: boolean;
  drafts: DraftReport[];
}

export async function planPublish(ctx: WriteContext, args: PublishArgs): Promise<PublishPlan> {
  const entity = await readEntity(ctx.client, args.entity);
  const state = await readEntityState(ctx.client, entity.urn);
  const checks = publishChecks(state, new Set(), args.checkedDrafts ?? [], args.allowUnverified ?? false);
  const willPublish = state.entity.status !== 'PUBLISHED' || checks.drafts.length > 0;
  const changes = { entity: headerOf(state.entity), willPublish, drafts: checks.drafts };
  return {
    planId: planIdOf({ tool: 'publish_entity', args, apiUrl: ctx.apiUrl, changes, state: fingerprint(state) }),
    tool: 'publish_entity',
    ...changes,
    blocked: checks.blocked,
    warnings: willPublish ? checks.warnings : ['Nothing to publish: the entity is published and no drafts are waiting.'],
  };
}

export async function applyPublish(ctx: WriteContext, args: PublishArgs, planId: string | undefined) {
  const plan = checkApply(await planPublish(ctx, args), planId);
  if (!plan.willPublish) return { applied: false, plan, status: plan.entity.status };
  const status = await publishEntity(ctx, plan.tool, plan.planId, plan.entity.urn);
  const after = await readEntityState(ctx.client, plan.entity.urn);
  const stillWaiting = [...after.items.values()].filter((item) => item.hasDraft).map((item) => item.key);
  return {
    applied: true,
    status,
    entity: headerOf(after.entity),
    published: plan.drafts.map((draft) => draft.key),
    ...(stillWaiting.length ? { stillWaiting } : {}),
  };
}
