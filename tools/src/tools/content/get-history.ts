/**
 * get-history: an item's versions, newest first: which one is live, which are drafts waiting to be published (newer
 * than the live one: a publish takes them live), when each was saved, and by whom when the API says.
 */

import type { BaackClient } from '@baack-software/baack-ts-client';
import { readEntity } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { readItemHistory } from '../../core/history.ts';
import type { ItemKind, ItemSummary } from '../../core/items.ts';
import { readEntityState } from '../../core/state.ts';
import { headerOf } from '../../core/publish.ts';
import { list, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { kindOf, PAGE_OPTIONS, pageLocator, parseItemRef, savedBy, valueOf } from './shared.ts';

const MAX_PAGES = 20;

/** Every version of an item, newest first, following the history's pages. */
export async function allVersions(client: BaackClient, kind: ItemKind, urn: string): Promise<ItemSummary[]> {
  const versions: ItemSummary[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const history = await readItemHistory(client, kind, urn, after);
    const fresh = history.versions.filter((version) => !versions.some((seen) => seen.urn === version.urn));
    versions.push(...fresh);
    after = history.after ?? undefined;
    if (!after || fresh.length === 0) break;
  }
  return versions.sort((a, b) => (b.createdTimestamp ?? '').localeCompare(a.createdTimestamp ?? ''));
}

export const getHistoryTool: Tool = {
  name: 'get-history',
  area: 'content',
  summary: 'An item\'s versions, newest first: which is live, which are drafts waiting, when and by whom.',
  options: {
    ...PAGE_OPTIONS,
    item: { type: 'string', multiple: true, help: 'name or name:sortOrder (repeatable; every item when left out).' },
    kind: { type: 'string', help: 'The item\'s kind, when two kinds share a name.' },
  },
  write: false,
  async run(ctx, values) {
    const entity = await readEntity(ctx.client, pageLocator(ctx, values));
    const state = await readEntityState(ctx.client, entity.urn);
    const kind = kindOf(str(ctx, values, 'kind'));
    const wanted = list(ctx, values, 'item').map(parseItemRef);
    const chosen = [...state.items.values()].filter(
      (item) => (!kind || item.kind === kind) && (wanted.length === 0 || wanted.some((w) => w.name === item.name && w.sortOrder === item.sortOrder)),
    );
    for (const want of wanted) {
      const matches = chosen.filter((item) => item.name === want.name && item.sortOrder === want.sortOrder);
      if (matches.length === 0) throw new BaackMcpError('ITEM_NOT_FOUND', `The page has no ${kind ? `${kind} ` : ''}item ${want.name}:${want.sortOrder}.`);
      if (matches.length > 1) {
        throw new BaackMcpError('ITEM_AMBIGUOUS', `${want.name}:${want.sortOrder} is ${matches.map((m) => m.kind).join(' and ')}: give --kind.`);
      }
    }

    const items = [];
    for (const item of chosen.sort((a, b) => a.key.localeCompare(b.key))) {
      if (!item.live.urn) {
        items.push({ key: item.key, error: 'The item came back without a URN.' });
        continue;
      }
      let versions: ItemSummary[];
      try {
        versions = await allVersions(ctx.client, item.kind, item.live.urn);
      } catch (error) {
        items.push({ key: item.key, error: `Its history couldn't be read: ${error instanceof Error ? error.message : String(error)}` });
        continue;
      }
      const liveIndex = versions.findIndex((version) => version.urn === item.live.urn);
      const shown = versions.map((version, index) => ({
        urn: version.urn,
        savedAt: version.createdTimestamp ?? null,
        savedBy: savedBy(version),
        live: version.urn === item.live.urn,
        waiting: liveIndex > 0 && index < liveIndex,
        ...valueOf(version),
      }));
      items.push({ key: item.key, waitingDrafts: shown.filter((v) => v.waiting).length, versions: shown });
    }
    return {
      page: headerOf(entity),
      items,
      ...(items.some((item) => 'versions' in item && (item.versions ?? []).some((v) => v.savedBy === null))
        ? { note: 'savedBy is null where the API doesn\'t say who saved a version.' }
        : {}),
    };
  },
};
