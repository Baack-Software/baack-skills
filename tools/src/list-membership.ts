/**
 * List membership for sync-environments. Lists don't share URNs between companies either, so a list is matched by its
 * short name (`/<company>/entitylist/sectors/` is `sectors`) and an entry by its page's path, language and variant.
 *
 * Only adds: a page in a source list joins the target list with the same name. Nothing is removed from a target list,
 * and a list the target doesn't have is reported, not created. A list is replaced whole on update, so it's read, the
 * new entries added, saved, and every earlier entry checked to be there after; the list as it was goes to the log.
 */

import { Endpoint, type Entity, type EntityList, type EntityListItem } from '@baack-software/baack-ts-client';
import { mapWithConcurrency } from './core/api.ts';
import { recorded } from './core/audit.ts';
import { BaackMcpError } from './core/errors.ts';
import { readEntityList, type EntityListSummary } from './core/lists.ts';
import type { WriteContext } from './core/publish.ts';
import { readAllPages, runSearch } from './core/search.ts';
import type { Environment } from './compare.ts';

export interface NamedList extends EntityListSummary {
  /** The list's name without the company's prefix: `sectors`. */
  short: string;
}

/** What happens to one page's membership of one list. */
export interface PlannedMembership {
  list: string;
  path: string;
  language: string;
  variant: string;
  action: 'add' | 'already there' | 'not asked' | 'no such list in target';
  /** For an add: where in the target list. */
  position?: 'top' | 'bottom';
}

/** `/<company>/entitylist/sectors/` is `sectors`; a name in another form is kept whole. */
export function shortListName(name: string): string {
  const match = /^\/[^/]+\/entitylist\/(.+?)\/?$/.exec(name);
  return match ? match[1]! : name;
}

/** Every list the environment's company has, with its entries. */
export async function readLists(environment: Environment): Promise<NamedList[]> {
  const first = await runSearch(environment.client, { ownerUrn: environment.companyUrn, includeScopes: ['ENTITY_LIST'], order: 'NAME' });
  const found = (await readAllPages(environment.client, first, 2_000)).items.filter((item) => item.type === 'ENTITY_LIST');
  const lists = await mapWithConcurrency(found, 4, (item) => readEntityList(environment.client, item.urn));
  return lists.map((list) => ({ ...list, short: shortListName(list.name) }));
}

/** What a list held when planned, for the plan's id: its entries' pages in order. */
export function listFingerprint(list: NamedList): unknown {
  return [list.urn, list.entries.map((entry) => [entry.entityUrn, entry.sortOrder])];
}

/** Adds pages to a target list in one update, keeping every earlier entry. Answers the sortOrders given. */
export async function addToList(
  ctx: WriteContext,
  log: { tool: string; planId: string },
  listUrn: string,
  entityUrns: string[],
  position: 'top' | 'bottom',
): Promise<{ urn: string; sortOrder: number }[]> {
  const list = await ctx.client.read<EntityList>(Endpoint.ENTITY_LIST, listUrn);
  const entries = list.entities ?? [];
  const before = entries.map((entry) => entry.entity.urn);
  const adding = entityUrns.filter((urn) => !before.includes(urn));
  if (!adding.length) return [];
  const sortOrders = entries.map((entry) => entry.sortOrder ?? 0);
  const low = sortOrders.length ? Math.min(...sortOrders) : 0;
  const high = sortOrders.length ? Math.max(...sortOrders) : -1;
  // In the order given: at the top, the first given ends up first.
  const added = adding.map((urn, index) => ({
    urn,
    sortOrder: position === 'top' ? low - adding.length + index : high + 1 + index,
  }));
  const updated: EntityList = {
    ...list,
    entities: [...entries, ...added.map((entry) => ({ entity: { urn: entry.urn } as Entity, sortOrder: entry.sortOrder }) as EntityListItem)],
  };
  await recorded(
    ctx.audit,
    { ...log, action: 'update', endpoint: Endpoint.ENTITY_LIST, urn: list.urn, before: list },
    () => ctx.client.update<EntityList>(Endpoint.ENTITY_LIST, list.urn, updated),
    () => list.urn,
  );
  const after = (await ctx.client.read<EntityList>(Endpoint.ENTITY_LIST, list.urn)).entities.map((entry) => entry.entity.urn);
  const lost = before.filter((urn) => !after.includes(urn));
  const missing = adding.filter((urn) => !after.includes(urn));
  if (lost.length || missing.length) {
    throw new BaackMcpError(
      'LIST_CHANGED',
      `The list ${list.name} changed unexpectedly: ${lost.length} earlier entries are missing and ${missing.length} new ones aren't there. ` +
        'The list as it was is in the write log, to put back.',
      { lost, missing },
    );
  }
  return added;
}
