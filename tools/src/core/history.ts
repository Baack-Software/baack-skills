/**
 * An item's versions and drafts, to see what's waiting before a publish (safety rules 3 and 4). Publishing moves every
 * item to its latest draft, so drafts newer than the published version are someone's unpublished work.
 */

import type { BaackClient, Pagination } from '@baack-software/baack-ts-client';
import { readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError } from './errors.ts';
import { findItems, KINDS, summariseItem, type AnyItem, type ItemKind, type ItemSummary } from './items.ts';

export interface ItemHistory {
  kind: ItemKind;
  urn: string;
  /** Every version on this page, newest first. */
  versions: ItemSummary[];
  /** The newest published version on this page, if any. */
  latestPublished: ItemSummary | undefined;
  /** Versions newer than the newest published one: drafts a publish would take live. */
  waitingDrafts: ItemSummary[];
  /** More versions to read with `after`, when there are any. */
  after?: string | null;
  isMorePages: boolean;
}

interface RawHistory {
  item?: AnyItem | null;
  history?: AnyItem[] | null;
  pagination?: Pagination | null;
}

/** Reads one item's history by kind and URN, optionally from a page (`after`). */
export async function readItemHistory(
  client: BaackClient,
  kind: ItemKind,
  urn: string,
  after?: string,
): Promise<ItemHistory> {
  const raw = await client.read<RawHistory>(KINDS[kind].history, urn, after ? { after } : undefined);
  const versions = (raw.history ?? []).map((item) => summariseItem(kind, item)).sort(newestFirst);
  const publishedIndex = versions.findIndex((version) => version.isPublished === true);
  return {
    kind,
    urn,
    versions,
    latestPublished: publishedIndex >= 0 ? versions[publishedIndex] : undefined,
    waitingDrafts: publishedIndex >= 0 ? versions.slice(0, publishedIndex) : versions.filter((v) => !v.isPublished),
    after: raw.pagination?.after ?? null,
    isMorePages: raw.pagination?.isMorePages === true,
  };
}

/**
 * Finds an item on an entity's live view by name, and sortOrder and kind where needed, and returns its kind and its
 * live version's URN (its history holds every version). Throws when none or more than one item matches.
 */
export async function locateItem(
  client: BaackClient,
  entity: EntityLocator,
  name: string,
  sortOrder = 0,
  kind?: ItemKind,
): Promise<{ kind: ItemKind; urn: string }> {
  const found = findItems(await readEntity(client, entity), name, sortOrder, kind);
  if (found.length === 0) {
    throw new BaackMcpError('ITEM_NOT_FOUND', `The entity has no ${kind ?? ''} item ${name}:${sortOrder}.`.replace('  ', ' '));
  }
  if (found.length > 1) {
    throw new BaackMcpError(
      'ITEM_AMBIGUOUS',
      `The entity has ${found.length} items ${name}:${sortOrder}, of kinds ${found.map((i) => i.kind).join(', ')}. Name the kind.`,
    );
  }
  const item = found[0]!;
  if (!item.urn) throw new BaackMcpError('ITEM_NOT_FOUND', `Item ${name}:${sortOrder} came back without a URN.`);
  return { kind: item.kind, urn: item.urn };
}

function newestFirst(a: ItemSummary, b: ItemSummary): number {
  return (b.createdTimestamp ?? '').localeCompare(a.createdTimestamp ?? '');
}
