/** list-pages: the company's pages, filtered by path prefix, language, variant and status. */

import { int, oneOf, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { listPages, SCOPE_OPTIONS, type UnreadablePage } from './shared.ts';

export const listPagesTool: Tool = {
  name: 'list-pages',
  area: 'content',
  summary: 'Pages, filtered by path prefix, language, variant and status.',
  options: {
    ...SCOPE_OPTIONS,
    status: { type: 'string', help: 'published (with or without drafts waiting) or unpublished.' },
    limit: { type: 'string', help: 'At most this many pages (default 200).' },
  },
  write: false,
  async run(ctx, values) {
    const status = oneOf(ctx, values, 'status', ['published', 'unpublished'] as const);
    const limit = int(ctx, values, 'limit') ?? 200;
    const unreadable: UnreadablePage[] = [];
    const pages = await listPages(ctx, { path: str(ctx, values, 'path'), language: str(ctx, values, 'language'), variant: str(ctx, values, 'variant'), status }, unreadable);
    return { count: pages.length, truncated: pages.length > limit, pages: pages.slice(0, limit), ...(unreadable.length ? { unreadable } : {}), };
  },
};
