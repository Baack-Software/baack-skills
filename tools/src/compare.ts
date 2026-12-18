/**
 * compare-environments: what differs between two Baack environments (two companies, each with its own API client),
 * such as staging and production. Read only.
 *
 * Nothing shares a URN between companies, so content is matched by what it's called: a page by its short path,
 * language and variant; an item by its page, then its kind, name and sortOrder. Values come from item histories
 * (`readEntityState`), which hold markdown source; the entity view's rendered HTML is never compared.
 */

import type { BaackClient } from '@baack-software/baack-ts-client';
import { normalisePath } from './core/entities.ts';
import { readAllPages, runSearch, type SearchResultSummary } from './core/search.ts';
import { readEntityState, type EntityState, type ItemState } from './core/state.ts';
import { VALUE_FIELDS, isValueKind } from './core/values.ts';
import type { ItemKind, ItemSummary } from './core/items.ts';

export interface Environment {
  /** The profile's name, for the report. */
  label: string;
  client: BaackClient;
  companyUrn: string;
  apiUrl: string;
}

export interface CompareOptions {
  /** Only pages at or under this path, such as `/sectors`. */
  path?: string;
  language?: string;
  variant?: string;
  /** Only items with these names. */
  items?: string[];
  /** Copy from the source's live values (default) or its latest, drafts included. */
  sourceVersion?: 'live' | 'latest';
  /** Include items that are the same. */
  includeSame?: boolean;
  /** Only pages this says yes to, by path (sync's selection). */
  pageFilter?: (path: string) => boolean;
  /** Longest value shown before it's shortened; 0 for no limit. Default 300. */
  maxValueLength?: number;
}

export type PageState = 'new' | 'changed' | 'same' | 'only in target';

export type ItemDiffState =
  | 'new'
  | 'changed'
  | 'changed, draft waiting'
  | 'same'
  | 'same as a waiting draft'
  | 'only in target'
  | 'kind differs';

export interface ItemDiff {
  /** `kind name:sortOrder`. */
  key: string;
  state: ItemDiffState;
  source?: unknown;
  target?: { live: unknown; latest?: unknown };
  /** What a person needs to do, or why sync can't copy it as it is. */
  notes?: string[];
  /** Set when sync can't copy it without a person's help. */
  blocked?: boolean;
  /** Set when its value names the source environment: sync copies it only when the person confirms it. */
  check?: boolean;
}

export interface PageDiff {
  path: string;
  language: string;
  variant: string;
  state: PageState;
  sourceStatus?: string;
  targetStatus?: string;
  counts: Partial<Record<ItemDiffState, number>>;
  items: ItemDiff[];
  notes?: string[];
}

export interface Comparison {
  source: { profile: string; company: string; api: string; values: 'live' | 'latest' };
  target: { profile: string; company: string; api: string };
  scope: { path: string | null; language: string | null; variant: string | null; items: string[] | null };
  summary: {
    pages: Record<PageState, number>;
    items: Partial<Record<ItemDiffState, number>>;
    blocked: number;
  };
  pages: PageDiff[];
}

export interface PageRef {
  urn: string;
  path: string;
  language: string;
  variant: string;
  status?: string;
}

export const pageKey = (page: { path: string; language: string; variant: string }) => `${page.path}\u0000${page.language}\u0000${page.variant}`;

export async function compareEnvironments(source: Environment, target: Environment, options: CompareOptions = {}): Promise<Comparison> {
  const { comparison } = await compareDetailed(source, target, options);
  if (!options.includeSame) {
    for (const page of comparison.pages) page.items = page.items.filter((item) => item.state !== 'same');
  }
  return comparison;
}

/** A page compared, with what was read from each side: sync writes from these. */
export interface DetailedPage {
  diff: PageDiff;
  from?: PageRef | undefined;
  to?: PageRef | undefined;
  fromState?: EntityState | undefined;
  toState?: EntityState | undefined;
}

