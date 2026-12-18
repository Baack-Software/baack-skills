/**
 * The content item kinds an entity holds, and the endpoints that read them and their histories. An entity models its
 * content as parallel collections (`texts`, `markdowns`, ...), each item addressed by name and sortOrder.
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';

export const ITEM_KINDS = [
  'text',
  'markdown',
  'template',
  'boolean',
  'double',
  'long',
  'money',
  'dateTime',
  'image',
  'latLong',
  'json',
  'link',
  'reference',
] as const;

export type ItemKind = (typeof ITEM_KINDS)[number];

type Collection = Exclude<
  keyof Entity,
  | 'urn'
  | 'url'
  | 'owner'
  | 'status'
  | 'name'
  | 'language'
  | 'variant'
  | 'publishTimestamp'
  | 'updatedTimestamp'
  | 'alternativeLanguages'
>;

interface KindInfo {
  collection: Collection;
  endpoint: string;
  history: string;
}

export const KINDS: Record<ItemKind, KindInfo> = {
  text: { collection: 'texts', endpoint: Endpoint.TEXT, history: Endpoint.TEXT_HISTORY },
  markdown: { collection: 'markdowns', endpoint: Endpoint.MARKDOWN, history: Endpoint.MARKDOWN_HISTORY },
  template: { collection: 'templates', endpoint: Endpoint.TEMPLATE, history: Endpoint.TEMPLATE_HISTORY },
  boolean: { collection: 'booleans', endpoint: Endpoint.BOOLEAN, history: Endpoint.BOOLEAN_HISTORY },
  double: { collection: 'doubles', endpoint: Endpoint.DOUBLE, history: Endpoint.DOUBLE_HISTORY },
  long: { collection: 'longs', endpoint: Endpoint.LONG, history: Endpoint.LONG_HISTORY },
  money: { collection: 'money', endpoint: Endpoint.MONEY, history: Endpoint.MONEY_HISTORY },
  dateTime: { collection: 'dateTimes', endpoint: Endpoint.DATE_TIME, history: Endpoint.DATE_TIME_HISTORY },
  image: { collection: 'images', endpoint: Endpoint.IMAGE, history: Endpoint.IMAGE_HISTORY },
  latLong: { collection: 'latLongs', endpoint: Endpoint.LAT_LONG, history: Endpoint.LAT_LONG_HISTORY },
  json: { collection: 'jsons', endpoint: Endpoint.JSON, history: Endpoint.JSON_HISTORY },
  link: { collection: 'links', endpoint: Endpoint.LINK, history: Endpoint.LINK_HISTORY },
  reference: { collection: 'references', endpoint: Endpoint.REFERENCE, history: Endpoint.REFERENCE_HISTORY },
};

/** Any content item: the fields every kind shares, and the rest as they come. */
export interface AnyItem {
  urn?: string;
  name: string;
  sortOrder: number;
  isPublished?: boolean | null;
  createdTimestamp?: string | null;
  [field: string]: unknown;
}

/** An item as the tools show it: its kind and address, its value fields, without links back or history. */
export interface ItemSummary {
  kind: ItemKind;
  name: string;
  sortOrder: number;
  urn?: string;
  isPublished?: boolean | null;
  createdTimestamp?: string | null;
  /** The kind's value fields: `value`, or `href`/`text`/..., `latitude`/`longitude`, `src`/`altText`/... */
  [field: string]: unknown;
}

/** Fields left out of a summary: links back to the entity, the item's own URL and its history. */
const DROPPED = new Set(['entity', 'url', 'history']);

export function summariseItem(kind: ItemKind, item: AnyItem): ItemSummary {
  const summary: ItemSummary = { kind, name: item.name, sortOrder: item.sortOrder };
  for (const [field, value] of Object.entries(item)) {
    if (DROPPED.has(field) || field === 'name' || field === 'sortOrder') continue;
    if (field === 'entityReference' && value && typeof value === 'object') {
      summary[field] = { urn: (value as { urn?: string }).urn };
      continue;
    }
    summary[field] = value;
  }
  return summary;
}

/** Every item on the entity, by kind, name and sortOrder. */
export function listItems(entity: Entity): ItemSummary[] {
  const items: ItemSummary[] = [];
  for (const kind of ITEM_KINDS) {
    const collection = entity[KINDS[kind].collection] as AnyItem[] | undefined;
    for (const item of collection ?? []) items.push(summariseItem(kind, item));
  }
  return items.sort(
    (a, b) => a.name.localeCompare(b.name) || a.sortOrder - b.sortOrder || a.kind.localeCompare(b.kind),
  );
}

/** The items with this name (and sortOrder, when given), of any kind or of one kind. */
export function findItems(entity: Entity, name: string, sortOrder?: number, kind?: ItemKind): ItemSummary[] {
  return listItems(entity).filter(
    (item) =>
      item.name === name &&
      (sortOrder === undefined || item.sortOrder === sortOrder) &&
      (kind === undefined || item.kind === kind),
  );
}
