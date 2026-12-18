/**
 * Item values as a caller gives them, compared with what an entity holds, and the bodies that save them. Ported from
 * the site's content sync: a value is compared field by field, only on the fields the caller gives (a link without rel
 * leaves an editor's rel alone), with blanks equal to missing and date-times compared as instants.
 */

import type { ItemKind, ItemSummary } from './items.ts';

/** A UTC date and time as the API takes it: no zone or offset, seconds and fractions optional (safety rule 8). */
export const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?$/;

/** The item kinds a caller can set values for. Images go through upload_image (later), with their files. */
export const VALUE_KINDS = [
  'text',
  'markdown',
  'template',
  'boolean',
  'double',
  'long',
  'money',
  'dateTime',
  'link',
  'reference',
  'json',
  'latLong',
] as const satisfies readonly ItemKind[];

export type ValueKind = (typeof VALUE_KINDS)[number];

/** An item a caller wants: its kind, name and sortOrder, and its value's fields as the API names them. */
export interface DesiredItem {
  kind: ValueKind;
  name: string;
  sortOrder: number;
  /** The fields to save: `value`; or `currencyCode` and `unitValue`; `href`, `text`, `rel`, `target`; ... */
  fields: Record<string, unknown>;
  /** Where the value came from, for the plan: "given", "the entity's publish time", ... */
  source: string;
}

/** The fields that make up each kind's value. */
export const VALUE_FIELDS: Record<ValueKind, string[]> = {
  text: ['value'],
  markdown: ['value'],
  template: ['value'],
  boolean: ['value'],
  double: ['value'],
  long: ['value'],
  money: ['currencyCode', 'unitValue'],
  dateTime: ['value'],
  link: ['href', 'text', 'rel', 'target', 'lang'],
  reference: ['entityReference'],
  json: ['value'],
  latLong: ['latitude', 'longitude'],
};

/** A problem with a value, or undefined when it's one the API takes. */
export function invalidValue(item: DesiredItem): string | undefined {
  const at = `${item.kind} ${item.name}:${item.sortOrder}`;
  const missing = VALUE_FIELDS[item.kind].filter(
    (field) => item.fields[field] === undefined && !['text', 'rel', 'target', 'lang'].includes(field),
  );
  if (missing.length) return `${at} needs ${missing.join(' and ')}.`;
  if (item.kind === 'dateTime' && !UTC_TIMESTAMP.test(String(item.fields['value']))) {
    return `${at} must be UTC with no zone, such as 2026-11-26T09:00:00, not ${String(item.fields['value'])}.`;
  }
  if (item.kind === 'long' && !Number.isInteger(item.fields['value'])) return `${at} must be a whole number.`;
  if (item.kind === 'money' && !Number.isInteger(item.fields['unitValue'])) {
    return `${at} unitValue is in the currency's smallest unit (pence, cents): a whole number.`;
  }
  return undefined;
}

/** A field's value to compare: a reference by the URN it points at, JSON by its text. */
function comparable(kind: ValueKind, field: string, value: unknown): unknown {
  if (value === null || value === '' || value === undefined) return undefined;
  if (field === 'entityReference' && typeof value === 'object') return (value as { urn?: string }).urn;
  if (kind === 'dateTime' && typeof value === 'string') return Date.parse(`${value.replace(/Z$/, '')}Z`);
  if (kind === 'json') return JSON.stringify(value);
  return value;
}

/** Whether the item differs from what's wanted, on the fields the caller gave. */
export function differs(desired: DesiredItem, item: ItemSummary): boolean {
  return VALUE_FIELDS[desired.kind]
    .filter((field) => field in desired.fields)
    .some((field) => comparable(desired.kind, field, item[field]) !== comparable(desired.kind, field, desired.fields[field]));
}

/** An item's value fields, as the API names them, leaving out the ones it doesn't have. */
export function fieldsOf(kind: ValueKind, item: ItemSummary): Record<string, unknown> {
  return Object.fromEntries(
    VALUE_FIELDS[kind].filter((field) => item[field] !== undefined && item[field] !== null).map((field) => [field, item[field]]),
  );
}

/** Whether a kind can hold values a caller sets (images can't: they go through upload_image). */
export function isValueKind(kind: string): kind is ValueKind {
  return (VALUE_KINDS as readonly string[]).includes(kind);
}

/** A short view of a value, for plans. */
export function showValue(kind: ValueKind, fields: Record<string, unknown>): unknown {
  const names = VALUE_FIELDS[kind];
  if (names.length === 1) {
    const value = fields[names[0]!];
    return names[0] === 'entityReference' ? { urn: (value as { urn?: string } | undefined)?.urn } : value;
  }
  return Object.fromEntries(names.filter((name) => fields[name] !== undefined).map((name) => [name, fields[name]]));
}

/** The body that creates an item on an entity. */
export function createBody(item: DesiredItem, entityUrn: string): Record<string, unknown> {
  return { ...item.fields, name: item.name, sortOrder: item.sortOrder, entity: { urn: entityUrn } };
}

/**
 * The body that saves a new version of an item, from its newest version: the fields the caller gave over the ones it
 * has, so a link given only an href keeps its text, rel and target.
 */
export function updateBody(item: DesiredItem, latest: ItemSummary, entityUrn: string): Record<string, unknown> {
  const kept = Object.fromEntries(
    VALUE_FIELDS[item.kind].filter((field) => latest[field] !== undefined).map((field) => [field, latest[field]]),
  );
  return { ...kept, ...item.fields, urn: latest.urn, name: item.name, sortOrder: item.sortOrder, entity: { urn: entityUrn } };
}
