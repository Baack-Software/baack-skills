/**
 * Search: starts a search and follows it to a full result, one page at a time.
 */

import {
  Endpoint,
  type BaackClient,
  type ClientContext,
  type Company,
  type IncludeScope,
  type Search,
  type SearchItem,
  type SearchOrder,
} from '@baack-software/baack-ts-client';
import { parseEntityName, type EntityKind } from './entities.ts';
import { BaackMcpError } from './errors.ts';

export const INCLUDE_SCOPES = [
  'API_CLIENT',
  'COMPANY',
  'DEAL',
  'ENTITY',
  'ENTITY_LIST',
  'GROUP',
  'GROUP_MEMBERSHIP',
  'IDENTITY',
  'LEAD',
  'PAYMENT_INVOICE',
  'PERMISSION',
  'PROJECT',
  'ROLE',
  'TASK',
  'WEBHOOK_SUBSCRIPTION',
  'WEBHOOK_TRIGGER',
  'WORKFLOW',
] as const satisfies readonly IncludeScope[];

export interface SearchRequest {
  /** The company whose records to search, by URN: the token's company (`ownerOf`) unless another is named. */
  ownerUrn: string;
  includeScopes: IncludeScope[];
  order?: SearchOrder;
  /** Only results related to these entities (their tasks and the people related to them). */
  contextEntityUrns?: string[];
}

export interface SearchPage {
  /** The search's URN, to read further pages with `after`. */
  searchUrn: string;
  status: Search['status'];
  items: SearchResultSummary[];
  after?: string | null;
  isMorePages: boolean;
}

export interface SearchResultSummary {
  urn: string;
  type: SearchItem['type'];
  name?: string | null;
  /** For entities: their kind and path (from the name), language, variant and status. */
  kind?: EntityKind;
  path?: string;
  language?: string;
  variant?: string;
  status?: string;
  /** When the entity was last published, as the search gives it (UTC, no zone); null if never. */
  publishTimestamp?: string | null;
}

export interface FollowOptions {
  /** How long to wait for a full result before answering with a partial one. */
  timeoutMs?: number;
  /** The first wait between reads; it doubles up to a second. */
  pollMs?: number;
}

/** Starts a search and reads it until its result is full (or the timeout passes), answering its first page. */
export async function runSearch(client: BaackClient, request: SearchRequest, options: FollowOptions = {}): Promise<SearchPage> {
  if (request.includeScopes.length === 0) {
    throw new BaackMcpError('INVALID_ARGUMENT', 'Name at least one scope to search.');
  }
  const started = await client.search({
    owner: { urn: request.ownerUrn } as Company,
    includeScopes: request.includeScopes,
    ...(request.order ? { order: request.order } : {}),
    ...(request.contextEntityUrns?.length
      ? { context: { entities: request.contextEntityUrns.map((urn) => ({ urn })) } }
      : {}),
  });
  if (!started.urn) throw new BaackMcpError('SEARCH_FAILED', 'The search started without a URN to follow.');
  return toPage(await follow(client, started, options));
}

/** The token's company, which searches are owned by unless another is named. */
export async function ownerOf(client: BaackClient): Promise<string> {
  const context = await client.read<ClientContext>(Endpoint.CLIENT_CONTEXT, '');
  const urn = context.company?.urn;
  if (!urn) {
    throw new BaackMcpError('NO_COMPANY', 'The token has no company to search: check BAACK_API_TOKEN.');
  }
  return urn;
}

/** Reads every page of a search, up to `limit` results, answering them as one page. */
export async function readAllPages(client: BaackClient, first: SearchPage, limit = 2_000): Promise<SearchPage> {
  const items = [...first.items];
  const seen = new Set(items.map((item) => item.urn));
  let page = first;
  while (page.isMorePages && page.after && items.length < limit) {
    page = await readSearchPage(client, first.searchUrn, page.after);
    const fresh = page.items.filter((item) => !seen.has(item.urn));
    if (fresh.length === 0) break;
    for (const item of fresh) seen.add(item.urn);
    items.push(...fresh);
  }
  const truncated = items.length > limit;
  return {
    ...page,
    items: items.slice(0, limit),
    isMorePages: truncated || (page.isMorePages && Boolean(page.after)),
  };
}

/** Reads a further page of an earlier search. */
export async function readSearchPage(client: BaackClient, searchUrn: string, after?: string): Promise<SearchPage> {
  return toPage(await client.searchResult(searchUrn, after));
}

async function follow(client: BaackClient, search: Search, options: FollowOptions): Promise<Search> {
  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  let wait = options.pollMs ?? 100;
  let current = search;
  while (current.status !== 'FULL_RESULT' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, 1_000);
    current = await client.searchResult(search.urn!);
  }
  return current;
}

function toPage(search: Search): SearchPage {
  return {
    searchUrn: search.urn!,
    status: search.status,
    items: (search.items ?? []).map(summariseResult),
    after: search.pagination?.after ?? null,
    // The API leaves isMorePages false on a full page that has a next one; a page with an `after` has one.
    isMorePages: search.pagination?.isMorePages === true || Boolean(search.pagination?.after),
  };
}

function summariseResult(result: SearchItem): SearchResultSummary {
  const summary: SearchResultSummary = { urn: result.urn, type: result.type, name: result.name ?? null };
  if (result.type !== 'ENTITY') return summary;
  const entity = (result.item && typeof result.item === 'object' ? result.item : {}) as {
    language?: string;
    variant?: string;
    status?: string;
    name?: string;
    publishTimestamp?: string | null;
  };
  if (!summary.name && entity.name) summary.name = entity.name;
  if (summary.name) {
    const parsed = parseEntityName(summary.name);
    summary.kind = parsed.kind;
    if (parsed.path) summary.path = parsed.path;
  }
  if (entity.language) summary.language = entity.language;
  if (result.item) summary.variant = entity.variant ?? '';
  if (entity.status) summary.status = entity.status;
  if (entity.publishTimestamp !== undefined) summary.publishTimestamp = entity.publishTimestamp;
  return summary;
}