export interface DetailedComparison {
  /** Every item, the same ones included. */
  comparison: Comparison;
  pages: DetailedPage[];
  /** The target page's URN for a source page's URN, where the target has a page with the same key. */
  targetUrnForSourceUrn: Map<string, string>;
}

export async function compareDetailed(source: Environment, target: Environment, options: CompareOptions = {}): Promise<DetailedComparison> {
  const values = options.sourceVersion ?? 'live';
  const [sourcePages, targetPages] = await Promise.all([listPages(source), listPages(target)]);
  const inScope = (page: PageRef) =>
    (!options.path || isUnder(page.path, normalisePath(options.path))) &&
    (!options.pageFilter || options.pageFilter(page.path)) &&
    (!options.language || page.language === options.language) &&
    (options.variant === undefined || page.variant === options.variant);

  const sourceByKey = new Map(sourcePages.filter(inScope).map((page) => [pageKey(page), page]));
  const targetByKey = new Map(targetPages.filter(inScope).map((page) => [pageKey(page), page]));
  // References point at URNs in their own company: map a source URN to the target page with the same key.
  const targetUrnForSourceUrn = new Map<string, string>();
  const allTargets = new Map(targetPages.map((page) => [pageKey(page), page]));
  for (const page of sourcePages) {
    const match = allTargets.get(pageKey(page));
    if (match) targetUrnForSourceUrn.set(page.urn, match.urn);
  }
  const sourcePathByUrn = new Map(sourcePages.map((page) => [page.urn, page]));

  const context: DiffContext = { source, target, values, options, targetUrnForSourceUrn, sourcePathByUrn };
  const pages: PageDiff[] = [];
  const detailed: DetailedPage[] = [];
  const keys = [...new Set([...sourceByKey.keys(), ...targetByKey.keys()])].sort();
  for (const key of keys) {
    const from = sourceByKey.get(key);
    const to = targetByKey.get(key);
    const [fromState, toState] = await Promise.all([
      from ? readEntityState(source.client, from.urn) : undefined,
      to && from ? readEntityState(target.client, to.urn) : undefined,
    ]);
    const diff = diffPage(context, (from ?? to)!, from, to, fromState, toState);
    pages.push(diff);
    detailed.push({ diff, from, to, fromState, toState });
  }

  const summary: Comparison['summary'] = { pages: { new: 0, changed: 0, same: 0, 'only in target': 0 }, items: {}, blocked: 0 };
  for (const page of pages) {
    summary.pages[page.state] += 1;
    for (const [state, count] of Object.entries(page.counts) as [ItemDiffState, number][]) {
      summary.items[state] = (summary.items[state] ?? 0) + count;
    }
    summary.blocked += page.items.filter((item) => item.blocked).length;
  }
  const comparison: Comparison = {
    source: { profile: source.label, company: source.companyUrn, api: source.apiUrl, values },
    target: { profile: target.label, company: target.companyUrn, api: target.apiUrl },
    scope: {
      path: options.path ? normalisePath(options.path) : null,
      language: options.language ?? null,
      variant: options.variant ?? null,
      items: options.items ?? null,
    },
    summary,
    pages,
  };
  return { comparison, pages: detailed, targetUrnForSourceUrn };
}

interface DiffContext {
  source: Environment;
  target: Environment;
  values: 'live' | 'latest';
  options: CompareOptions;
  targetUrnForSourceUrn: Map<string, string>;
  sourcePathByUrn: Map<string, PageRef>;
}

/** The company's content pages, from a search. Company, group and identity entities aren't pages and are left out. */
async function listPages(environment: Environment): Promise<PageRef[]> {
  const first = await runSearch(environment.client, { ownerUrn: environment.companyUrn, includeScopes: ['ENTITY'], order: 'NAME' });
  const all = await readAllPages(environment.client, first, 10_000);
  return all.items
    .filter((item): item is SearchResultSummary & { path: string } => item.type === 'ENTITY' && item.kind === 'content' && !!item.path)
    .map((item) => ({
      urn: item.urn,
      path: item.path,
      language: item.language ?? '',
      variant: item.variant ?? '',
      ...(item.status ? { status: item.status } : {}),
    }));
}

