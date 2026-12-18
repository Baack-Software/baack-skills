/**
 * save-lead: creates or updates leads, one from the options or many from --input ({"leads": [...]}) in one plan.
 * Closing a lead (outcome CLOSED) needs a reason. A lead becomes CONVERTED only through convert-lead, which makes
 * its deal.
 */

import { Endpoint, type Lead } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, parseMoney, plan, ref, write } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import { LEAD_OUTCOMES, LEAD_SOURCES, LEAD_STATUSES, linked, money, onePage, pageOf, readRecord, specsOf, who } from './common.ts';

const NAMES = ['lead', 'title', 'status', 'outcome', 'reason', 'source', 'assignee', 'contact', 'company', 'value', 'page'];

interface Planned {
  urn: string | null;
  title: string | null;
  changes: { field: string; before: unknown; after: unknown }[];
  body: Record<string, unknown>;
}

export const saveLead: Tool = {
  name: 'save-lead',
  area: 'crm',
  summary: 'Creates or updates leads: status, outcome (a reason to close), source, assignee, contact, value, page',
  write: true,
  options: {
    lead: { type: 'string', help: 'The lead to update (URN). Without it, creates one.' },
    title: { type: 'string', help: "The lead's title." },
    status: { type: 'string', help: `${LEAD_STATUSES.join(', ')}.` },
    outcome: { type: 'string', help: 'IN_PROGRESS or CLOSED (CLOSED needs --reason; CONVERTED is convert-lead).' },
    reason: { type: 'string', help: 'Why the lead was closed.' },
    source: { type: 'string', help: `${LEAD_SOURCES.join(', ')}.` },
    assignee: { type: 'string', help: 'Who works the lead (identity URN).' },
    contact: { type: 'string', help: 'The person the lead is from (identity URN).' },
    company: { type: 'string', help: 'Their company (company URN).' },
    value: { type: 'string', help: 'Its likely value, such as "1200 GBP".' },
    page: { type: 'string', help: 'The page it came from: a path or entity URN.' },
  },
  async run(ctx, values, apply) {
    const { made, planned } = await planLeads(ctx, values);
    if (apply === undefined) return made;
    checked(made, apply);
    const results: unknown[] = [];
    for (const [index, item] of planned.entries()) {
      if (!item.changes.length) continue;
      try {
        const saved = item.urn
          ? await write(ctx, { tool: 'save-lead', planId: made.planId, action: 'update', endpoint: Endpoint.LEAD, urn: item.urn }, () => ctx.client.update<Lead>(Endpoint.LEAD, item.urn!, item.body))
          : await write(ctx, { tool: 'save-lead', planId: made.planId, action: 'create', endpoint: Endpoint.LEAD }, () => ctx.client.create<Lead>(Endpoint.LEAD, item.body));
        const after = await ctx.client.read<Lead>(Endpoint.LEAD, saved.urn);
        results.push({ urn: after.urn, title: after.title ?? null, created: !item.urn, changes: item.changes, after: { status: after.status ?? null, outcome: after.outcome ?? null, closedReason: after.closedReason ?? null } });
      } catch (error) {
        throw partly(error, results, planned.slice(index));
      }
    }
    return { mode: 'applied', planId: made.planId, leads: results };
  },
};

function partly(error: unknown, done: unknown[], left: Planned[]): BaackMcpError {
  return new BaackMcpError(
    'PARTLY_DONE',
    `Stopped after ${done.length} lead(s): ${error instanceof Error ? error.message : String(error)}. ` +
      'Plan save-lead again with the same arguments, leaving out any leads it created (they are in details.done): updates already made show no change.',
    { done, notDone: left.map((item) => item.urn ?? `new: ${item.title}`) },
  );
}

async function planLeads(ctx: ToolContext, values: Values) {
  const specs = specsOf(ctx, values, 'leads', NAMES);
  const planned: Planned[] = [];
  const state: unknown[] = [];
  const warnings: string[] = [];
  for (const spec of specs) {
    const current = spec['lead'] ? await readRecord<Lead>(ctx, Endpoint.LEAD, spec['lead'], 'lead') : null;
    state.push(current);
    const item = await planOne(ctx, spec, current);
    if (current?.outcome === 'CONVERTED' && item.changes.some((change) => change.field === 'outcome')) {
      warnings.push(`${current.title ?? current.urn} was converted: changing its outcome leaves its deal as it is.`);
    }
    planned.push(item);
  }
  if (!planned.some((item) => item.changes.length)) warnings.push('Nothing to change.');
  const made = plan(
    ctx,
    'save-lead',
    { specs },
    { leads: planned.map(({ urn, title, changes }) => ({ urn, title, action: urn ? 'update' : 'create', changes })) },
    state,
    { warnings },
  );
  return { made, planned };
}

