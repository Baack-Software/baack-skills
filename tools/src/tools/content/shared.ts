/**
 * What the content tools share: choosing a page from the options, listing a company's pages under a path, naming an
 * item (`name:sortOrder`), and small views of item values, ages and who saved a version.
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { normalisePath, parseEntityName, type EntityLocator } from '../../core/entities.ts';
import { BaackMcpError, describeError } from '../../core/errors.ts';
import { ITEM_KINDS, type ItemKind, type ItemSummary } from '../../core/items.ts';
import { isUrn } from '../../core/urn.ts';
import { searchRecords, str } from '../support.ts';
import type { OptionSpec, ToolContext, Values } from '../types.ts';

/** The options every tool about one page takes. */
export const PAGE_OPTIONS: Record<string, OptionSpec> = {
  page: { type: 'string', help: 'The page: a path (with --language) or a URN.' },
  path: { type: 'string', help: 'The page\'s path, such as /sectors/vets (with --language).' },
  urn: { type: 'string', help: 'The page\'s URN.' },
  language: { type: 'string', help: 'The page\'s language, such as en-GB.' },
  variant: { type: 'string', help: 'The page\'s variant (none by default).' },
};

/** The options of the tools that read the pages under a path. */
export const SCOPE_OPTIONS: Record<string, OptionSpec> = {
  path: { type: 'string', help: 'Pages at or under this path (default: every page).' },
  language: { type: 'string', help: 'Only pages in this language.' },
  variant: { type: 'string', help: 'Only pages with this variant.' },
};

/** The page the options name, as an exact locator. */
export function pageLocator(ctx: ToolContext, values: Values): EntityLocator {
  const urn = str(ctx, values, 'urn');
  const page = str(ctx, values, 'page');
  const path = str(ctx, values, 'path');
  if ([urn, page, path].filter(Boolean).length > 1) throw new BaackMcpError('BAD_ARGUMENT', 'Give one of --page, --path or --urn.');
  return locatorOf(urn ?? page ?? path, str(ctx, values, 'language'), str(ctx, values, 'variant'));
}

/** A page given as a path or URN, with the language and variant a path needs. */
export function locatorOf(page: string | undefined, language: string | undefined, variant: string | undefined): EntityLocator {
  if (!page) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the page: --path <path> --language <code>, or --urn <urn>.');
  if (isUrn(page)) return { urn: page };
  if (!language) throw new BaackMcpError('MISSING_ARGUMENT', `Give --language for ${page}: a path has a page per language.`);
  return { path: normalisePath(page), language, variant: variant ?? '' };
}

/** `hero_title` or `hero_title:2`. */
export function parseItemRef(text: string): { name: string; sortOrder: number } {
  const match = /^(.+?)(?::(-?\d+))?$/.exec(text.trim());
  if (!match || !match[1]) throw new BaackMcpError('BAD_ARGUMENT', `An item is name or name:sortOrder: ${text}`);
  return { name: match[1], sortOrder: match[2] === undefined ? 0 : Number(match[2]) };
}

export function kindOf(text: string | undefined): ItemKind | undefined {
  if (text === undefined) return undefined;
  const found = ITEM_KINDS.find((kind) => kind.toLowerCase() === text.toLowerCase());
  if (!found) throw new BaackMcpError('BAD_ARGUMENT', `--kind is one of ${ITEM_KINDS.join(', ')}: ${text}`);
  return found;
}

/** Whether a path is the prefix or under it: `/sectors` holds `/sectors/vets`, not `/sectors-old`. */
export function underPath(path: string, prefix: string | undefined): boolean {
  if (!prefix) return true;
  const base = normalisePath(prefix);
  return base === '/' || path === base || path.startsWith(`${base}/`);
}

export interface PageSummary {
  urn: string;
  path: string;
  language: string;
  variant: string;
  status: string;
  publishTimestamp: string | null;
}

export const isPublished = (status: string | undefined) => status === 'PUBLISHED' || status === 'PUBLISHED_WITH_DRAFTS' || status === 'PUBLISH';

