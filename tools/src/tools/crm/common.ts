/**
 * What the crm tools share: the records they read (leads, deals, contacts, workflows, tasks, invoices), compact
 * summaries of each, finding a workflow and a stage by name, and spotting likely duplicate contacts.
 *
 * CRM records hold personal data. Summaries carry only what a person needs to check the record (names, and contact
 * details only where the tool is about the contact), never the raw record.
 *
 * Pipelines: a deal links to its workflow through its `workflowStage`. A deal and a task each select their own
 * workflow, and can share one. So a company's pipelines are the workflows its deals use, found by search (scope
 * WORKFLOW), and a deal's stages are its own workflow's: no tool assumes one sales pipeline.
 */

import {
  Endpoint,
  type Company,
  type Deal,
  type Entity,
  type Identity,
  type Lead,
  type PaymentInvoice,
  type Task,
  type Workflow,
  type WorkflowStage,
} from '@baack-software/baack-ts-client';
import { normalisePath, pathOf } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { moneySummary, recordsOf, searchRecords, toApiTimestamp } from '../support.ts';
import type { ToolContext } from '../types.ts';

export const LEAD_SOURCES = ['UNKNOWN', 'ADS', 'CALL', 'EMAIL', 'EVENT', 'REFERRAL', 'SOCIAL', 'WEBSITE'] as const;
export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED'] as const;
export const LEAD_OUTCOMES = ['IN_PROGRESS', 'CONVERTED', 'CLOSED'] as const;
export const DEAL_OUTCOMES = ['OPEN', 'WON', 'LOST'] as const;
export const OPEN_TASK_STATUSES = ['UNDEFINED', 'PENDING', 'IN_PROGRESS', 'BLOCKED'];

// --- reading -----------------------------------------------------------------------------------------------------

export const leads = (ctx: ToolContext) => recordsOf<Lead>(ctx, 'LEAD', Endpoint.LEAD);
export const deals = (ctx: ToolContext) => recordsOf<Deal>(ctx, 'DEAL', Endpoint.DEAL);
export const tasks = (ctx: ToolContext) => recordsOf<Task>(ctx, 'TASK', Endpoint.TASK);
export const invoices = (ctx: ToolContext) => recordsOf<PaymentInvoice>(ctx, 'PAYMENT_INVOICE', Endpoint.PAYMENT_INVOICE);

/** The company's workflows, each with its stages (read whole when the search gave none). */
export async function workflows(ctx: ToolContext): Promise<Workflow[]> {
  const found = await recordsOf<Workflow>(ctx, 'WORKFLOW', Endpoint.WORKFLOW);
  const full: Workflow[] = [];
  for (const workflow of found) {
    full.push(Array.isArray(workflow.stages) ? workflow : await ctx.client.read<Workflow>(Endpoint.WORKFLOW, workflow.urn));
  }
  return full;
}

/** People (identities), with their names, emails, telephones and companies, read whole when the search gave less. */
export async function identities(ctx: ToolContext): Promise<Identity[]> {
  const found = await searchRecords(ctx, ['IDENTITY']);
  const records: Identity[] = [];
  for (const item of found) {
    const content = item.item as Identity | null | undefined;
    const whole = content && (Array.isArray(content.persons) || Array.isArray(content.emails));
    records.push(whole ? content : await ctx.client.read<Identity>(Endpoint.IDENTITY, item.urn));
  }
  return records;
}

/** The company's CRM companies: every company the search finds except the token's own. */
export async function companies(ctx: ToolContext): Promise<Company[]> {
  const own = await ctx.company();
  return (await recordsOf<Company>(ctx, 'COMPANY', Endpoint.COMPANY)).filter((company) => company.urn !== own);
}

/** Reads a record, answering a clear NOT_FOUND naming what was asked for. */
export async function readRecord<T>(ctx: ToolContext, endpoint: string, urn: string, what: string): Promise<T> {
  try {
    return await ctx.client.read<T>(endpoint, urn);
  } catch (error) {
    if ((error as { status?: number }).status === 404) {
      throw new BaackMcpError('NOT_FOUND', `No ${what} ${urn} in this company (or the token can't read it). Find it with the list or find tools.`);
    }
    throw error;
  }
}

