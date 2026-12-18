/**
 * list-drafts: the pages with drafts waiting to be published, oldest first. One search finds every page, and each
 * page's status says whether it has drafts (PUBLISHED_WITH_DRAFTS); only those have their items' histories read, for the
 * items whose newest version isn't the live one, when that draft was saved, how many days ago, and who saved it (when
 * the API says). Unpublished pages are listed apart: the whole page waits for a publish.
 */

import { readEntityState } from '../../core/state.ts';
import { int, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { ageDays, listPages, SCOPE_OPTIONS, savedBy, type UnreadablePage } from './shared.ts';

export const listDraftsTool: Tool = {
  name: 'list-drafts',
  area: 'content',
  summary: 'Pages with drafts waiting to be published: per item, the draft\'s age and who saved it.',
  options: {
    ...SCOPE_OPTIONS,
    limit: { type: 'string', help: 'At most this many pages with drafts to read (default 200).' },
  },
  write: false,
  async run(ctx, values) {
    const limit = int(ctx, values, 'limit') ?? 200;
    const unreadable: UnreadablePage[] = [];
    const all = await listPages(ctx, { path: str(ctx, values, 'path'), language: str(ctx, values, 'language'), variant: str(ctx, values, 'variant') }, unreadable);
    const unpublished = all
      .filter((page) => page.status === 'DRAFT_UNPUBLISHED')
      .map((page) => ({ path: page.path, language: page.language, variant: page.variant, urn: page.urn }));
    const withDrafts = all.filter((page) => page.status === 'PUBLISHED_WITH_DRAFTS');
    const pages = [];
    const unknown: { path: string; language: string; key: string; reason: string | undefined }[] = [];
    for (const page of withDrafts.slice(0, limit)) {
      const state = await readEntityState(ctx.client, page.urn);
      const items = [];
      for (const item of state.items.values()) {
        if (!item.verified) unknown.push({ path: page.path, language: page.language, key: item.key, reason: item.unverifiedReason });
        if (!item.hasDraft) continue;
        const savedAt = item.latest.createdTimestamp ?? null;
        items.push({ key: item.key, savedAt, ageDays: ageDays(ctx, savedAt), savedBy: savedBy(item.latest) });
      }
      items.sort((a, b) => (a.savedAt ?? '').localeCompare(b.savedAt ?? ''));
      const oldest = items[0];
      pages.push({
        urn: page.urn,
        path: page.path,
        language: page.language,
        variant: page.variant,
        status: state.entity.status,
        oldestDraft: oldest?.savedAt ?? null,
        ageDays: oldest?.ageDays ?? null,
        savedBy: [...new Set(items.map((item) => item.savedBy).filter((who): who is string => who !== null))],
        items,
        ...(items.length ? {} : { problem: "The page's status says it has drafts, but no item has a version newer than its live one: look at it in Baack. An item added since the last publish can be missing from what the API answers." }),
      });
    }
    pages.sort((a, b) => (a.oldestDraft ?? '').localeCompare(b.oldestDraft ?? ''));
    return {
      pagesFound: all.length,
      pagesWithDrafts: withDrafts.length,
      ...(withDrafts.length > limit ? { truncated: `${withDrafts.length - limit} pages with drafts weren't read: raise --limit or narrow --path.` } : {}),
      pages,
      unpublished,
      ...(unknown.length ? { unknown } : {}),
      ...(unreadable.length ? { unreadable } : {}),
      ...(pages.some((page) => page.items.some((item) => item.savedBy === null))
        ? { note: 'savedBy is null where the API doesn\'t say who saved a draft: get-history shows each version.' }
        : {}),
    };
  },
};