/** The company's content pages under a path, by path, language and variant. */
/** A page the search found but whose record couldn't be read, so its language and status are unknown. */
export interface UnreadablePage {
  urn: string;
  path: string;
  problem: string;
}

/**
 * The company's content pages, from a search. When the search doesn't give a page's language or status, the raw
 * entity is read (not the entity view, which renders content for readers and may not serve every page). A page that
 * still can't be read goes in `unreadable`, when given, instead of failing the whole list.
 */
export async function listPages(
  ctx: ToolContext,
  filter: { path?: string | undefined; language?: string | undefined; variant?: string | undefined; status?: 'published' | 'unpublished' | undefined } = {},
  unreadable?: UnreadablePage[],
): Promise<PageSummary[]> {
  const found = await searchRecords(ctx, ['ENTITY']);
  const pages: PageSummary[] = [];
  for (const result of found) {
    let entity = (result.item && typeof result.item === 'object' ? result.item : {}) as Partial<Entity>;
    const name = entity.name ?? result.name ?? '';
    const parsed = parseEntityName(name);
    if (parsed.kind !== 'content' || !parsed.path) continue;
    if (!underPath(parsed.path, filter.path)) continue;
    if (!entity.language || !entity.status) {
      try {
        entity = await ctx.client.read<Entity>(Endpoint.ENTITY, result.urn);
      } catch (error) {
        if (!unreadable) throw error;
        unreadable.push({ urn: result.urn, path: parsed.path, problem: describeError(error).message });
        continue;
      }
    }
    const page: PageSummary = {
      urn: result.urn,
      path: parsed.path,
      language: entity.language ?? '',
      variant: entity.variant ?? '',
      status: entity.status ?? '',
      publishTimestamp: entity.publishTimestamp ?? null,
    };
    if (filter.language && page.language.toLowerCase() !== filter.language.toLowerCase()) continue;
    if (filter.variant !== undefined && page.variant !== filter.variant) continue;
    if (filter.status === 'published' && !isPublished(page.status)) continue;
    if (filter.status === 'unpublished' && page.status !== 'DRAFT_UNPUBLISHED') continue;
    pages.push(page);
  }
  return pages.sort((a, b) => a.path.localeCompare(b.path) || a.language.localeCompare(b.language) || a.variant.localeCompare(b.variant));
}

const NOT_VALUE = new Set(['kind', 'name', 'sortOrder', 'urn', 'isPublished', 'createdTimestamp', 'createdBy', 'updatedBy', 'identityForLogs']);

/** An item's value fields only. */
export function valueOf(item: ItemSummary): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).filter(([field]) => !NOT_VALUE.has(field)));
}

/**
 * Who saved a version, when the API says. The spec gives item versions no author, so this reads the fields an author
 * might come in and answers null without one.
 */
export function savedBy(item: ItemSummary): string | null {
  for (const field of ['createdBy', 'updatedBy', 'identityForLogs', 'author']) {
    const value = item[field] as { urn?: string; label?: string | null } | string | null | undefined;
    if (typeof value === 'string' && value) return value;
    if (value && typeof value === 'object') return value.label ?? value.urn ?? null;
  }
  return null;
}

/** A timestamp the API gives without a zone, as an instant. */
export function instant(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Whole days from a timestamp to now. */
export function ageDays(ctx: ToolContext, value: string | null | undefined): number | null {
  const at = instant(value);
  return at === undefined ? null : Math.floor((ctx.now().getTime() - at) / 86_400_000);
}

/** Matches `path#name:sortOrder` or `path#name` (or just `name:sortOrder` when no path is given) against an item. */
export function namedIn(listed: string[], path: string | undefined, item: { name: string; sortOrder: number }): boolean {
  return listed.some((entry) => {
    const [where, what] = entry.includes('#') ? [entry.slice(0, entry.indexOf('#')), entry.slice(entry.indexOf('#') + 1)] : [undefined, entry];
    if (where !== undefined && path !== undefined && normalisePath(where) !== path) return false;
    const ref = parseItemRef(what);
    return ref.name === item.name && (what.includes(':') ? ref.sortOrder === item.sortOrder : true);
  });
}
