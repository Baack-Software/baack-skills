/**
 * add-to-list: adds a page to an entity list, top or bottom, through the core: the list is read, one entry added, the
 * list saved whole, and every earlier entry checked to be there after. The list as it was goes to the write log.
 */

import { BaackMcpError } from '../../core/errors.ts';
import { applyListAdd, planListAdd, type ListAddArgs } from '../../core/lists.ts';
import { checked, list, oneOf, plan } from '../support.ts';
import type { Tool } from '../types.ts';
import { findListUrn } from './get-list.ts';
import { PAGE_OPTIONS, pageLocator } from './shared.ts';

export const addToListTool: Tool = {
  name: 'add-to-list',
  area: 'content',
  summary: 'Adds a page to an entity list, top or bottom, and checks no other entry was lost.',
  options: {
    ...PAGE_OPTIONS,
    list: { type: 'string', multiple: true, help: 'The list: its name (such as sectors) or URN. One.' },
    position: { type: 'string', help: 'top (default) or bottom.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const lists = list(ctx, values, 'list');
    if (lists.length !== 1) throw new BaackMcpError('MISSING_ARGUMENT', 'Give one --list: its name or URN.');
    const args: ListAddArgs = {
      listUrn: await findListUrn(ctx, lists[0]!),
      entity: pageLocator(ctx, values),
      position: oneOf(ctx, values, 'position', ['top', 'bottom'] as const) ?? 'top',
    };
    const core = await planListAdd(ctx, args);
    const made = plan(
      ctx,
      'add-to-list',
      args,
      { list: core.list, page: core.entity, add: core.add ?? null },
      core.planId,
      { blocked: core.blocked, warnings: [...core.warnings, 'The list is shared: every page or site that reads it will show the new entry (production sites usually skip unpublished pages).'] },
    );
    if (!apply) return made;
    checked(made, apply);
    if (!core.add) return { applied: false, reason: 'The page is in the list already.', list: core.list };
    return applyListAdd(ctx, args, core.planId);
  },
};
