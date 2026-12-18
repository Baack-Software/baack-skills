/**
 * list-leads: the company's leads, filtered, newest first: by default the ones still being worked (outcome
 * IN_PROGRESS). Each lead names its contact and company, never their contact details (get-contact has those).
 */

import { flag, int, nameLinks, oneOf, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { assigneeMatches, dateOf, dateOption, LEAD_LINKS, LEAD_OUTCOMES, LEAD_SOURCES, LEAD_STATUSES, leadSummary, leads, pageUrns, totals } from './common.ts';

export const listLeads: Tool = {
  name: 'list-leads',
  area: 'crm',
  summary: 'Lists leads by status, outcome, source, assignee, date or the page they came from',
  write: false,
  options: {
    status: { type: 'string', help: `${LEAD_STATUSES.join(', ')}.` },
    outcome: { type: 'string', help: `${LEAD_OUTCOMES.join(', ')} (default IN_PROGRESS).` },
    'include-closed': { type: 'boolean', help: 'Every outcome, not just IN_PROGRESS.' },
    source: { type: 'string', help: `${LEAD_SOURCES.join(', ')}.` },
    assignee: { type: 'string', help: "An assignee's URN or part of their name; none for unassigned." },
    since: { type: 'string', help: 'Created on or after this date (2026-12-01).' },
    page: { type: 'string', help: "Leads from this page: a path (/sectors/dentists) or an entity URN." },
    limit: { type: 'string', help: 'At most this many (default 50).' },
  },
  async run(ctx, values) {
    const status = oneOf(ctx, values, 'status', LEAD_STATUSES);
    const outcome = oneOf(ctx, values, 'outcome', LEAD_OUTCOMES) ?? (flag(ctx, values, 'include-closed') ? undefined : 'IN_PROGRESS');
    const source = oneOf(ctx, values, 'source', LEAD_SOURCES);
    const assignee = str(ctx, values, 'assignee');
    const since = dateOption(str(ctx, values, 'since'), 'since');
    const page = str(ctx, values, 'page');
    const limit = int(ctx, values, 'limit') ?? 50;
    const pages = page ? await pageUrns(ctx, page) : undefined;

    const candidates = await leads(ctx);
    // Links carry a URN only: name the assignees before matching one by name.
    if (assignee) await nameLinks(ctx, candidates, { assignee: LEAD_LINKS.assignee });
    const found = candidates
      .filter((lead) => !status || lead.status === status)
      // A lead with no outcome yet is still being worked.
      .filter((lead) => !outcome || (lead.outcome ?? 'IN_PROGRESS') === outcome)
      .filter((lead) => !source || lead.source === source)
      .filter((lead) => !assignee || assigneeMatches(lead.assignee, assignee))
      .filter((lead) => !since || (dateOf(lead.createdTimestamp)?.getTime() ?? 0) >= since.getTime())
      .filter((lead) => !pages || (!!lead.entity?.urn && pages.has(lead.entity.urn)))
      .sort((a, b) => (dateOf(b.createdTimestamp)?.getTime() ?? 0) - (dateOf(a.createdTimestamp)?.getTime() ?? 0));

    const count = (key: 'status' | 'source') => Object.fromEntries([...new Set(found.map((lead) => lead[key] ?? 'none'))].map((value) => [value, found.filter((lead) => (lead[key] ?? 'none') === value).length]));
    const shown = found.slice(0, limit);
    await nameLinks(ctx, shown, LEAD_LINKS);
    return {
      filters: { status: status ?? null, outcome: outcome ?? 'any', source: source ?? null, assignee: assignee ?? null, since: since?.toISOString().slice(0, 10) ?? null, page: page ?? null },
      count: found.length,
      byStatus: count('status'),
      bySource: count('source'),
      value: totals(found.map((lead) => lead.targetValue)),
      leads: shown.map(leadSummary),
      more: Math.max(0, found.length - limit),
    };
  },
};