async function planOne(ctx: ToolContext, spec: Record<string, string | undefined>, current: Lead | null): Promise<Planned> {
  const pick = <T extends string>(name: string, allowed: readonly T[]): T | undefined => {
    const value = spec[name];
    if (value === undefined) return undefined;
    const found = allowed.find((option) => option.toLowerCase() === value.toLowerCase());
    if (!found) throw new BaackMcpError('BAD_ARGUMENT', `--${name} is one of ${allowed.join(', ')}: ${value}`);
    return found;
  };
  const status = pick('status', LEAD_STATUSES);
  const outcome = pick('outcome', LEAD_OUTCOMES);
  const source = pick('source', LEAD_SOURCES);
  if (outcome === 'CONVERTED') throw new BaackMcpError('USE_CONVERT_LEAD', 'A lead is converted with convert-lead, which makes its deal: use that.');
  const reason = spec['reason'];
  if (outcome === 'CLOSED' && !reason && !current?.closedReason) {
    throw new BaackMcpError('REASON_REQUIRED', `Closing ${current?.title ?? 'a lead'} needs --reason: why it was closed (not a fit, no reply, duplicate...).`);
  }
  if (!current && !spec['title']) throw new BaackMcpError('MISSING_ARGUMENT', 'A new lead needs --title.');

  const changes: Planned['changes'] = [];
  const body: Record<string, unknown> = current ? { ...current } : { owner: ref(await ctx.company()), status: 'NEW', outcome: 'IN_PROGRESS' };
  const set = (field: string, after: unknown, before: unknown, shown: unknown = after, shownBefore: unknown = before) => {
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    body[field] = after;
    changes.push({ field, before: shownBefore ?? null, after: shown });
  };
  if (spec['title'] !== undefined) set('title', spec['title'], current?.title ?? null);
  if (status) set('status', status, current?.status ?? (current ? null : undefined));
  if (outcome) set('outcome', outcome, current?.outcome ?? (current ? null : undefined));
  if (reason !== undefined) set('closedReason', reason, current?.closedReason ?? null);
  if (source) set('source', source, current?.source ?? null);
  for (const [name, field, kind] of [
    ['assignee', 'assignee', 'identity'],
    ['contact', 'contactIdentity', 'identity'],
    ['company', 'contactCompany', 'company'],
  ] as const) {
    const urn = spec[name];
    if (urn === undefined) continue;
    const before = (current as Record<string, unknown> | null)?.[field] as { urn?: string } | undefined;
    if (before?.urn === urn) continue;
    const target = await linked(ctx, kind, urn, name === 'company' ? 'company' : 'person');
    set(field, ref(urn), before ? ref(before.urn!) : null, target, who(before));
  }
  if (spec['value'] !== undefined) {
    const value = parseMoney(spec['value']);
    const before = current?.targetValue;
    if (!(before && before.currencyCode === value.currencyCode && before.unitValue === value.unitValue)) set('targetValue', value, before ?? null, money(value), money(before));
  }
  if (spec['page'] !== undefined) {
    const page = await onePage(ctx, spec['page']);
    if (current?.entity?.urn !== page.urn) set('entity', page, current?.entity ? ref(current.entity.urn) : null, page.urn, pageOf(current?.entity));
  }
  if (!current) {
    // A new lead starts NEW and IN_PROGRESS unless told otherwise.
    if (!changes.some((change) => change.field === 'status')) changes.push({ field: 'status', before: null, after: 'NEW' });
    if (!changes.some((change) => change.field === 'outcome')) changes.push({ field: 'outcome', before: null, after: 'IN_PROGRESS' });
  }
  return { urn: current?.urn ?? null, title: (body['title'] as string | undefined) ?? null, changes, body };
}
