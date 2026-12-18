/**
 * Entity lists: ordered collections of entity references. Responses are shallow, so each entry carries only its
 * entity's URN; `hydrate` reads each entry's view for its name, language and status.
 */

import { Endpoint, type BaackClient, type Entity, type EntityList, type EntityListItem } from '@baack-software/baack-ts-client';
import { FileAudit, recorded } from './audit.ts';
import { readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError, describeError } from './errors.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { headerOf, type EntityHeader, type WriteContext } from './publish.ts';

export interface EntityListSummary {
  urn: string;
  name: string;
  entries: EntityListEntry[];
}

export interface EntityListEntry {
  /** The entry's own URN (not the entity's). */
  urn: string;
  sortOrder: number | null;
  entityUrn: string;
  /** With `hydrate`: the entity's name, language, variant and status, or why it couldn't be read. */
  name?: string;
  language?: string;
  variant?: string;
  status?: string;
  error?: string;
}

export async function readEntityList(
  client: BaackClient,
  urn: string,
  options: { hydrate?: boolean } = {},
): Promise<EntityListSummary> {
  const list = await client.read<EntityList>(Endpoint.ENTITY_LIST, urn);
  const entries: EntityListEntry[] = (list.entities ?? [])
    .map((entry) => ({ urn: entry.urn, sortOrder: entry.sortOrder ?? null, entityUrn: entry.entity?.urn }))
    .filter((entry): entry is EntityListEntry => typeof entry.entityUrn === 'string')
    .sort((a, b) => (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER));

  if (options.hydrate) {
    await Promise.all(
      entries.map(async (entry) => {
        try {
          const entity = await client.read<Entity>(Endpoint.ENTITY_VIEW, entry.entityUrn);
          entry.name = entity.name;
          entry.language = entity.language;
          entry.variant = entity.variant ?? '';
          entry.status = entity.status;
          if (entity.urn !== entry.entityUrn) entry.error = `The view answered with another entity, ${entity.urn}.`;
        } catch (error) {
          entry.error = describeError(error).message;
        }
      }),
    );
  }
  return { urn: list.urn, name: list.name, entries };
}

// ---------------------------------------------------------------------------------------------------------------------
// add_to_entity_list (safety rule 7): a list is replaced whole on update, so the list is read, one entry added, the
// list saved, and every earlier entry checked to be there after. The list as it was goes to the audit log.
// ---------------------------------------------------------------------------------------------------------------------

export interface ListAddArgs {
  listUrn: string;
  entity: EntityLocator;
  /** Top (the lowest sortOrder, first) by default, or bottom. */
  position?: 'top' | 'bottom' | undefined;
}

export interface ListAddPlan extends PlanBase {
  list: { urn: string; name: string; entries: number };
  entity: EntityHeader;
  /** Undefined when the entity is in the list already. */
  add?: { sortOrder: number; position: 'top' | 'bottom' } | undefined;
}

const LIST_TOOL = 'add_to_entity_list';

export async function planListAdd(ctx: WriteContext, args: ListAddArgs): Promise<ListAddPlan> {
  const list = await ctx.client.read<EntityList>(Endpoint.ENTITY_LIST, args.listUrn);
  const entity = await readEntity(ctx.client, args.entity);
  const entries = list.entities ?? [];
  const warnings: string[] = [];
  const position = args.position ?? 'top';
  let add: ListAddPlan['add'];
  if (entries.some((entry) => entry.entity?.urn === entity.urn)) {
    warnings.push('The entity is in the list already: nothing to do.');
  } else {
    const sortOrders = entries.map((entry) => entry.sortOrder ?? 0);
    const sortOrder =
      position === 'top' ? (sortOrders.length ? Math.min(...sortOrders) : 1) - 1 : (sortOrders.length ? Math.max(...sortOrders) : -1) + 1;
    add = { sortOrder, position };
  }
  if (entity.status === 'DRAFT_UNPUBLISHED') warnings.push('The entity is unpublished: the list will name it before it is live.');
  const changes = { list: { urn: list.urn, name: list.name, entries: entries.length }, entity: headerOf(entity), add };
  const state = entries.map((entry) => [entry.urn, entry.entity?.urn, entry.sortOrder ?? null]);
  return {
    planId: planIdOf({ tool: LIST_TOOL, args, apiUrl: ctx.apiUrl, changes, state }),
    tool: LIST_TOOL,
    ...changes,
    blocked: [],
    warnings,
  };
}

export async function applyListAdd(ctx: WriteContext, args: ListAddArgs, planId: string | undefined) {
  const plan = checkApply(await planListAdd(ctx, args), planId);
  if (!plan.add) return { applied: false, plan };
  const list = await ctx.client.read<EntityList>(Endpoint.ENTITY_LIST, args.listUrn);
  const before = (list.entities ?? []).map((entry) => entry.entity.urn);
  const updated: EntityList = {
    ...list,
    entities: [...(list.entities ?? []), { entity: { urn: plan.entity.urn } as Entity, sortOrder: plan.add.sortOrder } as EntityListItem],
  };
  await recorded(
    ctx.audit,
    { tool: LIST_TOOL, planId: plan.planId, action: 'update', endpoint: Endpoint.ENTITY_LIST, urn: list.urn, before: list },
    () => ctx.client.update<EntityList>(Endpoint.ENTITY_LIST, list.urn, updated),
    () => list.urn,
  );
  const after = (await ctx.client.read<EntityList>(Endpoint.ENTITY_LIST, list.urn)).entities.map((entry) => entry.entity.urn);
  const lost = before.filter((urn) => !after.includes(urn));
  if (lost.length || !after.includes(plan.entity.urn)) {
    throw new BaackMcpError(
      'LIST_CHANGED',
      `The list changed unexpectedly: ${lost.length} earlier entries are missing${after.includes(plan.entity.urn) ? '' : ', and the entity isn\'t there'}. ` +
        'The list as it was is in the audit log, to put back.',
      { lost },
    );
  }
  return {
    applied: true,
    list: { urn: list.urn, name: list.name, entries: after.length },
    added: { entity: plan.entity.path ?? plan.entity.name, sortOrder: plan.add.sortOrder },
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
