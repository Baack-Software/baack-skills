/**
 * save-drafts: new versions of existing items, as drafts on a published page, each with its value before (live and
 * newest) and after. Only items that exist: adding one is add-item. An item with a draft already waiting gets the new
 * version on top of it, and the plan lists it in `overDrafts` with that draft: publishing takes the newest version, so
 * the earlier draft would be skipped (it stays in the item's history), and its author should know. An item already as
 * asked is unchanged, so an apply that stopped part way can be planned and applied again.
 */

import type { Entity } from '@baack-software/baack-ts-client';
import { readEntity, parseEntityName } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { headerOf } from '../../core/publish.ts';
import { fingerprint, readEntityState, type EntityState, type ItemState } from '../../core/state.ts';
import { differs, fieldsOf, invalidValue, isValueKind, VALUE_FIELDS, type DesiredItem, type ValueKind } from '../../core/values.ts';
import { saveVersion } from '../../core/writes.ts';
import { checked, list, plan, str } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import { kindOf, locatorOf, PAGE_OPTIONS, parseItemRef } from './shared.ts';

export interface DraftChange {
  page: string;
  language?: string | undefined;
  variant?: string | undefined;
  item: string;
  sortOrder?: number | undefined;
  kind?: string | undefined;
  value: unknown;
  fromCommandLine?: boolean;
}

/** The fields a value gives an item of a kind: the value itself, or an object of the kind's fields. */
export function fieldsFor(kind: ValueKind, value: unknown, at: string): Record<string, unknown> {
  const names = VALUE_FIELDS[kind];
  if (value && typeof value === 'object' && !Array.isArray(value) && (names.length > 1 || Object.keys(value).every((field) => names.includes(field)))) {
    const fields = Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([field]) => names.includes(field)));
    if (!Object.keys(fields).length) throw new BaackMcpError('BAD_ARGUMENT', `${at}: a ${kind} value has the fields ${names.join(', ')}.`);
    return fields;
  }
  if (names.length > 1) throw new BaackMcpError('BAD_ARGUMENT', `${at}: a ${kind} value is an object of ${names.join(', ')}.`);
  return { [names[0]!]: value };
}

/** A value given on the command line, as its kind takes it. */
export function parseValue(kind: ValueKind, text: string): unknown {
  if (kind === 'boolean') {
    if (!/^(true|false)$/i.test(text)) throw new BaackMcpError('BAD_ARGUMENT', `A boolean value is true or false: ${text}`);
    return text.toLowerCase() === 'true';
  }
  if (kind === 'long' || kind === 'double') {
    const number = Number(text);
    if (Number.isNaN(number) || (kind === 'long' && !Number.isInteger(number))) throw new BaackMcpError('BAD_ARGUMENT', `A ${kind} value is a number: ${text}`);
    return number;
  }
  if (kind === 'json') {
    try {
      return JSON.parse(text);
    } catch {
      throw new BaackMcpError('BAD_ARGUMENT', 'A json value is JSON.');
    }
  }
  return text;
}

interface PlannedSave {
  pageUrn: string;
  key: string;
  item: ItemState;
  want: DesiredItem;
}

function changesFrom(ctx: ToolContext, values: Values): DraftChange[] {
  const given = ctx.input['changes'];
  if (Array.isArray(given)) return given as DraftChange[];
  const items = list(ctx, values, 'item');
  const value = values['value'] ?? ctx.input['value'];
  if (items.length !== 1 || value === undefined) {
    throw new BaackMcpError('MISSING_ARGUMENT', 'Give one change (--item and --value with the page), or several in --input as "changes": [{ page, item, sortOrder, value }].');
  }
  const page = str(ctx, values, 'urn') ?? str(ctx, values, 'page') ?? str(ctx, values, 'path');
  return [{ page: page ?? '', item: items[0]!, kind: str(ctx, values, 'kind'), value, fromCommandLine: typeof values['value'] === 'string' }];
}