export function isUnder(path: string, prefix: string): boolean {
  return prefix === '/' || path === prefix || path.startsWith(`${prefix}/`);
}

function diffPage(
  context: DiffContext,
  page: PageRef,
  from: PageRef | undefined,
  to: PageRef | undefined,
  fromState: EntityState | undefined,
  toState: EntityState | undefined,
): PageDiff {
  const wanted = (item: ItemState) => !context.options.items || context.options.items.includes(item.name);
  const result: PageDiff = { path: page.path, language: page.language, variant: page.variant, state: 'same', counts: {}, items: [] };
  const sourceStatus = fromState?.entity.status ?? from?.status;
  const targetStatus = toState?.entity.status ?? to?.status;
  if (sourceStatus) result.sourceStatus = sourceStatus;
  if (targetStatus) result.targetStatus = targetStatus;

  if (!from) {
    result.state = 'only in target';
    result.notes = ['Only in the target: left alone.'];
    return result;
  }

  const sourceItems = [...(fromState?.items.values() ?? [])].filter(wanted);
  const targetItems = new Map([...(toState?.items.values() ?? [])].filter(wanted).map((item) => [item.key, item]));
  const targetByAddress = new Map([...targetItems.values()].map((item) => [`${item.name}:${item.sortOrder}`, item]));

  for (const item of sourceItems) {
    const value = context.values === 'latest' ? item.latest : item.live;
    const counterpart = targetItems.get(item.key);
    targetItems.delete(item.key);
    const diff: ItemDiff = { key: item.key, state: 'new', source: show(context, item.kind, value) };
    const notes = notesFor(context, item, value);

    if (!counterpart) {
      const otherKind = targetByAddress.get(`${item.name}:${item.sortOrder}`);
      if (otherKind && otherKind.kind !== item.kind) {
        diff.state = 'kind differs';
        notes.push(`The target has ${otherKind.key}: a different kind under the same name. Not copied; a person decides.`);
        diff.blocked = true;
        targetItems.delete(otherKind.key);
      } else if (to && isPublished(targetStatus)) {
        notes.push('The target page is published: a new item there is live at once.');
      }
    } else {
      const equalLatest = same(context, item.kind, value, counterpart.latest);
      const equalLive = same(context, item.kind, value, counterpart.live);
      diff.target = counterpart.hasDraft
        ? { live: show(context, item.kind, counterpart.live), latest: show(context, item.kind, counterpart.latest) }
        : { live: show(context, item.kind, counterpart.live) };
      if (equalLatest && equalLive) diff.state = 'same';
      else if (equalLatest) diff.state = 'same as a waiting draft';
      else if (counterpart.hasDraft) {
        diff.state = 'changed, draft waiting';
        notes.push("The target has a draft waiting on this item: sync saves a new draft on top of it.");
      } else diff.state = 'changed';
      if (!counterpart.verified) notes.push(`The target's history couldn't be read (${counterpart.unverifiedReason}), so a draft can't be ruled out.`);
    }
    if (context.values === 'live' && item.hasDraft) notes.push('The source has a newer draft that is not compared (live values only).');
    if (!item.verified) notes.push(`The source's history couldn't be read (${item.unverifiedReason}).`);
    if (diff.state === 'same') delete diff.target;
    if (notes.length) diff.notes = notes;
    if (notes.some((note) => note.startsWith('Blocked'))) diff.blocked = true;
    if (notes.some((note) => note.startsWith('Names the source'))) diff.check = true;
    result.items.push(diff);
  }

  for (const item of targetItems.values()) {
    result.items.push({
      key: item.key,
      state: 'only in target',
      target: { live: show(context, item.kind, item.live) },
      notes: ['Only in the target: left alone.'],
    });
  }

  result.items.sort((a, b) => a.key.localeCompare(b.key));
  for (const item of result.items) result.counts[item.state] = (result.counts[item.state] ?? 0) + 1;
  result.state = !to ? 'new' : result.items.every((item) => item.state === 'same' || item.state === 'only in target') ? 'same' : 'changed';
  if (!to) result.notes = ['New page: sync creates it in the target, unpublished.'];
  return result;
}

