/**
 * sync_entity_content: makes an entity hold the items a caller gives, ported from the site's content sync. The caller
 * gives values directly (how they were found, from a page, a CMS export or a scrape, is the caller's business).
 *
 * - Missing items are created (live at once on a published entity).
 * - An item that exists is the editors': one that differs is reported and kept, unless `overwrite` (safety rule 3).
 *   With `overwrite`, changes are saved as drafts; an item with someone's draft waiting is still kept unless the call
 *   names it in `supersedeDrafts`.
 * - Items the call doesn't mention are left as they are.
 * - `createEntity` makes the entity when there is no exact match for its path, language and variant.
 * - `published` gives the entity a `published` date-time item (safety rule 5); `publish` publishes after the writes,
 *   under the publish checks (safety rule 4).
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { FileAudit, recorded } from './audit.ts';
import { asApiTimestamp } from './dates.ts';
import { isUrnLocator, normalisePath, parseEntityName, readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError } from './errors.ts';
import { KINDS } from './items.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import {
  findEntity,
  headerOf,
  names,
  publishChecks,
  publishEntity,
  PUBLISHED_KEY,
  type DraftReport,
  type EntityHeader,
  type WriteContext,
} from './publish.ts';
import { ownerOf } from './search.ts';
import { fingerprint, itemKey, readEntityState, type EntityState } from './state.ts';
import {
  createBody,
  differs,
  invalidValue,
  showValue,
  updateBody,
  UTC_TIMESTAMP,
  VALUE_FIELDS,
  type DesiredItem,
  type ValueKind,
} from './values.ts';

/** An item as a caller gives it: its kind, name and sortOrder, and its value's fields. */
export interface ItemInput {
  kind: ValueKind;
  name: string;
  sortOrder?: number | undefined;
  value?: unknown;
  currencyCode?: string | undefined;
  unitValue?: number | undefined;
  href?: string | undefined;
  text?: string | undefined;
  rel?: string | undefined;
  target?: string | undefined;
  latitude?: number | undefined;
  longitude?: number | undefined;
  /** A reference's target, by URN. */
  entityUrn?: string | undefined;
  /** A reference's target, by path, in this entity's language and variant (exact match). */
  entityPath?: string | undefined;
}

export interface SyncArgs {
  entity: EntityLocator;
  items: ItemInput[];
  createEntity?: boolean | undefined;
  overwrite?: boolean | undefined;
  supersedeDrafts?: string[] | undefined;
  /** A `published` date item: true for the entity's publish time, or a UTC timestamp such as 2026-11-26T09:00:00. */
  published?: boolean | string | undefined;
  publish?: boolean | undefined;
  checkedDrafts?: string[] | undefined;
  allowUnverified?: boolean | undefined;
}

export interface PlannedItem {
  key: string;
  value: unknown;
  source: string;
}

export interface PlannedUpdate extends PlannedItem {
  from: unknown;
}

export interface KeptItem extends PlannedItem {
  current: unknown;
  reason: string;
}

export interface SyncPlan extends PlanBase {
  /** The entity, or what will be created when there's none. */
  entity: EntityHeader | { create: true; path: string; language: string; variant: string };
  create: PlannedItem[];
  update: PlannedUpdate[];
  kept: KeptItem[];
  unchanged: number;
  /** Items the entity has that the call doesn't mention: left as they are. */
  notInCall: string[];
  publishedDate?: { value: unknown; source: string } | { afterPublish: true } | undefined;
  publish?: { drafts: DraftReport[] } | undefined;
}

const TOOL = 'sync_entity_content';

interface Planned {
  plan: SyncPlan;
  entity: Entity | undefined;
  state: EntityState | undefined;
  desired: Map<string, DesiredItem>;
  publishedAfterPublish: boolean;
}

