/**
 * compare-environments: what differs between two Baack environments (two companies, each with its own API client),
 * such as staging and production. Read only.
 *
 * Nothing shares a URN between companies, so content is matched by what it's called: a page by its short path,
 * language and variant; an item by its page, then its kind, name and sortOrder. Values come from item histories
 * (`readEntityState`), which hold markdown source; the entity view's rendered HTML is never compared.
 *
 * Reading every item's history takes a long time across hundreds of pages, so by default a first pass picks the pages
 * worth reading from the page list alone: published in the source later than in the target, only in the source, or
 * with drafts waiting in the source. The rest are reported as unchanged without reading their items. `selection:
 * 'full'` reads every page, for a change the first pass can't see (one published in the target since).
 */

import { Endpoint, type BaackClient, type Entity } from '@baack-software/baack-ts-client';
import { mapWithConcurrency } from './core/api.ts';
import { normalisePath } from './core/entities.ts';
import { describeError } from './core/errors.ts';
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

/**
 * Which of the source's values to compare. `match`, the default, follows each page's own state: what's live on a
 * published page, and the newest values of an unpublished one. `live` and `latest` take one or the other everywhere.
 */
export type SourceValues = 'match' | 'live' | 'latest';

export interface CompareOptions {
  /** Only pages at or under this path, such as `/sectors`. */
  path?: string;
  language?: string;
  variant?: string;
  /** Only items with these names. */
  items?: string[];
  /** Default `match`. */
  sourceVersion?: SourceValues;
  /** Include items that are the same. */
  includeSame?: boolean;
  /** Only pages this says yes to, by path (sync's selection). */
  pageFilter?: (path: string) => boolean;
  /** Longest value shown before it's shortened; 0 for no limit. Default 300. */
  maxValueLength?: number;
  /**
   * Which pages to read items and histories of. `publish time`: only those the first pass picks (`compareEnvironments`'
   * default). `full`: every page in scope (`compareDetailed`'s default, which sync uses).
   */
  selection?: Selection;
  /**
   * Report a page whose items can't be read and go on with the rest, rather than stop (`compareEnvironments`'
   * default). Sync stops: its plan needs every page it writes to.
   */
  reportUnreadable?: boolean;
}

export type Selection = 'publish time' | 'full';

/**
 * Why the first pass picked a page to read, from the page lists alone, or why it didn't.
 * - `only in source`: the target has no page with its path, language and variant.
 * - `newer in source`: published in the source later than in the target, or published only in the source.
 * - `drafts waiting`: published in both, not later in the source, with drafts waiting in the source.
 * - `unpublished in source`: in both, unpublished in the source, so there's no publish time to go by.
 * - `no publish time`: a published page whose publish time couldn't be read, on either side.
 * - `unchanged`: published in the target at or after the source, no drafts waiting in the source: not read.
 * - `only in target`: left alone, so not read.
 */
export type FirstPass =
  | 'only in source'
  | 'newer in source'
  | 'drafts waiting'
  | 'unpublished in source'
  | 'no publish time'
  | 'unchanged'
  | 'only in target';

const FIRST_PASS: readonly FirstPass[] = [
  'only in source',
  'newer in source',
  'drafts waiting',
  'unpublished in source',
  'no publish time',
  'unchanged',
  'only in target',
];

/** `unchanged`: left by the first pass, not read. `unreadable`: its items couldn't be read; the rest went on. */
export type PageState = 'new' | 'changed' | 'same' | 'only in target' | 'unchanged' | 'unreadable';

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
  /** In both, and the target's live value is already the source's, whatever draft is waiting on it. */
  liveSame?: boolean;
  /** In both, and the newest versions are equal, drafts included. */
  latestSame?: boolean;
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
  /** When each side last published the page (UTC), where it has. */
  sourcePublished?: string;
  targetPublished?: string;
  /** What the first pass made of the page from the page lists. */
  firstPass: FirstPass;
  counts: Partial<Record<ItemDiffState, number>>;
  items: ItemDiff[];
  notes?: string[];
  /** Why its items couldn't be read, when `state` is `unreadable`. */
  error?: { code: string; message: string };
}

