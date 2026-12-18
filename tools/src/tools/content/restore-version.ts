/**
 * restore-version: brings back an earlier version of an item by saving its value as a new version (a draft on a
 * published page), through the core; the version it replaces stays in history. Never publishes.
 */

import { readEntity, parseEntityName } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { locateItem } from '../../core/history.ts';
import { applyRestore, planRestore, type RestoreArgs } from '../../core/restore.ts';
import { isValueKind } from '../../core/values.ts';
import { checked, list, plan, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { kindOf, PAGE_OPTIONS, pageLocator, parseItemRef } from './shared.ts';

export const restoreVersionTool: Tool = {
  name: 'restore-version',
  area: 'content',
  summary: 'Saves an earlier version of an item as a new draft; the replaced version stays in history.',
  options: {
    ...PAGE_OPTIONS,
    item: { type: 'string', multiple: true, help: 'The item: name or name:sortOrder (one).' },
    kind: { type: 'string', help: 'The item\'s kind, when two kinds share a name.' },
    'version-urn': { type: 'string', help: 'The version to bring back (get-history). Default: the one before the newest.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const items = list(ctx, values, 'item');
    if (items.length !== 1) throw new BaackMcpError('MISSING_ARGUMENT', 'Give one --item: name or name:sortOrder.');
    const ref = parseItemRef(items[0]!);
    const entity = await readEntity(ctx.client, pageLocator(ctx, values));
    const path = parseEntityName(entity.name).path ?? entity.name;
    const { kind } = await locateItem(ctx.client, { urn: entity.urn }, ref.name, ref.sortOrder, kindOf(str(ctx, values, 'kind')));
    if (!isValueKind(kind)) throw new BaackMcpError('BAD_ARGUMENT', `${ref.name} is an ${kind}: upload-image changes an image.`);
    const args: RestoreArgs = {
      entity: { urn: entity.urn },
      kind,
      name: ref.name,
      sortOrder: ref.sortOrder,
      versionUrn: str(ctx, values, 'version-urn'),
    };
    const core = await planRestore(ctx, args);
    const blocked = [...core.blocked];
    const warnings = [...core.warnings];
    if (entity.status !== 'DRAFT_UNPUBLISHED' && core.willSave) warnings.push(`${path} is published: the restored value is a draft until a publisher publishes.`);
    const made = plan(
      ctx,
      'restore-version',
      args,
      { page: core.entity, key: core.key, newest: core.newest, restore: core.restore, willSave: core.willSave },
      core.planId,
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    if (!core.willSave) return { applied: false, reason: 'The newest version already holds that value.' };
    const result = await applyRestore(ctx, args, core.planId);
    return { applied: true, page: path, key: result.key, saved: result.saved, restoredFrom: result.restoredFrom, live: result.live };
  },
};