async function makePlan(ctx: WriteContext, args: SyncArgs): Promise<Planned> {
  const blocked: string[] = [];
  const warnings: string[] = [];
  const entity = await findEntity(ctx.client, args.entity);
  const state = entity ? await readEntityState(ctx.client, entity.urn) : undefined;
  const language = entity?.language ?? (args.entity as { language: string }).language;
  const variant = entity ? (entity.variant ?? '') : (args.entity as { variant: string }).variant;
  if (!entity && !args.createEntity) {
    blocked.push(
      `There is no entity at ${(args.entity as { path: string }).path} in ${language}` +
        `${variant ? `, variant ${variant}` : ''} (an exact match): pass createEntity to make it.`,
    );
  }

  // What the caller wants.
  const desired = new Map<string, DesiredItem>();
  for (const input of args.items) {
    const item = await toDesired(ctx, input, language, variant, blocked);
    if (!item) continue;
    const key = itemKey(item.kind, item.name, item.sortOrder);
    if (desired.has(key)) blocked.push(`${key} is given twice.`);
    const problem = invalidValue(item);
    if (problem) blocked.push(problem);
    desired.set(key, item);
  }

  // The published date.
  let publishedDate: SyncPlan['publishedDate'];
  let publishedAfterPublish = false;
  if (args.published !== undefined && args.published !== false) {
    if (desired.has(PUBLISHED_KEY)) blocked.push(`Give the published date as published or as an item, not both.`);
    const existing = state?.items.get(PUBLISHED_KEY);
    const base = { kind: 'dateTime' as const, name: 'published', sortOrder: 0 };
    if (typeof args.published === 'string') {
      if (!UTC_TIMESTAMP.test(args.published)) {
        blocked.push(`published must be UTC with no zone, such as 2026-11-26T09:00:00, not ${args.published}.`);
      }
      desired.set(PUBLISHED_KEY, { ...base, fields: { value: args.published }, source: 'given' });
      publishedDate = { value: args.published, source: 'given' };
    } else if (existing) {
      publishedDate = { value: existing.latest['value'], source: 'already set' };
    } else if (entity && entity.status !== 'DRAFT_UNPUBLISHED' && asApiTimestamp(entity.publishTimestamp)) {
      const value = asApiTimestamp(entity.publishTimestamp)!;
      desired.set(PUBLISHED_KEY, { ...base, fields: { value }, source: "the entity's publish time" });
      publishedDate = { value, source: "the entity's publish time" };
      warnings.push(
        `The published date comes from the entity's publish time, ${value}. An entity published ` +
          'again since its first publish has a later time: give the date instead if so.',
      );
    } else if (args.publish) {
      publishedAfterPublish = true;
      publishedDate = { afterPublish: true };
    } else {
      warnings.push('The entity has no publish time yet, so no published date is set: publish it, then sync again.');
    }
  }

  // Compare with what the entity holds, at its newest versions.
  const create: PlannedItem[] = [];
  const update: PlannedUpdate[] = [];
  const kept: KeptItem[] = [];
  const covered = new Set<string>();
  let unchanged = 0;
  for (const [key, want] of desired) {
    const value = showValue(want.kind, want.fields);
    const item = state?.items.get(key);
    if (!item) {
      create.push({ key, value, source: want.source });
      continue;
    }
    if (!differs(want, item.latest)) {
      unchanged += 1;
      covered.add(key); // Its newest version is what's wanted, draft or not.
      continue;
    }
    const current = showValue(want.kind, item.latest);
    if (!args.overwrite) {
      kept.push({ key, value, source: want.source, current, reason: 'differs: the editors\' content, kept (overwrite to replace it)' });
    } else if (item.hasDraft && !names(args.supersedeDrafts ?? [], item)) {
      kept.push({
        key,
        value,
        source: want.source,
        current,
        reason: 'a draft is waiting, someone\'s unpublished work: list it in supersedeDrafts to save on top of it',
      });
    } else {
      update.push({ key, value, source: want.source, from: current });
      covered.add(key);
      if (!item.verified) warnings.push(`${key}: its history couldn't be read, so it may have a draft this replaces.`);
    }
  }
  for (const entry of create) covered.add(entry.key);
  const notInCall = state ? [...state.items.keys()].filter((key) => !desired.has(key)).sort() : [];

  // Publishing after the writes.
  let publish: SyncPlan['publish'];
  if (args.publish) {
    const empty: EntityState = { entity: entity ?? ({} as Entity), items: new Map() };
    const checks = publishChecks(state ?? empty, covered, args.checkedDrafts ?? [], args.allowUnverified ?? false);
    blocked.push(...checks.blocked.filter((message) => !(entity === undefined && message.includes('in progress'))));
    const setsDate = desired.has(PUBLISHED_KEY) || publishedAfterPublish;
    warnings.push(...checks.warnings.filter((message) => !(setsDate && message.includes('published date-time'))));
    publish = { drafts: checks.drafts };
  }

  const header: SyncPlan['entity'] = entity
    ? headerOf(entity)
    : { create: true, path: normalisePath((args.entity as { path: string }).path), language, variant };
  const changes = { entity: header, create, update, kept, unchanged, notInCall, publishedDate, publish };
  const plan: SyncPlan = {
    planId: planIdOf({ tool: TOOL, args, apiUrl: ctx.apiUrl, changes, state: fingerprint(state) }),
    tool: TOOL,
    ...changes,
    blocked,
    warnings,
  };
  return { plan, entity, state, desired, publishedAfterPublish };
}