export interface Comparison {
  source: { profile: string; company: string; api: string; values: SourceValues };
  target: { profile: string; company: string; api: string };
  scope: { path: string | null; language: string | null; variant: string | null; items: string[] | null };
  /** `publish time`: only the pages the first pass picked were read. `full`: every page in scope was. */
  selection: Selection;
  summary: {
    pages: Record<PageState, number>;
    /** Pages by what the first pass made of them, whichever selection read them. */
    firstPass: Record<FirstPass, number>;
    /** Pages whose items and histories were read. */
    read: number;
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
  /** Null when never published; missing when it couldn't be read. */
  publishTimestamp?: string | null;
}

export const pageKey = (page: { path: string; language: string; variant: string }) => `${page.path}\u0000${page.language}\u0000${page.variant}`;

/**
 * What differs between two environments. By default only the pages the publish-time first pass picks are read, a
 * page that can't be read is reported and the rest go on, and pages left unchanged are only counted.
 */
export async function compareEnvironments(source: Environment, target: Environment, options: CompareOptions = {}): Promise<Comparison> {
  const { comparison } = await compareDetailed(source, target, {
    ...options,
    selection: options.selection ?? 'publish time',
    reportUnreadable: options.reportUnreadable ?? true,
  });
  if (!options.includeSame) {
    comparison.pages = comparison.pages.filter((page) => page.state !== 'unchanged');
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
  const values = options.sourceVersion ?? 'match';
  const selection = options.selection ?? 'full';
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
  let read = 0;
  for (const key of keys) {
    const from = sourceByKey.get(key);
    const to = targetByKey.get(key);
    const reason = firstPass(from, to);
    if (selection === 'publish time' && reason === 'unchanged') {
      const diff = withFirstPass(unchangedPage(from!, to!), reason, from, to);
      pages.push(diff);
      detailed.push({ diff, from, to });
      continue;
    }
    let fromState: EntityState | undefined;
    let toState: EntityState | undefined;
    try {
      [fromState, toState] = await Promise.all([
        from ? readEntityState(source.client, from.urn) : undefined,
        to && from ? readEntityState(target.client, to.urn) : undefined,
      ]);
    } catch (error) {
      if (!options.reportUnreadable) throw error;
      const diff = withFirstPass(unreadablePage((from ?? to)!, from, to, error), reason, from, to);
      pages.push(diff);
      detailed.push({ diff, from, to });
      continue;
    }
    if (from) read += 1;
    const diff = withFirstPass(diffPage(context, (from ?? to)!, from, to, fromState, toState), reason, from, to);
    pages.push(diff);
    detailed.push({ diff, from, to, fromState, toState });
  }

  const summary: Comparison['summary'] = {
    pages: { new: 0, changed: 0, same: 0, 'only in target': 0, unchanged: 0, unreadable: 0 },
    firstPass: Object.fromEntries(FIRST_PASS.map((reason) => [reason, 0])) as Record<FirstPass, number>,
    read,
    items: {},
    blocked: 0,
  };
  for (const page of pages) {
    summary.pages[page.state] += 1;
    summary.firstPass[page.firstPass] += 1;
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
    selection,
    summary,
    pages,
  };
  return { comparison, pages: detailed, targetUrnForSourceUrn };
}

interface DiffContext {
  source: Environment;
  target: Environment;
  values: SourceValues;
  options: CompareOptions;
  targetUrnForSourceUrn: Map<string, string>;
  sourcePathByUrn: Map<string, PageRef>;
}

/** Entity reads in flight at once, for pages the search gives without a language, status or publish time. */
const CONCURRENT_ENTITY_READS = 4;

/**
 * The company's content pages, every one, from a search: each page's path, language, variant, status and publish
 * time. Company, group and identity entities aren't pages and are left out. Where the search leaves out a page's
 * language, status or publish time, the raw entity is read (not the view, which may answer with another entity); one
 * that can't be read keeps what the search gave, and the first pass picks it to read.
 */
async function listPages(environment: Environment): Promise<PageRef[]> {
  const first = await runSearch(environment.client, { ownerUrn: environment.companyUrn, includeScopes: ['ENTITY'], order: 'NAME' });
  const all = await readAllPages(environment.client, first, Number.POSITIVE_INFINITY);
  const found = all.items.filter(
    (item): item is SearchResultSummary & { path: string } => item.type === 'ENTITY' && item.kind === 'content' && !!item.path,
  );
  return mapWithConcurrency(found, CONCURRENT_ENTITY_READS, async (item) => {
    let { language, variant, status, publishTimestamp } = item;
    if (!language || !status || (isPublished(status) && publishTimestamp === undefined)) {
      try {
        const entity = await environment.client.read<Entity>(Endpoint.ENTITY, item.urn);
        language ||= entity.language ?? undefined;
        variant ??= entity.variant ?? undefined;
        status ||= entity.status ?? undefined;
        if (publishTimestamp === undefined && entity.publishTimestamp !== undefined) publishTimestamp = entity.publishTimestamp;
      } catch {
        // Left as the search gave it: without a status or publish time, the first pass picks the page to read.
      }
    }
    return {
      urn: item.urn,
      path: item.path,
      language: language ?? '',
      variant: variant ?? '',
      ...(status ? { status } : {}),
      ...(publishTimestamp !== undefined ? { publishTimestamp } : {}),
    };
  });
}

/** What the first pass makes of a page from the page lists alone: whether its items are worth reading. */
export function firstPass(from: PageRef | undefined, to: PageRef | undefined): FirstPass {
  if (!from) return 'only in target';
  if (!to) return 'only in source';
  if (!from.status) return 'no publish time';
  if (!isPublished(from.status)) return 'unpublished in source';
  const published = instant(from.publishTimestamp);
  if (published === undefined) return 'no publish time';
  if (!isPublished(to.status)) return 'newer in source';
  const targetPublished = instant(to.publishTimestamp);
  if (targetPublished === undefined) return 'no publish time';
  if (published > targetPublished) return 'newer in source';
  if (from.status === 'PUBLISHED_WITH_DRAFTS') return 'drafts waiting';
  return 'unchanged';
}

/** A timestamp the API gives in UTC without a zone, as an instant. */
function instant(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function withFirstPass(diff: Omit<PageDiff, 'firstPass'>, reason: FirstPass, from: PageRef | undefined, to: PageRef | undefined): PageDiff {
  const page: PageDiff = { ...diff, firstPass: reason };
  if (from?.publishTimestamp) page.sourcePublished = from.publishTimestamp;
  if (to?.publishTimestamp) page.targetPublished = to.publishTimestamp;
  return page;
}

function statuses(from: PageRef | undefined, to: PageRef | undefined): Pick<PageDiff, 'sourceStatus' | 'targetStatus'> {
  return { ...(from?.status ? { sourceStatus: from.status } : {}), ...(to?.status ? { targetStatus: to.status } : {}) };
}

/** A page the first pass left: published in the target at or after the source, with no drafts waiting in the source. */
function unchangedPage(from: PageRef, to: PageRef): Omit<PageDiff, 'firstPass'> {
  return {
    path: from.path,
    language: from.language,
    variant: from.variant,
    state: 'unchanged',
    ...statuses(from, to),
    counts: {},
    items: [],
    notes: ['Not read: published in the target at or after the source, with no drafts waiting in the source. --full reads it.'],
  };
}

/** A page whose items couldn't be read, such as the entity view answering with another entity. */
function unreadablePage(page: PageRef, from: PageRef | undefined, to: PageRef | undefined, error: unknown): Omit<PageDiff, 'firstPass'> {
  const { code, message } = describeError(error);
  return {
    path: page.path,
    language: page.language,
    variant: page.variant,
    state: 'unreadable',
    ...statuses(from, to),
    counts: {},
    items: [],
    notes: [`Not compared: its items couldn't be read (${code}). The other pages were compared; check this one by hand.`],
    error: { code, message },
  };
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
): Omit<PageDiff, 'firstPass'> {
  const wanted = (item: ItemState) => !context.options.items || context.options.items.includes(item.name);
  const result: Omit<PageDiff, 'firstPass'> = { path: page.path, language: page.language, variant: page.variant, state: 'same', counts: {}, items: [] };
  const sourceStatus = fromState?.entity.status ?? from?.status;
  const targetStatus = toState?.entity.status ?? to?.status;
  if (sourceStatus) result.sourceStatus = sourceStatus;
  if (targetStatus) result.targetStatus = targetStatus;

  const values = valuesFor(context.values, sourceStatus);

  if (!from) {
    result.state = 'only in target';
    result.notes = ['Only in the target: left alone.'];
    return result;
  }

  const sourceItems = [...(fromState?.items.values() ?? [])].filter(wanted);
  const targetItems = new Map([...(toState?.items.values() ?? [])].filter(wanted).map((item) => [item.key, item]));
  const targetByAddress = new Map([...targetItems.values()].map((item) => [`${item.name}:${item.sortOrder}`, item]));

  for (const item of sourceItems) {
    const value = values === 'latest' ? item.latest : item.live;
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
      if (equalLive) diff.liveSame = true;
      if (same(context, item.kind, item.latest, counterpart.latest)) diff.latestSame = true;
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
    if (values === 'live' && item.hasDraft) {
      notes.push(
        context.values === 'match'
          ? 'The source has a newer draft: sync saves it as a second draft in the target, on top of the published value.'
          : 'The source has a newer draft that is not compared (live values only).',
      );
    }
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
  const live = isPublished(sourceStatus);
  if (!to) {
    result.notes = [
      live
        ? 'New page: sync creates it in the target, unpublished. It is published in the source.'
        : 'New page: sync creates it in the target, unpublished, as it is in the source.',
    ];
  } else if (live && !isPublished(targetStatus)) {
    result.state = 'changed';
    result.notes = ['Published in the source, not in the target.'];
  } else if (!live && isPublished(targetStatus)) {
    result.notes = ['Unpublished in the source, published in the target: sync never unpublishes it.'];
  }
  return result;
}

/** The values to take from a page with this status: a published page's live ones, an unpublished page's newest. */
export function valuesFor(values: SourceValues, status: string | undefined): 'live' | 'latest' {
  if (values !== 'match') return values;
  return isPublished(status) ? 'live' : 'latest';
}

/** Two environments that hold the same content: one company on one API. A copy of a company on another API isn't. */
export function isSameEnvironment(a: Pick<Environment, 'companyUrn' | 'apiUrl'>, b: Pick<Environment, 'companyUrn' | 'apiUrl'>): boolean {
  return a.companyUrn === b.companyUrn && (safeHost(a.apiUrl) ?? a.apiUrl) === (safeHost(b.apiUrl) ?? b.apiUrl);
}

export function isPublished(status: string | undefined): boolean {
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
  if (namesSource(context.source, context.target, item.kind, value)) {
    notes.push("Names the source environment's company or API: check it before copying.");
  }
  if (item.kind === 'dateTime' && item.name === 'published') {
    notes.push('A published date: copied only when asked.');
  }
  return notes;
}

/** Whether a value names the source's company or API, so a person checks it before it's copied. */
export function namesSource(source: Environment, target: Environment, kind: ItemKind, value: ItemSummary): boolean {
  if (kind !== 'json' && kind !== 'link' && kind !== 'template') return false;
  const text = JSON.stringify(value);
  const host = safeHost(source.apiUrl);
  // A company copied to another API keeps its URN, so there the URN says nothing about the environment.
  const namesCompany = source.companyUrn !== target.companyUrn && text.includes(source.companyUrn);
  return namesCompany || (!!host && text.includes(host));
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
