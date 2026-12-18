/**
 * add-item: adds one item to an existing page, through the core's content sync. On an unpublished page it stays
 * unpublished with the page. On a published page a new item is LIVE AT ONCE (there's no draft of a new item), so it's
 * refused without --allow-live, which needs a yes from someone allowed to publish.
 */

import { readEntity, parseEntityName } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { applySync, planSync, type ItemInput, type SyncArgs } from '../../core/sync.ts';
import { isValueKind } from '../../core/values.ts';
import { checked, flag, int, plan, str } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import { parseValue } from './save-drafts.ts';
import { isPublished, PAGE_OPTIONS, pageLocator } from './shared.ts';

function itemFrom(ctx: ToolContext, values: Values): ItemInput {
  const given = (ctx.input['item'] && typeof ctx.input['item'] === 'object' ? ctx.input['item'] : {}) as Partial<ItemInput> & { kind?: string };
  const kind = str(ctx, values, 'kind') ?? given.kind;
  const name = (typeof values['name'] === 'string' ? values['name'] : undefined) ?? given.name;
  if (!kind || !name) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the item: --kind and --name, with --value (or the fields in --input "item").');
  if (!isValueKind(kind)) {
    throw new BaackMcpError('BAD_ARGUMENT', kind === 'image' ? 'An image item is added with upload-image.' : `--kind is one of text, markdown, template, boolean, double, long, money, dateTime, link, reference, json, latLong: ${kind}`);
  }
  const sortOrder = (typeof values['sort-order'] === 'string' ? int(ctx, values, 'sort-order') : undefined) ?? given.sortOrder ?? 0;
  const value = typeof values['value'] === 'string' ? parseValue(kind, values['value']) : given.value;
  return { ...given, kind, name, sortOrder, ...(value !== undefined ? { value } : {}) } as ItemInput;
}

export const addItemTool: Tool = {
  name: 'add-item',
  area: 'content',
  summary: 'Adds one item to an existing page. LIVE AT ONCE on a published page: needs --allow-live.',
  options: {
    ...PAGE_OPTIONS,
    kind: { type: 'string', help: 'The item\'s kind: text, markdown, link, ...' },
    name: { type: 'string', help: 'The item\'s name, such as faq_question.' },
    'sort-order': { type: 'string', help: 'Its sort order (default 0).' },
    value: { type: 'string', help: 'Its value (fields of a link or money go in --input "item").' },
    'allow-live': { type: 'boolean', help: 'On a published page: the item goes live at once. Only after a publisher\'s yes.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const entity = await readEntity(ctx.client, pageLocator(ctx, values));
    const item = itemFrom(ctx, values);
    const args: SyncArgs = { entity: { urn: entity.urn }, items: [item] };
    const sync = await planSync(ctx, args);
    const path = parseEntityName(entity.name).path ?? entity.name;
    const key = `${item.kind} ${item.name}:${item.sortOrder ?? 0}`;
    const blocked = [...sync.blocked];
    const warnings = [...sync.warnings];
    if (sync.kept.length || sync.unchanged) blocked.push(`${path} has ${key} already: change it with save-drafts.`);
    const live = isPublished(entity.status);
    if (live) {
      if (!flag(ctx, values, 'allow-live')) {
        blocked.push(`${path} is published, so a new item is LIVE AT ONCE. Only someone allowed to publish can agree to that (--allow-live); otherwise propose the item in a review task (request-approval).`);
      }
      warnings.push(`THIS ITEM GOES LIVE AT ONCE: ${path} is published, and a new item has no draft (on a static site, from its next build).`);
    }
    const made = plan(
      ctx,
      'add-item',
      { args, allowLive: flag(ctx, values, 'allow-live') },
      { page: sync.entity, add: sync.create[0] ?? null, live },
      sync.planId,
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    const result = await applySync(ctx, args, sync.planId);
    return {
      applied: true,
      page: result.entity,
      added: result.created,
      ...(live ? { live: 'The item is live now.' } : { note: 'The item is unpublished with the page.' }),
    };
  },
};
