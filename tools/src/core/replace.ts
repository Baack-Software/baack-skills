/**
 * replace_in_content: changes named items across entities, as drafts, when a fact changes across pages (a price, an
 * address, a link), so the editors' wording around it stays theirs. Ported from the site's replace script.
 *
 * - `from` / `to` replaces an exact phrase, which must be there exactly once; one already replaced is done. An `href`
 *   replacement matches the whole address, or the address followed by its fragment or query, so "/pricing" never
 *   matches inside "/en-US/pricing".
 * - `set` gives a field an exact value, creating a text or date-time item that doesn't exist yet (live at once on a
 *   published entity).
 * - An item with a draft already waiting gets the change on top of that draft, and a warning: publishing takes the
 *   newest version, so the earlier draft is skipped (it stays in the history). `overDraft: false` leaves it instead.
 * - `publish` publishes each published entity changed, under the publish checks (each entity's `checkedDrafts`).
 */

import type { Entity } from '@baack-software/baack-ts-client';
import { readEntity, type EntityLocator } from './entities.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { FileAudit } from './audit.ts';
import { headerOf, publishChecks, publishEntity, type DraftReport, type EntityHeader, type WriteContext } from './publish.ts';
import { fingerprint, itemKey, readEntityState, type EntityState } from './state.ts';
import { fieldsOf, UTC_TIMESTAMP } from './values.ts';
import { createItem, saveVersion } from './writes.ts';
import { BaackMcpError } from './errors.ts';

export const REPLACE_KINDS = ['text', 'markdown', 'template', 'link', 'dateTime'] as const;
export type ReplaceKind = (typeof REPLACE_KINDS)[number];

/** The kinds a `set` creates when the entity has none. */
const CREATABLE = new Set<ReplaceKind>(['text', 'dateTime']);

export interface Change {
  kind: ReplaceKind;
  name: string;
  sortOrder?: number | undefined;
  /** `value` for text, markdown, template and date-time; `text` or `href` for a link. */
  field: 'value' | 'text' | 'href';
  from?: string | undefined;
  to?: string | undefined;
  set?: string | undefined;
  /** False leaves an item with a draft waiting. By default the change starts from that draft, on top of it. */
  overDraft?: boolean | undefined;
}

export interface EntityChanges {
  entity: EntityLocator;
  changes: Change[];
  /** Waiting drafts on this entity, checked, that `publish` may take live with these changes. */
  checkedDrafts?: string[] | undefined;
}

export interface ReplaceArgs {
  entities: EntityChanges[];
  publish?: boolean | undefined;
  allowUnverified?: boolean | undefined;
}

export interface PlannedChange {
  key: string;
  action: 'create' | 'update';
  from?: Record<string, unknown>;
  to: Record<string, unknown>;
  overDraft: boolean;
}

export interface EntityReplacePlan {
  entity: EntityHeader;
  changes: PlannedChange[];
  /** Already as asked. */
  done: string[];
  /** Left because a draft is waiting and the change said `overDraft: false`. */
  left: { key: string; draft: unknown }[];
  publish?: { willPublish: boolean; drafts: DraftReport[] } | undefined;
}

export interface ReplacePlan extends PlanBase {
  entities: EntityReplacePlan[];
}

const TOOL = 'replace_in_content';

