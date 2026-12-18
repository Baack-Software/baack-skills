/**
 * convert-lead: makes a deal from a lead, then marks the lead CONVERTED. The deal gets the lead's title (or --title),
 * a stage of the workflow given with --workflow (never an assumed pipeline), the lead's value, assignee, page and
 * contacts, and the lead as its `leadSource`.
 *
 * It is two writes, and the API has no single call for both, so it is built to stop safely: the
 * deal is created first, then the lead updated. If the lead's update fails, the answer says the deal exists and how
 * to finish; planning again with the same lead finds the deal (by its leadSource) and only sets the lead's outcome.
 * If the API itself marks the lead converted when the deal is made, the second write is skipped.
 */

import { Endpoint, type Deal, type Lead } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, need, parseMoney, plan, ref, str, timestamp, write } from '../support.ts';
import type { Tool } from '../types.ts';
import {
  dealSummary,
  deals,
  findStage,
  findWorkflow,
  linked,
  money,
  pageOf,
  percent,
  readRecord,
  stageIndex,
  stagesInOrder,
  who,
  workflows,
  workflowsInUse,
} from './common.ts';

export const convertLead: Tool = {
  name: 'convert-lead',
  area: 'crm',
  summary: "Makes a deal from a lead (stage, value, contacts copied) and marks the lead CONVERTED",
  write: true,
  options: {
    lead: { type: 'string', help: 'The lead to convert (URN).' },
    workflow: { type: 'string', help: "The deal's pipeline: a workflow's name or URN (list-pipelines)." },
    stage: { type: 'string', help: "The deal's stage in that workflow (default its first)." },
    title: { type: 'string', help: "The deal's title (default the lead's)." },
    value: { type: 'string', help: "The deal's value, such as \"1200 GBP\" (default the lead's)." },
    assignee: { type: 'string', help: "Who owns the deal (identity URN; default the lead's assignee)." },
    probability: { type: 'string', help: 'The chance of winning, 0 to 100.' },
    'close-date': { type: 'string', help: 'When it is expected to close (2027-01-31).' },
  },
  async run(ctx, values, apply) {
    const leadUrn = need(ctx, values, 'lead');
    const lead = await readRecord<Lead>(ctx, Endpoint.LEAD, leadUrn, 'lead');
    const allDeals = await deals(ctx);
    const all = await workflows(ctx);
    const index = stageIndex(all);
    const existing = allDeals.filter((deal) => deal.leadSource?.urn === lead.urn);

    if (lead.outcome === 'CLOSED') {
      throw new BaackMcpError('LEAD_CLOSED', `${lead.title ?? lead.urn} is closed (${lead.closedReason ?? 'no reason given'}). Reopen it with save-lead --outcome IN_PROGRESS first, if it should be converted.`);
    }
    if (lead.outcome === 'CONVERTED') {
      throw new BaackMcpError(
        'ALREADY_CONVERTED',
        existing.length
          ? `${lead.title ?? lead.urn} is already converted, to ${existing.map((deal) => `${deal.title} (${deal.urn})`).join(', ')}. Use get-deal or save-deal.`
          : `${lead.title ?? lead.urn} is marked converted, but no deal names it as its lead. Create the deal with save-deal if one is missing.`,
      );
    }
    if (existing.length > 1) {
      throw new BaackMcpError('SEVERAL_DEALS', `${existing.length} deals already name this lead (${existing.map((deal) => deal.urn).join(', ')}): check them with get-deal before converting.`);
    }

    const resuming = existing[0];
    let dealBody: Record<string, unknown> | null = null;
    let dealShown: Record<string, unknown>;
    if (resuming) {
      dealShown = { existing: true, ...dealSummary(resuming, index) };
    } else {
      const workflowText = str(ctx, values, 'workflow');
      if (!workflowText) {
        const used = workflowsInUse(allDeals, all);
        throw new BaackMcpError(
          'MISSING_ARGUMENT',
          `Give --workflow: the deal's pipeline. Deals use ${used.map((w) => w.name).join(', ') || 'no workflow yet'}; every workflow: ${all.map((w) => w.name).join(', ') || 'none'}.`,
        );
      }
      const workflow = findWorkflow(all, workflowText);
      const stageText = str(ctx, values, 'stage');
      const stage = stageText ? findStage(workflow, stageText) : stagesInOrder(workflow)[0];
      if (!stage) throw new BaackMcpError('NO_STAGES', `The workflow ${workflow.name} has no stages.`);
      const valueText = str(ctx, values, 'value');
      const value = valueText ? parseMoney(valueText) : (lead.targetValue ? { currencyCode: lead.targetValue.currencyCode, unitValue: lead.targetValue.unitValue } : undefined);
      const assigneeUrn = str(ctx, values, 'assignee') ?? lead.assignee?.urn;
      const assignee = assigneeUrn ? (str(ctx, values, 'assignee') ? await linked(ctx, 'identity', assigneeUrn, 'person') : who(lead.assignee)) : null;
      const probability = percent(str(ctx, values, 'probability'));
      const close = timestamp(ctx, values, 'close-date');
      const title = str(ctx, values, 'title') ?? lead.title ?? (lead.contactCompany?.name ? `${lead.contactCompany.name}` : null);
      if (!title) throw new BaackMcpError('MISSING_ARGUMENT', 'The lead has no title: give the deal a --title.');
      dealBody = {
        owner: ref(await ctx.company()),
        title,
        workflowStage: ref(stage.urn),
        outcome: 'OPEN',
        leadSource: ref(lead.urn),
        ...(assigneeUrn ? { assignee: ref(assigneeUrn) } : {}),
        ...(value ? { targetValue: value } : {}),
        ...(probability !== undefined ? { probability } : {}),
        ...(close ? { targetCloseTimestamp: close } : {}),
        ...(lead.entity?.urn ? { entity: ref(lead.entity.urn) } : {}),
        ...(lead.contactCompany?.urn ? { contactCompanies: [ref(lead.contactCompany.urn)] } : {}),
        ...(lead.contactIdentity?.urn ? { contactIdentities: [ref(lead.contactIdentity.urn)] } : {}),
      };
      dealShown = {
        existing: false,
        title,
        workflow: { urn: workflow.urn, name: workflow.name },
        stage: { urn: stage.urn, name: stage.name },
        outcome: 'OPEN',
        assignee,
        value: money(value),
        probability: probability ?? null,
        targetClose: close ?? null,
        page: pageOf(lead.entity),
        companies: lead.contactCompany ? [who(lead.contactCompany)] : [],
        contacts: lead.contactIdentity ? [who(lead.contactIdentity)] : [],
        leadSource: lead.urn,
      };
    }

    const warnings = [
      ...(resuming ? [`A deal from this lead already exists (${resuming.title ?? resuming.urn}): only the lead's outcome is left to set.`] : []),
      ...(!lead.contactIdentity && !lead.contactCompany ? ['The lead has no contact or company, so the deal will have none: add them with save-deal.'] : []),
    ];
    const made = plan(
      ctx,
      'convert-lead',
      { values: Object.fromEntries(Object.entries(values).filter(([key]) => key !== 'apply')), input: ctx.input },
      {
        lead: { urn: lead.urn, title: lead.title ?? null, changes: [{ field: 'outcome', before: lead.outcome ?? null, after: 'CONVERTED' }] },
        deal: dealShown,
        writes: [...(dealBody ? ['create the deal'] : []), "set the lead's outcome to CONVERTED"],
      },
      { lead, existing: existing.map((deal) => deal.urn) },
      { warnings },
    );
    if (apply === undefined) return made;
    checked(made, apply);

    let deal: Deal;
    if (dealBody) {
      deal = await write(ctx, { tool: 'convert-lead', planId: made.planId, action: 'create', endpoint: Endpoint.DEAL }, () => ctx.client.create<Deal>(Endpoint.DEAL, dealBody));
    } else {
      deal = resuming!;
    }
    const notes: string[] = [];
    const leadNow = await ctx.client.read<Lead>(Endpoint.LEAD, lead.urn);
    if (leadNow.outcome === 'CONVERTED') {
      notes.push("The API had already marked the lead converted when the deal was made, so it wasn't written again.");
    } else {
      try {
        await write(ctx, { tool: 'convert-lead', planId: made.planId, action: 'update', endpoint: Endpoint.LEAD, urn: lead.urn, before: { outcome: leadNow.outcome ?? null } }, () =>
          ctx.client.update(Endpoint.LEAD, lead.urn, { ...leadNow, outcome: 'CONVERTED' }),
        );
      } catch (error) {
        throw new BaackMcpError(
          'PARTLY_DONE',
          `${dealBody ? `Created the deal ${deal.urn} (from lead ${lead.urn})` : `The deal ${deal.urn} exists`}, but setting the lead's outcome to CONVERTED failed: ` +
            `${error instanceof Error ? error.message : String(error)}. The lead still reads ${leadNow.outcome ?? 'no outcome'}. ` +
            `To finish, plan convert-lead --lead ${lead.urn} again and apply it: it finds this deal and only sets the lead's outcome. Don't create another deal.`,
          { deal: deal.urn, lead: lead.urn, done: dealBody ? ['create the deal'] : [], notDone: ["set the lead's outcome to CONVERTED"] },
        );
      }
    }
    const leadAfter = await ctx.client.read<Lead>(Endpoint.LEAD, lead.urn);
    const dealAfter = await ctx.client.read<Deal>(Endpoint.DEAL, deal.urn);
    return {
      mode: 'applied',
      planId: made.planId,
      deal: { createdNow: !!dealBody, ...dealSummary(dealAfter, index) },
      lead: { urn: leadAfter.urn, title: leadAfter.title ?? null, outcome: { before: lead.outcome ?? null, after: leadAfter.outcome ?? null } },
      ...(notes.length ? { notes } : {}),
    };
  },
};
