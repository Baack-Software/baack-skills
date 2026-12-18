/**
 * Helpers every area's tools share: reading options and --input, searching a company's records of a kind, small
 * summaries of the records tools answer with, and making a plan and checking it at apply time.
 */

import { Endpoint, type BaackClient, type Company, type IncludeScope, type SearchItem } from '@baack-software/baack-ts-client';
import { recorded, type AuditEntry } from '../core/audit.ts';
import { BaackMcpError } from '../core/errors.ts';
import { checkApply, planIdOf, type PlanBase } from '../core/plan.ts';
import type { ToolContext, Values } from './types.ts';

// --- options ---------------------------------------------------------------------------------------------------------

/** A string option, from the command line or else --input. */
export function str(ctx: ToolContext, values: Values, name: string): string | undefined {
  const value = values[name];
  if (typeof value === 'string') return value;
  const fromInput = ctx.input[camel(name)] ?? ctx.input[name];
  return typeof fromInput === 'string' ? fromInput : fromInput === undefined || fromInput === null ? undefined : String(fromInput);
}

/** A required string option. */
export function need(ctx: ToolContext, values: Values, name: string): string {
  const value = str(ctx, values, name);
  if (value === undefined || value === '') throw new BaackMcpError('MISSING_ARGUMENT', `Give --${name}.`);
  return value;
}

/** A list option (repeatable on the command line, or an array in --input). */
export function list(ctx: ToolContext, values: Values, name: string): string[] {
  const value = values[name];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return [value];
  const fromInput = ctx.input[camel(name)] ?? ctx.input[name];
  if (Array.isArray(fromInput)) return fromInput.map(String);
  return typeof fromInput === 'string' ? [fromInput] : [];
}

export function flag(ctx: ToolContext, values: Values, name: string): boolean {
  return values[name] === true || ctx.input[camel(name)] === true || ctx.input[name] === true;
}

/** A whole number option. */
export function int(ctx: ToolContext, values: Values, name: string): number | undefined {
  const value = str(ctx, values, name);
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number)) throw new BaackMcpError('BAD_ARGUMENT', `--${name} is a whole number: ${value}`);
  return number;
}

/** An option that must be one of a set of values (case ignored, answered in upper case when the set is). */
export function oneOf<T extends string>(ctx: ToolContext, values: Values, name: string, allowed: readonly T[]): T | undefined {
  const value = str(ctx, values, name);
  if (value === undefined) return undefined;
  const found = allowed.find((option) => option.toLowerCase() === value.toLowerCase());
  if (!found) throw new BaackMcpError('BAD_ARGUMENT', `--${name} is one of ${allowed.join(', ')}: ${value}`);
  return found;
}

/** A date or date-time, answered as the API's UTC timestamp without a zone: `2026-12-31T17:00:00`. */
export function timestamp(ctx: ToolContext, values: Values, name: string): string | undefined {
  const value = str(ctx, values, name);
  if (value === undefined || value === '') return undefined;
  return toApiTimestamp(value, name);
}

export function toApiTimestamp(value: string, name = 'date'): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const parsed = new Date(dateOnly ? `${value}T17:00:00Z` : /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(parsed.getTime())) throw new BaackMcpError('BAD_ARGUMENT', `--${name} is a date (2026-12-31) or a date and time: ${value}`);
  return parsed.toISOString().slice(0, 19);
}