/** A caller's item as the API's fields, with a reference's target found. Pushes to `blocked` and answers undefined on a problem. */
async function toDesired(
  ctx: WriteContext,
  input: ItemInput,
  language: string,
  variant: string,
  blocked: string[],
): Promise<DesiredItem | undefined> {
  const sortOrder = input.sortOrder ?? 0;
  const at = itemKey(input.kind, input.name, sortOrder);
  const fields: Record<string, unknown> = {};
  if (input.kind === 'reference') {
    if (Boolean(input.entityUrn) === Boolean(input.entityPath)) {
      blocked.push(`${at} needs entityUrn or entityPath for its target, one of them.`);
      return undefined;
    }
    const locator: EntityLocator = input.entityUrn
      ? { urn: input.entityUrn }
      : { path: input.entityPath!, language, variant };
    const target = await findEntity(ctx.client, locator).catch(() => undefined);
    if (!target) {
      blocked.push(`${at} refers to ${input.entityUrn ?? input.entityPath}, which has no entity${input.entityPath ? ` in ${language}` : ''} yet: create it first.`);
      return undefined;
    }
    fields['entityReference'] = { urn: target.urn };
    return { kind: input.kind, name: input.name, sortOrder, fields, source: `given: ${input.entityPath ?? input.entityUrn}` };
  }
  for (const field of VALUE_FIELDS[input.kind]) {
    const value = (input as unknown as Record<string, unknown>)[field];
    if (value !== undefined) fields[field] = value;
  }
  return { kind: input.kind, name: input.name, sortOrder, fields, source: 'given' };
}

export async function planSync(ctx: WriteContext, args: SyncArgs): Promise<SyncPlan> {
  return (await makePlan(ctx, args)).plan;
}

