/**
 * set_published_date: gives an entity a `published` date-time item (safety rule 5), ported from the site's
 * backfill-published. Every publish moves an entity's publish time, so a page that shows a date needs the date kept
 * in an item. An entity that already has one keeps it: it's the editors'.
 *
 * The date is given, or taken from the entity's publish time (right for an entity published once), or from its
 * earliest item's creation time (when it got its content, just before its first publish; the API keeps no history of
 * publishes).
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { recorded, FileAudit } from './audit.ts';
import { readEntity, type EntityLocator } from './entities.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { headerOf, PUBLISHED_KEY, type EntityHeader, type WriteContext } from './publish.ts';
import { fingerprint, readEntityState } from './state.ts';
import { createBody, UTC_TIMESTAMP } from './values.ts';

export type DateSource = 'publishTime' | 'firstItemCreated';

export interface PublishedDateArgs {
  entity: EntityLocator;
  /** A UTC timestamp with no zone, such as 2026-11-26T09:00:00. Without it, the date comes from `from`. */
  date?: string | undefined;
  /** Where the date comes from when none is given. Default: the entity's publish time. */
  from?: DateSource | undefined;
}

export interface PublishedDatePlan extends PlanBase {
  entity: EntityHeader;
  /** The item there is already, kept as it is. */
  existing?: { value: unknown; urn?: string | undefined } | undefined;
  /** The item to create. */
  create?: { value: string; source: string } | undefined;
}

const TOOL = 'set_published_date';

/** A timestamp as the API takes it: UTC with no zone. One with a Z is the same instant without it. */
export function asApiTimestamp(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.replace(/Z$/, '');
  return UTC_TIMESTAMP.test(trimmed) ? trimmed : undefined;
}

export async function planPublishedDate(ctx: WriteContext, args: PublishedDateArgs): Promise<PublishedDatePlan> {
  const entity = await readEntity(ctx.client, args.entity);
  const state = await readEntityState(ctx.client, entity.urn);
  const blocked: string[] = [];
  const warnings: string[] = [];
  const existing = state.items.get(PUBLISHED_KEY);
  let create: PublishedDatePlan['create'];

  if (existing) {
    warnings.push(`The entity has a published date already, ${String(existing.latest['value'])}: it's kept as it is.`);
  } else if (args.date !== undefined) {
    if (UTC_TIMESTAMP.test(args.date)) create = { value: args.date, source: 'given' };
    else blocked.push(`date must be UTC with no zone, such as 2026-11-26T09:00:00, not ${args.date}.`);
  } else if ((args.from ?? 'publishTime') === 'publishTime') {
    const value = entity.status === 'DRAFT_UNPUBLISHED' ? undefined : asApiTimestamp(entity.publishTimestamp);
    if (value) {
      create = { value, source: "the entity's publish time" };
      warnings.push(
        'An entity published again since its first publish has a later publish time: if so, give the date, or use ' +
          'from: firstItemCreated.',
      );
    } else {
      blocked.push('The entity has no publish time yet: give the date, or use from: firstItemCreated.');
    }
  } else {
    const earliest = [...state.items.values()]
      .map((item) => asApiTimestamp(item.live.createdTimestamp))
      .filter((value): value is string => Boolean(value))
      .sort()[0];
    if (earliest) create = { value: earliest, source: 'its first item\'s creation time' };
    else blocked.push('The entity has no items with a creation time: give the date.');
  }

  const changes = {
    entity: headerOf(entity),
    ...(existing ? { existing: { value: existing.latest['value'], urn: existing.latest.urn } } : {}),
    ...(create ? { create } : {}),
  };
  if (create && entity.status !== 'DRAFT_UNPUBLISHED') warnings.push('The entity is published: the new item is live at once.');
  return {
    planId: planIdOf({ tool: TOOL, args, apiUrl: ctx.apiUrl, changes, state: fingerprint(state) }),
    tool: TOOL,
    ...changes,
    blocked,
    warnings,
  };
}

export async function applyPublishedDate(ctx: WriteContext, args: PublishedDateArgs, planId: string | undefined) {
  const plan = checkApply(await planPublishedDate(ctx, args), planId);
  if (!plan.create) return { applied: false, plan };
  const item = { kind: 'dateTime' as const, name: 'published', sortOrder: 0, fields: { value: plan.create.value }, source: plan.create.source };
  const saved = await recorded(
    ctx.audit,
    { tool: TOOL, planId: plan.planId, action: 'create', endpoint: Endpoint.DATE_TIME, key: PUBLISHED_KEY },
    () => ctx.client.create<{ urn?: string }>(Endpoint.DATE_TIME, createBody(item, plan.entity.urn)),
  );
  return {
    applied: true,
    entity: plan.entity,
    created: { key: PUBLISHED_KEY, value: plan.create.value, urn: saved?.urn },
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