function isPublished(status: string | undefined): boolean {
  return !!status && status.startsWith('PUBLISHED');
}

/** What can't be copied as it is, and what a person needs to do. */
function notesFor(context: DiffContext, item: ItemState, value: ItemSummary): string[] {
  const notes: string[] = [];
  if (item.kind === 'reference') {
    const urn = (value['entityReference'] as { urn?: string } | undefined)?.urn;
    const mapped = urn ? context.targetUrnForSourceUrn.get(urn) : undefined;
    const page = urn ? context.sourcePathByUrn.get(urn) : undefined;
    if (!mapped) {
      notes.push(
        page
          ? `Blocked: refers to ${page.path} (${page.language}), which isn't in the target. Copy that page first.`
          : 'Blocked: refers to an entity that isn\'t a page in the source, so it can\'t be matched in the target.',
      );
    }
  }
  if (item.kind === 'image') {
    notes.push('Alt text compared only. Image files aren\'t copied: upload them in the target (upload-image).');
  }
  if (item.kind === 'json' || item.kind === 'link' || item.kind === 'template') {
    const text = JSON.stringify(value);
    const host = safeHost(context.source.apiUrl);
    if (text.includes(context.source.companyUrn) || (host && text.includes(host))) {
      notes.push("Names the source environment's company or API: check it before copying.");
    }
  }
  if (item.kind === 'dateTime' && item.name === 'published') {
    notes.push('A published date: copied only when asked.');
  }
  return notes;
}

function safeHost(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

/** The fields that make up an item's value, normalised for comparing across environments. */
function comparable(context: DiffContext, kind: ItemKind, item: ItemSummary, side: 'source' | 'target'): unknown {
  if (kind === 'image') return { altText: blankToUndefined(item['altText']) };
  if (kind === 'reference') {
    const urn = (item['entityReference'] as { urn?: string } | undefined)?.urn;
    return side === 'source' ? (urn ? (context.targetUrnForSourceUrn.get(urn) ?? `unmatched:${urn}`) : undefined) : urn;
  }
  if (!isValueKind(kind)) return null;
  const fields: Record<string, unknown> = {};
  for (const field of VALUE_FIELDS[kind]) {
    let value = blankToUndefined(item[field]);
    if (value === undefined) continue;
    if (kind === 'dateTime' && typeof value === 'string') value = Date.parse(`${value.replace(/Z$/, '')}Z`);
    if (kind === 'markdown' && typeof value === 'string') value = value.replace(/[ \t]+$/gm, '').trimEnd();
    if (kind === 'json') value = JSON.stringify(value);
    fields[field] = value;
  }
  return fields;
}

function same(context: DiffContext, kind: ItemKind, sourceItem: ItemSummary, targetItem: ItemSummary): boolean {
  return JSON.stringify(comparable(context, kind, sourceItem, 'source')) === JSON.stringify(comparable(context, kind, targetItem, 'target'));
}

function blankToUndefined(value: unknown): unknown {
  return value === null || value === '' ? undefined : value;
}

/** A value for the report: its fields, long text shortened. */
function show(context: DiffContext, kind: ItemKind, item: ItemSummary): unknown {
  const limit = context.options.maxValueLength ?? 300;
  const fields = kind === 'image' ? ['altText'] : kind === 'reference' ? ['entityReference'] : isValueKind(kind) ? VALUE_FIELDS[kind] : [];
  const shown: Record<string, unknown> = {};
  for (const field of fields) {
    let value = item[field];
    if (value === undefined || value === null) continue;
    if (field === 'entityReference') value = (value as { urn?: string }).urn;
    if (typeof value === 'string' && limit > 0 && value.length > limit) value = `${value.slice(0, limit)}… (${value.length} characters)`;
    shown[field] = value;
  }
  return fields.length === 1 ? shown[fields[0]!] : shown;
}