export async function applySync(ctx: WriteContext, args: SyncArgs, planId: string | undefined) {
  const planned = await makePlan(ctx, args);
  const plan = checkApply(planned.plan, planId);
  const log = { tool: TOOL, planId: plan.planId };

  // The entity.
  let entityUrn = planned.entity?.urn;
  if (!entityUrn) {
    if (isUrnLocator(args.entity)) throw new BaackMcpError('NOT_FOUND', `No entity ${args.entity.urn}.`);
    const { path, language, variant } = args.entity;
    const owner = await ownerOf(ctx.client);
    const created = await recorded(ctx.audit, { ...log, action: 'create-entity', endpoint: Endpoint.ENTITY }, () =>
      ctx.client.create<Entity>(Endpoint.ENTITY, {
        owner: { urn: owner },
        status: 'DRAFT_UNPUBLISHED',
        name: normalisePath(path),
        language,
        variant,
      }),
    );
    if (!created?.urn) throw new BaackMcpError('CREATE_FAILED', 'Creating the entity returned no URN.');
    if (parseEntityName(created.name).path !== normalisePath(path)) {
      throw new BaackMcpError('CREATE_FAILED', `The entity was created as ${created.name}, not at ${normalisePath(path)}.`);
    }
    entityUrn = created.urn;
  }

  // The items.
  const created: { key: string; urn: string | undefined }[] = [];
  const updated: { key: string; urn: string | undefined }[] = [];
  for (const entry of plan.create) {
    const want = planned.desired.get(entry.key)!;
    const saved = await recorded(
      ctx.audit,
      { ...log, action: 'create', endpoint: KINDS[want.kind].endpoint, key: entry.key },
      () => ctx.client.create<{ urn?: string }>(KINDS[want.kind].endpoint, createBody(want, entityUrn!)),
    );
    created.push({ key: entry.key, urn: saved?.urn });
  }
  for (const entry of plan.update) {
    const want = planned.desired.get(entry.key)!;
    const latest = planned.state!.items.get(entry.key)!.latest;
    const saved = await recorded(
      ctx.audit,
      { ...log, action: 'update', endpoint: KINDS[want.kind].endpoint, urn: latest.urn, key: entry.key, before: latest },
      () => ctx.client.update<{ urn?: string }>(KINDS[want.kind].endpoint, latest.urn!, updateBody(want, latest, entityUrn!)),
      () => latest.urn,
    );
    if (!saved?.urn) throw new BaackMcpError('SAVE_FAILED', `Saving ${entry.key} returned no URN.`);
    updated.push({ key: entry.key, urn: saved.urn });
  }

  // Check the newest versions now hold what was asked.
  const written = [...plan.create, ...plan.update].map((entry) => entry.key);
  let after = await readEntityState(ctx.client, entityUrn);
  const mismatched = written.filter((key) => {
    const item = after.items.get(key);
    return !item || differs(planned.desired.get(key)!, item.latest);
  });
  if (mismatched.length) {
    throw new BaackMcpError('VERIFY_FAILED', `After saving, these still differ: ${mismatched.join(', ')}.`, {
      created,
      updated,
    });
  }

  // Publishing.
  let status: Entity['status'] = after.entity.status;
  let publishedDate: { value: unknown; urn?: string | undefined } | undefined;
  if (args.publish) {
    status = await publishEntity(ctx, TOOL, plan.planId, entityUrn);
    after = await readEntityState(ctx.client, entityUrn);
    if (planned.publishedAfterPublish && !after.items.has(PUBLISHED_KEY)) {
      const value = asApiTimestamp(after.entity.publishTimestamp);
      if (!value) throw new BaackMcpError('NO_PUBLISH_TIME', 'The entity has no publish time yet, so its published date wasn\'t set: sync again.');
      const want: DesiredItem = { kind: 'dateTime', name: 'published', sortOrder: 0, fields: { value }, source: "the entity's publish time" };
      const saved = await recorded(ctx.audit, { ...log, action: 'create', endpoint: Endpoint.DATE_TIME, key: PUBLISHED_KEY }, () =>
        ctx.client.create<{ urn?: string }>(Endpoint.DATE_TIME, createBody(want, entityUrn!)),
      );
      publishedDate = { value, urn: saved?.urn };
    }
  }

  const stillWaiting = args.publish ? [...after.items.values()].filter((item) => item.hasDraft).map((item) => item.key) : undefined;
  return {
    applied: true,
    entity: headerOf((await readEntity(ctx.client, { urn: entityUrn })) ?? after.entity),
    created,
    updated,
    kept: plan.kept.map((entry) => entry.key),
    ...(args.publish ? { publishStatus: status } : {}),
    ...(publishedDate ? { publishedDate } : {}),
    ...(stillWaiting?.length ? { stillWaiting } : {}),
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