function camel(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

// --- records ---------------------------------------------------------------------------------------------------------

/** A reference to a record by URN, as the API takes one in a body. */
export function ref<T = { urn: string }>(urn: string): T {
  return { urn } as T;
}

/**
 * Every record of the given kinds the company has, with each record's content as the search answered it. Follows the
 * search until it's full and reads every page, up to `limit`.
 */
export async function searchRecords(
  ctx: ToolContext,
  scopes: IncludeScope[],
  options: { contextEntityUrns?: string[]; limit?: number } = {},
): Promise<SearchItem[]> {
  const owner = await ctx.company();
  let search = await ctx.client.search({
    owner: { urn: owner } as Company,
    includeScopes: scopes,
    ...(options.contextEntityUrns?.length ? { context: { entities: options.contextEntityUrns.map((urn) => ({ urn })) } } : {}),
  });
  if (!search.urn) throw new BaackMcpError('SEARCH_FAILED', 'The search started without a URN to follow.');
  const deadline = Date.now() + 15_000;
  let wait = 100;
  while (search.status !== 'FULL_RESULT' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, 1_000);
    search = await ctx.client.searchResult(search.urn!);
  }
  const limit = options.limit ?? 5_000;
  const items: SearchItem[] = [...(search.items ?? [])];
  const seen = new Set(items.map((item) => item.urn));
  let page = search;
  // The API can leave isMorePages false on a full page that has a next one; a page with an `after` has one.
  while (page.pagination?.after && items.length < limit) {
    page = await ctx.client.searchResult(search.urn!, page.pagination.after);
    const fresh = (page.items ?? []).filter((item) => !seen.has(item.urn));
    if (!fresh.length) break;
    for (const item of fresh) seen.add(item.urn);
    items.push(...fresh);
  }
  return items.filter((item) => scopes.includes(item.type as IncludeScope)).slice(0, limit);
}

/** The records of one kind, as full records: the search's content, or read one by one when it has none. */
export async function recordsOf<T extends { urn: string }>(
  ctx: ToolContext,
  scope: IncludeScope,
  endpoint: string,
  options: { contextEntityUrns?: string[]; limit?: number; full?: boolean } = {},
): Promise<T[]> {
  const found = await searchRecords(ctx, [scope], options);
  const records: T[] = [];
  for (const item of found) {
    const content = item.item as T | null | undefined;
    if (content && !options.full && Object.keys(content).length > 2) records.push(content);
    else records.push(await ctx.client.read<T>(endpoint, item.urn));
  }
  return records;
}

export async function read<T>(client: BaackClient, endpoint: string, urn: string): Promise<T> {
  return client.read<T>(endpoint, urn);
}

// --- plans -----------------------------------------------------------------------------------------------------------

/** Makes a plan's id from what it would do and the state it was made from, so apply refuses if either changed. */
export function plan<T extends object>(
  ctx: ToolContext,
  tool: string,
  args: unknown,
  changes: T,
  state: unknown,
  checks: { blocked?: string[]; warnings?: string[] } = {},
): PlanBase & T & { mode: 'plan' } {
  const blocked = checks.blocked ?? [];
  const warnings = checks.warnings ?? [];
  return {
    planId: planIdOf({ tool, args, apiUrl: ctx.apiUrl, changes: { changes, blocked }, state }),
    tool,
    mode: 'plan',
    ...changes,
    blocked,
    warnings,
  };
}

/** At apply time: the plan made again must have the planId the caller gives, and nothing may block it. */
export function checked<P extends PlanBase>(made: P, planId: string): P {
  return checkApply(made, planId);
}

/** Makes one write and logs it. */
export async function write<T>(
  ctx: ToolContext,
  entry: { tool: string; planId: string; action: AuditEntry['action']; endpoint: string; urn?: string; before?: unknown },
  run: () => Promise<T>,
): Promise<T> {
  return recorded(ctx.audit, entry, run);
}

// --- summaries -------------------------------------------------------------------------------------------------------

/** A person or contact as tools answer one: URN, label, and their names, emails and telephones. */
export function identitySummary(identity: unknown): Record<string, unknown> | null {
  if (!identity || typeof identity !== 'object') return null;
  const value = identity as {
    urn?: string;
    label?: string | null;
    persons?: { names?: { givenName?: string; familyName?: string | null }[] }[];
    emails?: { email?: string }[];
    telephones?: { number?: string }[];
    companies?: { urn?: string; name?: string }[];
  };
  const names = (value.persons ?? []).flatMap((person) => person.names ?? []).map((name) => [name.givenName, name.familyName].filter(Boolean).join(' '));
  return {
    urn: value.urn,
    label: value.label ?? names[0] ?? null,
    ...(names.length ? { names } : {}),
    ...(value.emails?.length ? { emails: value.emails.map((email) => email.email) } : {}),
    ...(value.telephones?.length ? { telephones: value.telephones.map((telephone) => telephone.number) } : {}),
    ...(value.companies?.length ? { companies: value.companies.map((company) => ({ urn: company.urn, name: company.name ?? null })) } : {}),
  };
}

