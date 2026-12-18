/**
 * set-published-date: gives a page a `published` date-time item, through the core, so a publish doesn't move the date
 * the page shows. A page that has one keeps it. On a published page the new item is live at once; it holds the date
 * the page already shows.
 */

import { applyPublishedDate, planPublishedDate, type PublishedDateArgs } from '../../core/dates.ts';
import { checked, oneOf, plan, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { PAGE_OPTIONS, pageLocator } from './shared.ts';

export const setPublishedDateTool: Tool = {
  name: 'set-published-date',
  area: 'content',
  summary: 'Gives a page a published date-time item, so publishing doesn\'t move the date it shows.',
  options: {
    ...PAGE_OPTIONS,
    date: { type: 'string', help: 'The date, UTC with no zone, such as 2026-11-26T09:00:00.' },
    source: { type: 'string', help: 'Without --date: publish-time (default) or first-item-created.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const source = oneOf(ctx, values, 'source', ['publish-time', 'first-item-created'] as const);
    const args: PublishedDateArgs = {
      entity: pageLocator(ctx, values),
      date: str(ctx, values, 'date'),
      from: source === 'first-item-created' ? 'firstItemCreated' : 'publishTime',
    };
    const core = await planPublishedDate(ctx, args);
    const fix = (message: string) => message.replace('use from: firstItemCreated', 'use --source first-item-created').replace('give the date', 'give --date');
    const made = plan(
      ctx,
      'set-published-date',
      args,
      { page: core.entity, existing: core.existing ?? null, create: core.create ?? null },
      core.planId,
      { blocked: core.blocked.map(fix), warnings: core.warnings.map(fix) },
    );
    if (!apply) return made;
    checked(made, apply);
    const result = await applyPublishedDate(ctx, args, core.planId);
    if (!result.applied) return { applied: false, reason: 'The page has a published date already: it is kept.', existing: core.existing };
    return { applied: true, page: core.entity.path ?? core.entity.name, created: 'created' in result ? result.created : undefined };
  },
};