async function makePlan(ctx: ToolContext, values: Values) {
  const changes = changesFrom(ctx, values);
  const blocked: string[] = [];
  const warnings: string[] = [];
  const pages = new Map<string, { entity: Entity; state: EntityState }>();
  const saves: PlannedSave[] = [];
  const shown: { page: string; key: string; before: { live: unknown; latest: unknown }; after: unknown; overDraft: boolean }[] = [];
  const unchanged: { page: string; key: string }[] = [];
  const overDrafts: { page: string; key: string; draft: unknown; live: unknown }[] = [];

  for (const change of changes) {
    const locator = locatorOf(change.page, change.language ?? str(ctx, values, 'language'), change.variant ?? str(ctx, values, 'variant'));
    const entity = await readEntity(ctx.client, locator);
    if (!pages.has(entity.urn)) pages.set(entity.urn, { entity, state: await readEntityState(ctx.client, entity.urn) });
    const { state } = pages.get(entity.urn)!;
    const path = parseEntityName(entity.name).path ?? entity.name;
    const ref = parseItemRef(change.sortOrder === undefined ? change.item : `${parseItemRef(change.item).name}:${change.sortOrder}`);
    const kind = kindOf(change.kind);
    const matches = [...state.items.values()].filter((item) => item.name === ref.name && item.sortOrder === ref.sortOrder && (!kind || item.kind === kind));
    const at = `${path} ${ref.name}:${ref.sortOrder}`;
    if (!matches.length) {
      blocked.push(`${at}: the page has no such item. save-drafts changes existing items; add-item adds one.`);
      continue;
    }
    if (matches.length > 1) {
      blocked.push(`${at} is ${matches.map((m) => m.kind).join(' and ')}: give its kind.`);
      continue;
    }
    const item = matches[0]!;
    if (!isValueKind(item.kind)) {
      blocked.push(`${at} is an ${item.kind}: upload-image changes an image.`);
      continue;
    }
    if (saves.some((save) => save.pageUrn === entity.urn && save.key === item.key)) {
      blocked.push(`${at} is given twice.`);
      continue;
    }
    // A value typed on the command line is text: read it as the item's kind takes it.
    const value = change.fromCommandLine && typeof change.value === 'string' ? parseValue(item.kind, change.value) : change.value;
    const fields = fieldsFor(item.kind, value, at);
    const want: DesiredItem = { kind: item.kind, name: item.name, sortOrder: item.sortOrder, fields, source: 'given' };
    const problem = invalidValue({ ...want, fields: { ...fieldsOf(item.kind, item.latest), ...fields } });
    if (problem) {
      blocked.push(`${path}: ${problem}`);
      continue;
    }
    if (!differs(want, item.latest)) {
      unchanged.push({ page: path, key: item.key });
      continue;
    }
    const overDraft = item.hasDraft;
    if (overDraft) {
      overDrafts.push({ page: path, key: item.key, draft: fieldsOf(item.kind, item.latest), live: fieldsOf(item.kind, item.live) });
      warnings.push(
        `${path} ${item.key}: a draft is already waiting, so this saves on top of it. Publishing takes the newest version and skips the earlier draft (it stays in the history): tell whoever saved it.`,
      );
    }
    if (!item.verified) warnings.push(`${path} ${item.key}: its history couldn't be read, so a draft may be waiting that this replaces.`);
    saves.push({ pageUrn: entity.urn, key: item.key, item, want });
    shown.push({
      page: path,
      key: item.key,
      before: { live: fieldsOf(item.kind, item.live), latest: fieldsOf(item.kind, item.latest) },
      after: { ...fieldsOf(item.kind, item.latest), ...fields },
      overDraft,
    });
  }
  for (const { entity } of pages.values()) {
    if (entity.status === 'DRAFT_UNPUBLISHED') continue;
    const path = parseEntityName(entity.name).path ?? entity.name;
    if (saves.some((save) => save.pageUrn === entity.urn)) warnings.push(`${path} is published: these are drafts, live only when a publisher publishes it.`);
  }
  const state = [...pages.values()].map(({ state }) => fingerprint(state));
  const made = plan(
    ctx,
    'save-drafts',
    { changes },
    { pages: [...pages.values()].map(({ entity }) => headerOf(entity)), save: shown, unchanged, overDrafts },
    state,
    { blocked, warnings },
  );
  return { made, saves };
}

export const saveDraftsTool: Tool = {
  name: 'save-drafts',
  area: 'content',
  summary: 'New versions of existing items (drafts on a published page), before and after for each.',
  options: {
    ...PAGE_OPTIONS,
    item: { type: 'string', multiple: true, help: 'The item to change: name or name:sortOrder (one; several go in --input).' },
    kind: { type: 'string', help: 'The item\'s kind, when two kinds share a name.' },
    value: { type: 'string', help: 'Its new value (read as the item\'s kind takes it).' },
  },
  write: true,
  async run(ctx, values, apply) {
    const { made, saves } = await makePlan(ctx, values);
    if (!apply) return made;
    checked(made, apply);
    const saved: { page: string; key: string; urn: string }[] = [];
    for (const save of saves) {
      const fields = { ...fieldsOf(save.want.kind, save.item.latest), ...save.want.fields };
      const urn = await saveVersion(ctx, { tool: 'save-drafts', planId: made.planId }, { ...save.want, key: save.key }, save.item.latest, fields, save.pageUrn);
      saved.push({ page: save.pageUrn, key: save.key, urn });
    }
    // Read back what was saved.
    const after = [];
    for (const urn of new Set(saves.map((save) => save.pageUrn))) {
      const state = await readEntityState(ctx.client, urn);
      const path = parseEntityName(state.entity.name).path ?? state.entity.name;
      for (const save of saves.filter((s) => s.pageUrn === urn)) {
        const now = state.items.get(save.key);
        if (!now || differs(save.want, now.latest)) throw new BaackMcpError('VERIFY_FAILED', `After saving, ${path} ${save.key} still differs.`, { saved });
        after.push({ page: path, key: save.key, urn: now.latest.urn, value: fieldsOf(save.want.kind, now.latest), draftWaiting: now.hasDraft, status: state.entity.status });
      }
    }
    return { applied: true, saved: after, unchanged: made.unchanged, overDrafts: made.overDrafts };
  },
};