/** A company, page or other linked record: URN and name only. */
export function linkSummary(record: unknown): { urn: string; name?: string | null } | null {
  if (!record || typeof record !== 'object') return null;
  const value = record as { urn?: string; name?: string | null; title?: string | null; label?: string | null };
  if (!value.urn) return null;
  return { urn: value.urn, name: value.name ?? value.title ?? value.label ?? null };
}

/** Which kind of record a link points to, for reading its name. */
export type LinkKind = 'identity' | 'company';

const linkReads = new WeakMap<ToolContext, Map<string, Promise<Record<string, unknown> | null>>>();

/**
 * Gives links their names. The API's links carry a URN only (an invoice's recipient, a deal's assignee and contacts),
 * so each linked person or company is read, once a run, and its name copied onto the link: a person's `label` and
 * `persons`, a company's `name`. `paths` name the links on each record: `assignee`, `contactCompanies[]`,
 * `recipient.company`. A record that can't be read leaves its link as it was.
 */
export async function nameLinks(ctx: ToolContext, records: readonly unknown[], paths: Record<string, LinkKind>): Promise<void> {
  let reads = linkReads.get(ctx);
  if (!reads) linkReads.set(ctx, (reads = new Map()));
  const pending: Promise<void>[] = [];
  for (const record of records) {
    for (const [path, kind] of Object.entries(paths)) {
      for (const link of linksAt(record, path.split('.'))) {
        if (!link.urn || (kind === 'company' ? link['name'] : link['label'] || Array.isArray(link['persons']))) continue;
        let read = reads.get(link.urn);
        if (!read) {
          read = ctx.client.read<Record<string, unknown>>(kind === 'company' ? Endpoint.COMPANY : Endpoint.IDENTITY, link.urn).catch(() => null);
          reads.set(link.urn, read);
        }
        pending.push(
          read.then((found) => {
            if (!found) return;
            if (kind === 'company') link['name'] = found['name'] ?? null;
            else Object.assign(link, { label: found['label'] ?? null, persons: found['persons'] ?? [] });
          }),
        );
      }
    }
  }
  await Promise.all(pending);
}

function linksAt(value: unknown, path: string[]): (Record<string, unknown> & { urn?: string })[] {
  if (!value || typeof value !== 'object') return [];
  if (path.length === 0) return [value as Record<string, unknown>];
  const [head, ...rest] = path;
  const many = head!.endsWith('[]');
  const next = (value as Record<string, unknown>)[many ? head!.slice(0, -2) : head!];
  return many ? (Array.isArray(next) ? next.flatMap((item) => linksAt(item, rest)) : []) : linksAt(next, rest);
}

/** Money as people read it: `£1,200.00 GBP` from the smallest unit. */
export function moneySummary(money: unknown): { currency: string; value: number; formatted: string } | null {
  if (!money || typeof money !== 'object') return null;
  const value = money as { currencyCode?: string; unitValue?: number; formattedValue?: string | null };
  if (!value.currencyCode || typeof value.unitValue !== 'number') return null;
  return { currency: value.currencyCode, value: value.unitValue / 100, formatted: value.formattedValue ?? `${(value.unitValue / 100).toFixed(2)} ${value.currencyCode}` };
}

/** `1200.50 GBP` or `GBP 1200.50` to the API's Money. */
export function parseMoney(text: string): { currencyCode: string; unitValue: number } {
  const match = /^\s*(?:([A-Za-z]{3})\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([A-Za-z]{3})?\s*$/.exec(text);
  const currency = (match?.[1] ?? match?.[3])?.toUpperCase();
  if (!match || !currency) throw new BaackMcpError('BAD_ARGUMENT', `An amount is a number and a currency code, such as 1200 GBP: ${text}`);
  return { currencyCode: currency, unitValue: Math.round(Number(match[2]!.replace(/,/g, '')) * 100) };
}

export { Endpoint };
