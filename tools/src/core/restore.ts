/**
 * restore_item_version: brings back an earlier version of an item by saving its value as a new version (a draft on a
 * published entity), so the version being replaced stays in history. Ported from the site's restore-body script, for
 * any item with a value. `publish` publishes after, under the publish checks.
 */

import type { BaackClient } from '@baack-software/baack-ts-client';
import { FileAudit } from './audit.ts';
import { readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError } from './errors.ts';
import { KINDS, summariseItem, type AnyItem, type ItemSummary } from './items.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { headerOf, publishChecks, publishEntity, type DraftReport, type EntityHeader, type WriteContext } from './publish.ts';
import { fingerprint, itemKey, readEntityState } from './state.ts';
import { differs, fieldsOf, type ValueKind } from './values.ts';
import { saveVersion } from './writes.ts';

export interface RestoreArgs {
  entity: EntityLocator;
  kind: ValueKind;
  name: string;
  sortOrder?: number | undefined;
  /** The version to bring back, by URN (from get_item_history). Default: the one before the newest. */
  versionUrn?: string | undefined;
  /** False leaves an item with a draft waiting. By default the restored value is saved on top of it. */
  overDraft?: boolean | undefined;
  publish?: boolean | undefined;
  checkedDrafts?: string[] | undefined;
  allowUnverified?: boolean | undefined;
}

interface VersionView {
  urn: string | undefined;
  createdTimestamp: string | null | undefined;
  isPublished: boolean | null | undefined;
  value: Record<string, unknown>;
}

export interface RestorePlan extends PlanBase {
  entity: EntityHeader;
  key: string;
  /** The newest version, which the restore replaces (it stays in history). */
  newest: VersionView;
  /** The version brought back. */
  restore: VersionView;
  /** False when the newest version already holds that value. */
  willSave: boolean;
  publish?: { willPublish: boolean; drafts: DraftReport[] } | undefined;
}

const TOOL = 'restore_item_version';
const MAX_HISTORY_PAGES = 20;

/** Every version of an item, newest first, following history pages. */
async function allVersions(client: BaackClient, kind: ValueKind, urn: string): Promise<ItemSummary[]> {
  const versions: ItemSummary[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
    const raw = await client.read<{ history?: AnyItem[] | null; pagination?: { after?: string | null } | null }>(
      KINDS[kind].history,
      urn,
      after ? { after } : undefined,
    );
    const fresh = (raw.history ?? []).map((item) => summariseItem(kind, item)).filter((v) => !versions.some((s) => s.urn === v.urn));
    versions.push(...fresh);
    after = raw.pagination?.after ?? undefined;
    if (!after || fresh.length === 0) break;
  }
  return versions.sort((a, b) => (b.createdTimestamp ?? '').localeCompare(a.createdTimestamp ?? ''));
}

function view(kind: ValueKind, version: ItemSummary): VersionView {
  return { urn: version.urn, createdTimestamp: version.createdTimestamp, isPublished: version.isPublished, value: fieldsOf(kind, version) };
}

export async function planRestore(ctx: WriteContext, args: RestoreArgs): Promise<RestorePlan> {
  const entity = await readEntity(ctx.client, args.entity);
  const state = await readEntityState(ctx.client, entity.urn);
  const key = itemKey(args.kind, args.name, args.sortOrder ?? 0);
  const item = state.items.get(key);
  if (!item?.live.urn) throw new BaackMcpError('ITEM_NOT_FOUND', `The entity has no item ${key}.`);
  const versions = await allVersions(ctx.client, args.kind, item.live.urn);
  const newest = versions[0] ?? item.latest;
  const restore = args.versionUrn ? versions.find((v) => v.urn === args.versionUrn) : versions[1];
  if (!restore) {
    throw new BaackMcpError(
      'VERSION_NOT_FOUND',
      args.versionUrn ? `${args.versionUrn} isn't a version of ${key}.` : `${key} has no earlier version.`,
    );
  }

  const blocked: string[] = [];
  const warnings: string[] = [];
  const wanted = { kind: args.kind, name: args.name, sortOrder: args.sortOrder ?? 0, fields: fieldsOf(args.kind, restore), source: 'restore' };
  const willSave = differs(wanted, newest);
  if (!willSave) warnings.push('The newest version already holds that value: nothing to save.');
  if (willSave && item.hasDraft && args.overDraft === false) {
    blocked.push(`A draft of ${key} is waiting (the newest version), and overDraft is false: it's left.`);
  } else if (willSave && item.hasDraft) {
    warnings.push(
      `A draft of ${key} is already waiting, so the restored value is saved on top of it. Publishing takes the newest version and skips the earlier draft (it stays in the history): tell whoever saved it.`,
    );
  }
  if (!item.verified) warnings.push(`${key}'s history couldn't be read in full: ${item.unverifiedReason ?? ''}`);

  let publish: RestorePlan['publish'];
  if (args.publish) {
    const covered = new Set([key]);
    const checks = publishChecks(state, covered, args.checkedDrafts ?? [], args.allowUnverified ?? false);
    const willPublish = willSave || checks.drafts.length > 0 || entity.status === 'DRAFT_UNPUBLISHED';
    if (willPublish) {
      blocked.push(...checks.blocked);
      warnings.push(...checks.warnings);
    }
    publish = { willPublish, drafts: checks.drafts };
  }

  const changes = { entity: headerOf(entity), key, newest: view(args.kind, newest), restore: view(args.kind, restore), willSave, publish };
  return {
    planId: planIdOf({ tool: TOOL, args, apiUrl: ctx.apiUrl, changes, state: [fingerprint(state), versions.map((v) => v.urn)] }),
    tool: TOOL,
    ...changes,
    blocked,
    warnings,
  };
}

export async function applyRestore(ctx: WriteContext, args: RestoreArgs, planId: string | undefined) {
  const plan = checkApply(await planRestore(ctx, args), planId);
  const log = { tool: TOOL, planId: plan.planId };
  const item = { kind: args.kind, name: args.name, sortOrder: args.sortOrder ?? 0, key: plan.key };
  let saved: string | undefined;
  if (plan.willSave) {
    const state = await readEntityState(ctx.client, plan.entity.urn);
    saved = await saveVersion(ctx, log, item, state.items.get(plan.key)!.latest, plan.restore.value, plan.entity.urn);
  }
  let publishStatus: string | undefined;
  if (plan.publish?.willPublish) publishStatus = await publishEntity(ctx, TOOL, plan.planId, plan.entity.urn);
  const after = await readEntityState(ctx.client, plan.entity.urn);
  const now = after.items.get(plan.key);
  return {
    applied: true,
    key: plan.key,
    ...(saved ? { saved } : {}),
    restoredFrom: plan.restore.urn,
    live: now ? fieldsOf(args.kind, now.live) : undefined,
    ...(publishStatus ? { publishStatus } : {}),
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