/** Reads something optional (tasks, invoices) and says why it couldn't instead of failing the whole answer. */
export async function optional<T>(read: () => Promise<T>, what: string): Promise<{ value: T | null; note?: string }> {
  try {
    return { value: await read() };
  } catch (error) {
    return { value: null, note: `Couldn't read ${what}: ${error instanceof Error ? error.message : String(error)}. The token may lack the permission.` };
  }
}

// --- workflows and stages ----------------------------------------------------------------------------------------

export function stagesInOrder(workflow: Workflow): WorkflowStage[] {
  return [...(workflow.stages ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Each stage URN with its workflow and the stage. */
export function stageIndex(all: Workflow[]): Map<string, { workflow: Workflow; stage: WorkflowStage }> {
  const index = new Map<string, { workflow: Workflow; stage: WorkflowStage }>();
  for (const workflow of all) for (const stage of workflow.stages ?? []) if (stage.urn) index.set(stage.urn, { workflow, stage });
  return index;
}

/** The workflow a deal links to, through its stage. */
export function workflowOfDeal(deal: Deal, index: Map<string, { workflow: Workflow; stage: WorkflowStage }>) {
  const urn = deal.workflowStage?.urn;
  return urn ? index.get(urn) : undefined;
}

/** A workflow by URN or name (case ignored). Refuses an unknown or ambiguous one, naming the workflows there are. */
export function findWorkflow(all: Workflow[], text: string): Workflow {
  const byUrn = all.find((workflow) => workflow.urn === text);
  if (byUrn) return byUrn;
  const named = all.filter((workflow) => workflow.name?.toLowerCase() === text.toLowerCase());
  if (named.length === 1) return named[0]!;
  const names = all.map((workflow) => `${workflow.name} (${workflow.urn})`).join('; ') || 'none';
  if (named.length > 1) throw new BaackMcpError('AMBIGUOUS_WORKFLOW', `${named.length} workflows are named ${text}: give one by URN. Workflows: ${names}.`);
  throw new BaackMcpError('UNKNOWN_WORKFLOW', `No workflow ${text}. Workflows: ${names}. list-pipelines shows the ones deals use.`);
}

/** A stage of this workflow, by URN or name (case ignored). Refuses a stage of another workflow. */
export function findStage(workflow: Workflow, text: string): WorkflowStage {
  const stages = stagesInOrder(workflow);
  const found = stages.find((stage) => stage.urn === text) ?? stages.find((stage) => stage.name?.toLowerCase() === text.toLowerCase());
  if (found) return found;
  throw new BaackMcpError(
    'STAGE_NOT_IN_WORKFLOW',
    `${text} isn't a stage of the workflow ${workflow.name}. Its stages, in order: ${stages.map((stage) => stage.name).join(', ') || 'none'}.`,
  );
}

/** The workflows deals use, from their stages, as names for an error message. */
export function workflowsInUse(allDeals: Deal[], all: Workflow[]): Workflow[] {
  const index = stageIndex(all);
  const used = new Map<string, Workflow>();
  for (const deal of allDeals) {
    const found = workflowOfDeal(deal, index);
    if (found) used.set(found.workflow.urn, found.workflow);
  }
  return [...used.values()];
}

// --- summaries ---------------------------------------------------------------------------------------------------

/** The name people know a record by: an identity's label or person's name, a company's name, a page's path. */
export function nameOf(record: unknown): string | null {
  if (!record || typeof record !== 'object') return null;
  const value = record as Identity & Company & { title?: string | null };
  // A person's name before their identity's label, which may be initials or a business name.
  const person = personNames(value as Identity)[0];
  if (person) return person;
  return value.label || (value.name ?? value.title ?? null);
}

/** A linked person or company: URN and name, nothing else. */
export function who(record: unknown): { urn: string; name: string | null } | null {
  if (!record || typeof record !== 'object' || !(record as { urn?: string }).urn) return null;
  return { urn: (record as { urn: string }).urn, name: nameOf(record) };
}

export function personNames(identity: Identity): string[] {
  return (identity.persons ?? [])
    .flatMap((person) => person.names ?? [])
    .map((name) => [name.givenName, name.familyName].filter(Boolean).join(' '))
    .filter(Boolean);
}

/** The page a lead or deal links to: URN and, when the record carries its name, its path. */
export function pageOf(entity: Entity | null | undefined): { urn: string; path: string | null; language?: string } | null {
  if (!entity?.urn) return null;
  return { urn: entity.urn, path: entity.name ? (pathOf(entity.name) ?? null) : null, ...(entity.language ? { language: entity.language } : {}) };
}

export function money(value: unknown): string | null {
  return moneySummary(value)?.formatted ?? null;
}

/** Totals per currency, never added across currencies. */
export function totals(values: unknown[]): { currency: string; value: number; formatted: string }[] {
  const sums = new Map<string, number>();
  for (const value of values) {
    const summary = moneySummary(value);
    if (summary) sums.set(summary.currency, (sums.get(summary.currency) ?? 0) + Math.round(summary.value * 100));
  }
  return [...sums.entries()].map(([currency, units]) => ({ currency, value: units / 100, formatted: `${(units / 100).toFixed(2)} ${currency}` }));
}

export function leadSummary(lead: Lead) {
  return {
    urn: lead.urn,
    title: lead.title ?? null,
    status: lead.status ?? null,
    outcome: lead.outcome ?? null,
    ...(lead.closedReason ? { closedReason: lead.closedReason } : {}),
    source: lead.source ?? null,
    assignee: who(lead.assignee),
    contact: who(lead.contactIdentity),
    company: who(lead.contactCompany),
    value: money(lead.targetValue),
    page: pageOf(lead.entity),
    created: lead.createdTimestamp ?? null,
    updated: lead.updatedTimestamp ?? null,
  };
}

export function dealSummary(deal: Deal, index: Map<string, { workflow: Workflow; stage: WorkflowStage }>) {
  const found = workflowOfDeal(deal, index);
  return {
    urn: deal.urn,
    title: deal.title ?? null,
    workflow: found ? { urn: found.workflow.urn, name: found.workflow.name } : null,
    stage: deal.workflowStage ? { urn: deal.workflowStage.urn, name: found?.stage.name ?? deal.workflowStage.name ?? null } : null,
    outcome: deal.outcome ?? null,
    ...(deal.lostReason ? { lostReason: deal.lostReason } : {}),
    assignee: who(deal.assignee),
    value: money(deal.targetValue),
    probability: deal.probability ?? null,
    targetClose: deal.targetCloseTimestamp ?? null,
    ...(deal.closeTimestamp ? { closed: deal.closeTimestamp } : {}),
    companies: (deal.contactCompanies ?? []).map(who).filter(Boolean),
    contacts: (deal.contactIdentities ?? []).map(who).filter(Boolean),
    lead: deal.leadSource?.urn ?? null,
    page: pageOf(deal.entity),
    created: deal.createdTimestamp ?? null,
    updated: deal.updatedTimestamp ?? null,
  };
}

export function taskSummary(task: Task) {
  return {
    urn: task.urn,
    title: task.title,
    status: task.status,
    priority: task.priority ?? null,
    due: task.dueTimestamp ?? null,
    assignee: who(task.assignee),
    updated: task.updatedTimestamp ?? task.createdTimestamp ?? null,
  };
}

export function invoiceSummary(invoice: PaymentInvoice) {
  return {
    urn: invoice.urn,
    status: invoice.status ?? null,
    total: money(invoice.total),
    paid: money(invoice.paid),
    issued: invoice.issuedTimestamp ?? null,
    due: invoice.dueTimestamp ?? null,
  };
}

/** Open tasks linked to any of these people or companies (`associatedIdentities`, `associatedCompanies`). */
export function openTasksLinked(all: Task[], people: string[], orgs: string[]): Task[] {
  const p = new Set(people);
  const c = new Set(orgs);
  return all.filter(
    (task) =>
      OPEN_TASK_STATUSES.includes(task.status) &&
      ((task.associatedIdentities ?? []).some((identity) => p.has(identity.urn)) || (task.associatedCompanies ?? []).some((company) => c.has(company.urn))),
  );
}

/** Invoices made out to or paid by any of these people or companies, or listed on these deals. */
export function invoicesLinked(all: PaymentInvoice[], people: string[], orgs: string[], dealInvoices: string[] = []): PaymentInvoice[] {
  const urns = new Set([...people, ...orgs]);
  const listed = new Set(dealInvoices);
  return all.filter((invoice) => {
    if (listed.has(invoice.urn)) return true;
    const sides = [invoice.remitter?.identity?.urn, invoice.remitter?.company?.urn, invoice.recipient?.identity?.urn, invoice.recipient?.company?.urn];
    return sides.some((urn) => urn && urns.has(urn));
  });
}

// --- dates -------------------------------------------------------------------------------------------------------

/** An API timestamp (UTC, often without a zone) as a Date. */
export function dateOf(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A date option as a Date, refusing one that isn't a date. */
export function dateOption(value: string | undefined, name: string): Date | undefined {
  return value === undefined ? undefined : dateOf(toApiTimestamp(value, name))!;
}

export function daysSince(value: string | null | undefined, now: Date): number | null {
  const date = dateOf(value);
  return date ? Math.floor((now.getTime() - date.getTime()) / 86_400_000) : null;
}

// --- pages -------------------------------------------------------------------------------------------------------

/** The entity URNs a --page option means: a URN as given, or every language and variant of a path. */
export async function pageUrns(ctx: ToolContext, page: string): Promise<Set<string>> {
  if (!page.startsWith('/')) return new Set([page]);
  const path = normalisePath(page);
  const found = (await searchRecords(ctx, ['ENTITY'])).filter((item) => {
    const name = (item.item as Entity | undefined)?.name ?? item.name;
    return name ? pathOf(name) === path : false;
  });
  if (!found.length) throw new BaackMcpError('PAGE_NOT_FOUND', `No page at ${path}. Find it with baack content list-pages.`);
  return new Set(found.map((item) => item.urn));
}

/** A single entity for a --page option on a write: a URN, or the one page at a path (refusing several languages). */
export async function onePage(ctx: ToolContext, page: string): Promise<{ urn: string }> {
  const urns = [...(await pageUrns(ctx, page))];
  if (urns.length > 1) throw new BaackMcpError('AMBIGUOUS_PAGE', `${page} has ${urns.length} language or variant versions: give the page's URN (${urns.join(', ')}).`);
  return { urn: urns[0]! };
}

/** Whether an assignee option (a URN, or part of a name) matches a record's assignee. */
export function assigneeMatches(assignee: Identity | null | undefined, wanted: string): boolean {
  if (!assignee) return wanted.toLowerCase() === 'none';
  return linkMatches(assignee, wanted);
}

/**
 * Whether a linked person or company (its links named by `nameLinks`) is the one asked for: its URN, or part of its
 * name, a person's label or any of their names.
 */
export function linkMatches(link: unknown, wanted: string): boolean {
  if (!link || typeof link !== 'object') return false;
  const value = link as Identity & Company;
  if (value.urn === wanted) return true;
  const text = wanted.toLowerCase();
  return [value.label, value.name, ...personNames(value as Identity)].some((name) => !!name && name.toLowerCase().includes(text));
}

/** The links on each kind of record that `nameLinks` names. */
export const DEAL_LINKS = { assignee: 'identity', 'contactIdentities[]': 'identity', 'contactCompanies[]': 'company' } as const;
export const LEAD_LINKS = { assignee: 'identity', contactIdentity: 'identity', contactCompany: 'company' } as const;
export const TASK_LINKS = { assignee: 'identity' } as const;

// --- duplicates --------------------------------------------------------------------------------------------------

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** A telephone number as digits, compared on its last nine so +44 7700 900123 and 07700 900123 match. */
export function normalisePhone(number: string): string | null {
  const digits = number.replace(/\D/g, '');
  if (digits.length < 6) return null;
  return digits.length > 9 ? digits.slice(-9) : digits;
}

const COMPANY_WORDS = new Set(['ltd', 'limited', 'plc', 'inc', 'llc', 'llp', 'gmbh', 'co', 'company', 'corp', 'the', 'and', 'group', 'sa', 'bv']);

export function normaliseName(name: string, company = false): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return (company ? words.filter((word) => !COMPANY_WORDS.has(word)) : words).join(' ');
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

/** Very similar names: the same once normalised, the same words in another order, or a typo or two apart. */
export function similarNames(a: string, b: string, company = false): boolean {
  const x = normaliseName(a, company);
  const y = normaliseName(b, company);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.split(' ').sort().join(' ') === y.split(' ').sort().join(' ')) return true;
  const shorter = Math.min(x.length, y.length);
  if (shorter < 5) return false;
  return distance(x, y) <= (shorter > 10 ? 2 : 1);
}

/** A person as duplicate checks compare them. */
export interface ContactKey {
  urn?: string;
  names: string[];
  emails: string[];
  phones: string[];
  companies: string[];
}

export function keyOf(identity: Identity): ContactKey {
  return {
    urn: identity.urn,
    names: [...personNames(identity), ...(identity.label ? [identity.label] : [])],
    emails: (identity.emails ?? []).map((email) => normaliseEmail(email.email ?? '')).filter(Boolean),
    phones: (identity.telephones ?? []).map((telephone) => normalisePhone(telephone.number ?? '')).filter((phone): phone is string => !!phone),
    companies: (identity.companies ?? []).map((company) => company.urn),
  };
}

/** Why two people look like the same person: the same email, the same telephone, or very similar names at one company. */
export function duplicateReasons(a: ContactKey, b: ContactKey): string[] {
  const reasons: string[] = [];
  const email = a.emails.find((value) => b.emails.includes(value));
  if (email) reasons.push('same email');
  if (a.phones.some((value) => b.phones.includes(value))) reasons.push('same telephone');
  const sharedCompany = a.companies.some((urn) => b.companies.includes(urn));
  if (sharedCompany && a.names.some((x) => b.names.some((y) => similarNames(x, y)))) reasons.push('very similar name at the same company');
  return reasons;
}

// --- many records in one plan --------------------------------------------------------------------------------------

/**
 * The records a save tool is asked to write: one from the options, or many from `--input` as an array under `key`
 * (`{"deals": [{"deal": "urn:...", "stage": "Proposal"}]}`), each with the options' names in kebab or camel case.
 */
export function specsOf(ctx: ToolContext, values: Record<string, unknown>, key: string, names: string[]): Record<string, string | undefined>[] {
  const many = ctx.input[key];
  const read = (source: Record<string, unknown>, name: string) => {
    const value = source[name] ?? source[name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())];
    return value === undefined || value === null ? undefined : String(value);
  };
  if (Array.isArray(many)) {
    if (names.some((name) => values[name] !== undefined)) {
      throw new BaackMcpError('BAD_ARGUMENT', `Give the ${key} in --input, or one record's options, not both.`);
    }
    return many.map((entry, index) => {
      if (!entry || typeof entry !== 'object') throw new BaackMcpError('BAD_ARGUMENT', `--input ${key}[${index}] isn't an object.`);
      return Object.fromEntries(names.map((name) => [name, read(entry as Record<string, unknown>, name)]));
    });
  }
  return [Object.fromEntries(names.map((name) => [name, typeof values[name] === 'string' ? (values[name] as string) : read(ctx.input, name)]))];
}

/** A person or company a write links to, read to check it exists and to show its name in the plan. */
export async function linked(ctx: ToolContext, kind: 'identity' | 'company', urn: string, what: string): Promise<{ urn: string; name: string | null }> {
  const record = await readRecord<Identity | Company>(ctx, kind === 'identity' ? Endpoint.IDENTITY : Endpoint.COMPANY, urn, what);
  return { urn: record.urn, name: nameOf(record) };
}

/** A whole number from 0 to 100, for a deal's probability. */
export function percent(text: string | undefined): number | undefined {
  if (text === undefined || text === '') return undefined;
  const value = Number(text.replace(/%$/, ''));
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new BaackMcpError('BAD_ARGUMENT', `--probability is a percentage from 0 to 100: ${text}`);
  return value;
}
