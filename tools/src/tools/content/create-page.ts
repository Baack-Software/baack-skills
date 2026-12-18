/**
 * create-page: creates an unpublished page with all its items, through the core's content sync. Refused when the path
 * has a page in that language and variant, except one this tool started (unpublished, holding nothing that differs):
 * then the apply finishes it, creating only what's missing, so an apply that stopped part way can be run again.
 */

import { normalisePath } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { applySync, planSync, type ItemInput, type SyncArgs } from '../../core/sync.ts';
import { isValueKind } from '../../core/values.ts';
import type { PlanBase } from '../../core/plan.ts';
import { checked, plan, str } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';

/** Items from --input, checked to have a kind that takes values. Images are refused: upload-image adds them. */
export function itemsFrom(raw: unknown, blocked: string[]): ItemInput[] {
  if (!Array.isArray(raw)) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the items in --input as "items": [{ "kind", "name", "sortOrder", value fields }].');
  const items: ItemInput[] = [];
  for (const [index, entry] of raw.entries()) {
    const item = entry as Partial<ItemInput> & { kind?: string };
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name) {
      blocked.push(`Item ${index + 1} has no name.`);
      continue;
    }
    if (typeof item.kind !== 'string' || !isValueKind(item.kind)) {
      blocked.push(
        item.kind === 'image'
          ? `${item.name} is an image: create the page without it, then upload-image.`
          : `${item.name} has kind ${String(item.kind)}: one of text, markdown, template, boolean, double, long, money, dateTime, link, reference, json, latLong.`,
      );
      continue;
    }
    items.push({ ...item, kind: item.kind, name: item.name, sortOrder: item.sortOrder ?? 0 } as ItemInput);
  }
  return items;
}

/**
 * Plans creating a page with the core's sync, and blocks anything but a fresh page or one this tool started: an
 * existing page that's published, or holds items that differ or that the call doesn't name, isn't the one to create.
 */
export async function planCreate(ctx: ToolContext, tool: string, args: SyncArgs, shown: Record<string, unknown>, extra: { blocked?: string[]; warnings?: string[] } = {}) {
  const sync = await planSync(ctx, args);
  const blocked = [...(extra.blocked ?? []), ...sync.blocked];
  const existing = 'urn' in sync.entity ? sync.entity : undefined;
  let resuming = false;
  if (existing) {
    const where = `${existing.path ?? existing.name} (${existing.language}${existing.variant ? `, ${existing.variant}` : ''})`;
    if (existing.status !== 'DRAFT_UNPUBLISHED') blocked.push(`${where} exists and is published: change it with save-drafts or add-item.`);
    else if (sync.kept.length || sync.notInCall.length) {
      blocked.push(`${where} exists already, with other content: change it with save-drafts, or choose another path.`);
    } else resuming = true;
  }
  const made = plan(
    ctx,
    tool,
    args,
    {
      ...shown,
      page: sync.entity,
      ...(resuming ? { resuming: `The page exists, unpublished, with ${sync.unchanged} of these items: only the rest are created.` } : {}),
      create: sync.create.map((entry) => ({ key: entry.key, value: entry.value })),
      unchanged: sync.unchanged,
    },
    sync.planId,
    { blocked, warnings: [...(extra.warnings ?? []), ...sync.warnings] },
  );
  return { made, syncPlanId: sync.planId };
}

export async function applyCreate(ctx: ToolContext, args: SyncArgs, made: PlanBase, apply: string, syncPlanId: string) {
  checked(made, apply);
  const result = await applySync(ctx, args, syncPlanId);
  return {
    applied: true,
    page: result.entity,
    created: result.created,
    ...('auditLog' in result ? { auditLog: result.auditLog } : {}),
  };
}

function args(ctx: ToolContext, values: Values): SyncArgs & { blockedNow: string[] } {
  const path = str(ctx, values, 'path');
  const language = str(ctx, values, 'language');
  if (!path) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the new page\'s path (--path, or "path" in --input).');
  if (!language) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the new page\'s language (--language, or "language" in --input).');
  const blockedNow: string[] = [];
  const items = itemsFrom(ctx.input['items'], blockedNow);
  if (!items.length && !blockedNow.length) blockedNow.push('Give the page at least one item.');
  return { entity: { path: normalisePath(path), language, variant: str(ctx, values, 'variant') ?? '' }, items, createEntity: true, blockedNow };
}

export const createPageTool: Tool = {
  name: 'create-page',
  area: 'content',
  summary: 'Creates an unpublished page with all its items (items from --input).',
  options: {
    path: { type: 'string', help: 'The new page\'s path, such as /sectors/vets (or "path" in --input).' },
    language: { type: 'string', help: 'Its language, such as en-GB.' },
    variant: { type: 'string', help: 'Its variant (none by default).' },
  },
  write: true,
  async run(ctx, values, apply) {
    const { blockedNow, ...syncArgs } = args(ctx, values);
    const { made, syncPlanId } = await planCreate(ctx, 'create-page', syncArgs, {}, { blocked: blockedNow });
    if (!apply) return { ...made, note: 'The page is created unpublished: a publisher publishes it in Baack.' };
    return applyCreate(ctx, syncArgs, made, apply, syncPlanId);
  },
};
