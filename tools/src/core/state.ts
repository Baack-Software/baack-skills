/**
 * An entity's live and latest content, item by item, and which items have drafts waiting.
 *
 * Every save of an item makes a new version with its own URN. The entity view answers with the live version of each
 * item; the newest version, which a publish would take live, comes from the item's history. `version=LATEST` on the
 * view is a session concept that depends on the reader's permissions (an API client with more than view rights may
 * get drafts from it), so it's never used here: the live view is read without it, and the latest content always comes
 * from histories, whatever the token can do.
 */

import { Endpoint, type BaackClient, type Entity } from '@baack-software/baack-ts-client';
import { mapWithConcurrency } from './api.ts';
import { describeError, BaackMcpError } from './errors.ts';
import { ITEM_KINDS, KINDS, summariseItem, type AnyItem, type ItemKind, type ItemSummary } from './items.ts';

export interface ItemState {
  /** `kind name:sortOrder`, such as `text title:0`. */
  key: string;
  kind: ItemKind;
  name: string;
  sortOrder: number;
  /**
   * The version the entity view shows, as its history holds it (so a markdown item's source). Only when the history
   * can't be read is it the view's own copy, whose markdown value is rendered HTML.
   */
  live: ItemSummary;
  /** The newest version, from the history: the live one, or a draft newer than it. Holds markdown source. */
  latest: ItemSummary;
  /** A version newer than the live one is waiting: a publish would take it live. */
  hasDraft: boolean;
  /** False when the history couldn't be read (seen on doubles), so a draft can't be ruled out. */
  verified: boolean;
  /** Why the history couldn't be read. */
  unverifiedReason?: string;
}

export interface EntityState {
  /** The live view, as read. */
  entity: Entity;
  items: Map<string, ItemState>;
}

/** History reads in flight at once; the client paces them under the rate limit. */
const CONCURRENT_HISTORY_READS = 4;

export function itemKey(kind: ItemKind, name: string, sortOrder: number): string {
  return `${kind} ${name}:${sortOrder}`;
}

/** Reads an entity's live view by URN and every item's history. Throws when two items share a kind, name and sortOrder. */
export async function readEntityState(client: BaackClient, urn: string): Promise<EntityState> {
  const entity = await client.read<Entity>(Endpoint.ENTITY_VIEW, urn);
  if (entity.urn !== urn) {
    throw new BaackMcpError('ENTITY_MISMATCH', `The entity view answered ${urn} with another entity, ${entity.urn}.`);
  }
  const live: { kind: ItemKind; item: AnyItem }[] = [];
  for (const kind of ITEM_KINDS) {
    for (const item of (entity[KINDS[kind].collection] as AnyItem[] | undefined) ?? []) live.push({ kind, item });
  }

  const states = await mapWithConcurrency(live, CONCURRENT_HISTORY_READS, async ({ kind, item }) => {
    const liveSummary = summariseItem(kind, item);
    const base = { key: itemKey(kind, item.name, item.sortOrder), kind, name: item.name, sortOrder: item.sortOrder, live: liveSummary };
    if (!item.urn) return { ...base, latest: liveSummary, hasDraft: false, verified: false, unverifiedReason: 'no URN' };
    try {
      const history = await client.read<{ history?: AnyItem[] | null }>(KINDS[kind].history, item.urn);
      const versions = [...(history.history ?? [])].sort(
        (a, b) => (b.createdTimestamp ?? '').localeCompare(a.createdTimestamp ?? ''),
      );
      const newest = versions[0];
      const latest = newest ? summariseItem(kind, newest) : liveSummary;
      // The live version as its history holds it: a markdown item's source rather than the view's rendered HTML.
      const liveVersion = versions.find((version) => version.urn === item.urn);
      const live = liveVersion ? summariseItem(kind, liveVersion) : liveSummary;
      return { ...base, live, latest, hasDraft: latest.urn !== item.urn, verified: true };
    } catch (error) {
      return { ...base, latest: liveSummary, hasDraft: false, verified: false, unverifiedReason: describeError(error).message };
    }
  });

  const items = new Map<string, ItemState>();
  for (const state of states) {
    if (items.has(state.key)) {
      throw new BaackMcpError('DUPLICATE_ITEMS', `Two items share ${state.key}: resolve that before changing the entity.`);
    }
    items.set(state.key, state);
  }
  return { entity, items };
}

/** What identifies the state a plan was made from: the entity's status and every item's live and latest version. */
export function fingerprint(state: EntityState | undefined): unknown {
  if (!state) return null;
  return {
    urn: state.entity.urn,
    status: state.entity.status,
    publishTimestamp: state.entity.publishTimestamp ?? null,
    items: [...state.items.values()]
      .map((item) => [item.key, item.live.urn ?? null, item.latest.urn ?? null, item.verified])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  };
}