/** The value with the replacement made, `done` when it already is, or why it can't be made. */
export function replaced(value: string, field: Change['field'], from: string, to: string): { value: string } | { done: true } | { stop: string } {
  if (field === 'href') {
    const rest = value.startsWith(from) ? value.slice(from.length) : undefined;
    if (rest !== undefined && (rest === '' || /^[#?]/.test(rest))) return { value: `${to}${rest}` };
    const done = value.startsWith(to) && (value.length === to.length || /^[#?]/.test(value.slice(to.length)));
    return done ? { done: true } : { stop: `its href is ${value}` };
  }
  const count = value.split(from).length - 1;
  if (count === 1) return { value: value.replace(from, () => to) };
  if (count === 0 && to !== '' && value.includes(to)) return { done: true };
  return { stop: count ? `"${from}" is there ${count} times` : `"${from}" isn't there` };
}

interface Working {
  key: string;
  kind: ReplaceKind;
  name: string;
  sortOrder: number;
  base: Record<string, unknown>;
  fields: Record<string, unknown>;
  exists: boolean;
  overDraft: boolean;
}

interface Planned {
  plan: ReplacePlan;
  work: { urn: string; state: EntityState; items: Working[] }[];
}

const sameValue = (kind: ReplaceKind, a: unknown, b: unknown) =>
  kind === 'dateTime' && typeof a === 'string' && typeof b === 'string'
    ? Date.parse(`${a.replace(/Z$/, '')}Z`) === Date.parse(`${b.replace(/Z$/, '')}Z`)
    : (a ?? null) === (b ?? null);

async function makePlan(ctx: WriteContext, args: ReplaceArgs): Promise<Planned> {
  const blocked: string[] = [];
  const warnings: string[] = [];
  const entities: EntityReplacePlan[] = [];
  const work: Planned['work'] = [];
  const states: unknown[] = [];
  const seen = new Set<string>();

  for (const spec of args.entities) {
    const entity: Entity = await readEntity(ctx.client, spec.entity);
    if (seen.has(entity.urn)) blocked.push(`${entity.name} is given twice: put all its changes together.`);
    seen.add(entity.urn);
    const state = await readEntityState(ctx.client, entity.urn);
    states.push(fingerprint(state));
    const where = headerOf(entity).path ?? entity.name;
    const byKey = new Map<string, Working>();
    const done = new Set<string>();
    const left = new Map<string, unknown>();

    for (const change of spec.changes) {
      const sortOrder = change.sortOrder ?? 0;
      const key = itemKey(change.kind, change.name, sortOrder);
      const problem = (message: string) => blocked.push(`${where} ${key} ${change.field}: ${message}`);
      if (change.kind === 'link' ? change.field === 'value' : change.field !== 'value') {
        problem(`a ${change.kind} item's field is ${change.kind === 'link' ? 'text or href' : 'value'}.`);
        continue;
      }
      if ((change.set === undefined) === (change.from === undefined || change.to === undefined)) {
        problem('give set, or from and to.');
        continue;
      }
      if (change.kind === 'dateTime' && change.set !== undefined && !UTC_TIMESTAMP.test(change.set)) {
        problem(`a date-time is UTC with no zone, such as 2026-11-26T09:00:00, not ${change.set}.`);
        continue;
      }
      const item = state.items.get(key);
      if (!item && (change.set === undefined || !CREATABLE.has(change.kind))) {
        problem(`there's no such item${change.set === undefined ? '' : ' (a set creates only text and date-time items)'}.`);
        continue;
      }
      if (item?.hasDraft && change.overDraft === false) {
        left.set(key, fieldsOf(change.kind, item.latest));
        continue;
      }
      // From the newest version in the item's history: with no draft it's the live one, and unlike the entity view it
      // holds a markdown item's source, not its rendered HTML. With overDraft it's the waiting draft.
      const base = item ? fieldsOf(change.kind, item.latest) : {};
      const working: Working = byKey.get(key) ?? {
        key,
        kind: change.kind,
        name: change.name,
        sortOrder,
        base,
        fields: { ...base },
        exists: Boolean(item),
        overDraft: Boolean(item?.hasDraft),
      };
      byKey.set(key, working);
      const current = String(working.fields[change.field] ?? '');
      if (change.set !== undefined) {
        if (!(working.exists && sameValue(change.kind, current, change.set))) working.fields[change.field] = change.set;
        continue;
      }
      const result = replaced(current, change.field, change.from!, change.to!);
      if ('stop' in result) problem(result.stop);
      else if ('value' in result) working.fields[change.field] = result.value;
    }

    const changes: PlannedChange[] = [];
    const items: Working[] = [];
    const covered = new Set<string>();
    for (const working of byKey.values()) {
      const changed = Object.keys(working.fields).some((field) => !sameValue(working.kind, working.fields[field], working.base[field]));
      const latest = state.items.get(working.key)?.latest;
      if (!changed && working.exists) {
        done.add(working.key);
        // Its newest version is what's asked for, draft or not (an earlier run's draft): publishing it is fine.
        if (latest && Object.keys(working.fields).every((f) => sameValue(working.kind, working.fields[f], latest[f]))) covered.add(working.key);
        continue;
      }
      changes.push({
        key: working.key,
        action: working.exists ? 'update' : 'create',
        ...(working.exists ? { from: working.base } : {}),
        to: working.fields,
        overDraft: working.overDraft,
      });
      items.push(working);
      covered.add(working.key);
    }

    let publish: EntityReplacePlan['publish'];
    if (args.publish) {
      const isPublished = entity.status === 'PUBLISHED' || entity.status === 'PUBLISHED_WITH_DRAFTS';
      if (!isPublished) {
        warnings.push(`${where} isn't published (${entity.status}): it's left unpublished.`);
        publish = { willPublish: false, drafts: [] };
      } else {
        const checks = publishChecks(state, covered, spec.checkedDrafts ?? [], args.allowUnverified ?? false);
        const updates = changes.some((change) => change.action === 'update');
        const willPublish = updates || checks.drafts.length > 0;
        if (willPublish) {
          blocked.push(...checks.blocked.map((message) => `${where}: ${message}`));
          warnings.push(...checks.warnings.map((message) => `${where}: ${message}`));
        }
        publish = { willPublish, drafts: checks.drafts };
      }
    }
    for (const [key] of left) warnings.push(`${where} ${key}: a draft is waiting, and it's left as asked (overDraft: false).`);
    for (const change of changes) {
      if (change.overDraft) {
        warnings.push(
          `${where} ${change.key}: a draft is already waiting, so this saves on top of it. Publishing takes the newest version and skips the earlier draft (it stays in the history): tell whoever saved it.`,
        );
      }
    }

    entities.push({
      entity: headerOf(entity),
      changes,
      done: [...done],
      left: [...left].map(([key, draft]) => ({ key, draft })),
      ...(publish ? { publish } : {}),
    });
    work.push({ urn: entity.urn, state, items });
  }

  const changes = { entities };
  return {
    plan: {
      planId: planIdOf({ tool: TOOL, args, apiUrl: ctx.apiUrl, changes, state: states }),
      tool: TOOL,
      ...changes,
      blocked,
      warnings,
    },
    work,
  };
}

export async function planReplace(ctx: WriteContext, args: ReplaceArgs): Promise<ReplacePlan> {
  return (await makePlan(ctx, args)).plan;
}

export async function applyReplace(ctx: WriteContext, args: ReplaceArgs, planId: string | undefined) {
  const planned = await makePlan(ctx, args);
  const plan = checkApply(planned.plan, planId);
  const log = { tool: TOOL, planId: plan.planId };
  const results: { entity: string; saved: { key: string; urn: string | undefined }[]; publishStatus?: string }[] = [];

  for (const [index, { urn, state, items }] of planned.work.entries()) {
    const saved: { key: string; urn: string | undefined }[] = [];
    for (const item of items) {
      const kind = item.kind;
      if (!item.exists) {
        saved.push({ key: item.key, urn: await createItem(ctx, log, { ...item, kind }, item.fields, urn) });
      } else {
        const base = state.items.get(item.key)!.latest;
        saved.push({ key: item.key, urn: await saveVersion(ctx, log, { ...item, kind }, base, item.fields, urn) });
      }
    }
    const after = await readEntityState(ctx.client, urn);
    const wrong = items.filter((item) => {
      const latest = after.items.get(item.key)?.latest;
      return !latest || Object.keys(item.fields).some((field) => !sameValue(item.kind, item.fields[field], latest[field]));
    });
    if (wrong.length) {
      throw new BaackMcpError('VERIFY_FAILED', `After saving on ${urn}, these still differ: ${wrong.map((i) => i.key).join(', ')}.`, {
        done: results,
      });
    }
    const result: (typeof results)[number] = { entity: plan.entities[index]!.entity.path ?? urn, saved };
    if (plan.entities[index]!.publish?.willPublish) result.publishStatus = await publishEntity(ctx, TOOL, plan.planId, urn);
    results.push(result);
  }
  return {
    applied: true,
    entities: results,
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
