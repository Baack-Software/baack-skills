/**
 * list-deals: the company's deals, open by default, each with its stage name and its workflow's name (through the
 * stage the deal links to). Filters: workflow, stage, assignee, company, contact, stalled (no update in N days), closing
 * before a date, the page it came from. People and companies are matched by URN or part of their name. Ordered by target close date, then by how long since the last update.
 */

import { BaackMcpError } from '../../core/errors.ts';
import { flag, int, nameLinks, oneOf, str } from '../support.ts';
import type { Tool } from '../types.ts';
import {
  assigneeMatches,
  DEAL_LINKS,
  DEAL_OUTCOMES,
  dateOf,
  dateOption,
  daysSince,
  dealSummary,
  deals,
  findStage,
  findWorkflow,
  linkMatches,
  pageUrns,
  stageIndex,
  totals,
  workflowOfDeal,
  workflows,
} from './common.ts';

export const listDeals: Tool = {
  name: 'list-deals',
  area: 'crm',
  summary: 'Lists deals with their stage and workflow: by outcome, workflow, stage, assignee, stalled, closing date or page',
  write: false,
  options: {
    outcome: { type: 'string', help: `${DEAL_OUTCOMES.join(', ')} (default OPEN).` },
    'include-closed': { type: 'boolean', help: 'Every outcome, not just OPEN.' },
    workflow: { type: 'string', help: "Deals in this workflow (its name or URN)." },
    stage: { type: 'string', help: 'Deals at this stage (with --workflow, or a stage URN).' },
    assignee: { type: 'string', help: "An assignee's URN or part of their name; none for unassigned." },
    company: { type: 'string', help: "Deals with this company: its URN or part of its name." },
    contact: { type: 'string', help: "Deals with this person: their URN or part of their name." },
    'stalled-days': { type: 'string', help: 'Only deals with no update in this many days.' },
    'closing-before': { type: 'string', help: 'Only deals expected to close before this date.' },
    page: { type: 'string', help: 'Deals from this page: a path or entity URN.' },
    limit: { type: 'string', help: 'At most this many (default 50).' },
  },
  async run(ctx, values) {
    const outcome = oneOf(ctx, values, 'outcome', DEAL_OUTCOMES) ?? (flag(ctx, values, 'include-closed') ? undefined : 'OPEN');
    const workflowText = str(ctx, values, 'workflow');
    const stageText = str(ctx, values, 'stage');
    const assignee = str(ctx, values, 'assignee');
    const company = str(ctx, values, 'company');
    const contact = str(ctx, values, 'contact');
    const stalled = int(ctx, values, 'stalled-days');
    const closingBefore = dateOption(str(ctx, values, 'closing-before'), 'closing-before');
    const page = str(ctx, values, 'page');
    const limit = int(ctx, values, 'limit') ?? 50;
    const now = ctx.now();

    const all = await workflows(ctx);
    const index = stageIndex(all);
    const workflow = workflowText ? findWorkflow(all, workflowText) : undefined;
    let stageUrn: string | undefined;
    if (stageText) {
      if (workflow) stageUrn = findStage(workflow, stageText).urn;
      else if (index.has(stageText)) stageUrn = stageText;
      else throw new BaackMcpError('MISSING_ARGUMENT', 'Give --workflow with a stage name: stages belong to a workflow, and workflows can share stage names.');
    }
    const pages = page ? await pageUrns(ctx, page) : undefined;

    const candidates = (await deals(ctx)).filter((deal) => !outcome || (deal.outcome ?? 'OPEN') === outcome);
    // Links carry a URN only: name the ones a filter matches on, before filtering.
    await nameLinks(ctx, candidates, {
      ...(assignee ? { assignee: DEAL_LINKS.assignee } : {}),
      ...(company ? { 'contactCompanies[]': DEAL_LINKS['contactCompanies[]'] } : {}),
      ...(contact ? { 'contactIdentities[]': DEAL_LINKS['contactIdentities[]'] } : {}),
    });
    const found = candidates
      .filter((deal) => !workflow || workflowOfDeal(deal, index)?.workflow.urn === workflow.urn)
      .filter((deal) => !stageUrn || deal.workflowStage?.urn === stageUrn)
      .filter((deal) => !assignee || assigneeMatches(deal.assignee, assignee))
      .filter((deal) => !company || (deal.contactCompanies ?? []).some((link) => linkMatches(link, company)))
      .filter((deal) => !contact || (deal.contactIdentities ?? []).some((link) => linkMatches(link, contact)))
      .filter((deal) => stalled === undefined || (daysSince(deal.updatedTimestamp ?? deal.createdTimestamp, now) ?? Infinity) >= stalled)
      .filter((deal) => !closingBefore || (dateOf(deal.targetCloseTimestamp)?.getTime() ?? Infinity) < closingBefore.getTime())
      .filter((deal) => !pages || (!!deal.entity?.urn && pages.has(deal.entity.urn)))
      .sort((a, b) => (dateOf(a.targetCloseTimestamp)?.getTime() ?? Infinity) - (dateOf(b.targetCloseTimestamp)?.getTime() ?? Infinity));

    const shown = found.slice(0, limit);
    await nameLinks(ctx, shown, DEAL_LINKS);
    return {
      filters: {
        outcome: outcome ?? 'any',
        workflow: workflow ? { urn: workflow.urn, name: workflow.name } : null,
        stage: stageUrn ? (index.get(stageUrn)?.stage.name ?? stageUrn) : null,
        assignee: assignee ?? null,
        company: company ?? null,
        contact: contact ?? null,
        stalledDays: stalled ?? null,
        closingBefore: closingBefore?.toISOString().slice(0, 10) ?? null,
        page: page ?? null,
      },
      count: found.length,
      value: totals(found.map((deal) => deal.targetValue)),
      deals: shown.map((deal) => ({
        ...dealSummary(deal, index),
        daysSinceUpdate: daysSince(deal.updatedTimestamp ?? deal.createdTimestamp, now),
      })),
      more: Math.max(0, found.length - limit),
    };
  },
};
