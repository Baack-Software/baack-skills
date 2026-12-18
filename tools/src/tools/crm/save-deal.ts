/**
 * save-deal: creates or updates deals, one from the options or many from --input ({"deals": [...]}) in one plan.
 * A stage must be a stage of the workflow the deal links to (through its current stage), or for a new deal, of
 * --workflow: there is no assumed sales pipeline. LOST needs a reason. Closing (WON or LOST) sets the close date to now
 * unless the deal has one; reopening clears it.
 */

import { Endpoint, type Deal, type Workflow } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, parseMoney, plan, ref, toApiTimestamp, write } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import {
  DEAL_OUTCOMES,
  dealSummary,
  findStage,
  findWorkflow,
  linked,
  money,
  percent,
  readRecord,
  specsOf,
  stageIndex,
  stagesInOrder,
  who,
  workflowOfDeal,
  workflows,
} from './common.ts';

const NAMES = ['deal', 'title', 'workflow', 'stage', 'outcome', 'reason', 'probability', 'value', 'close-date', 'assignee', 'company', 'contact'];

interface Planned {
  urn: string | null;
  title: string | null;
  changes: { field: string; before: unknown; after: unknown }[];
  body: Record<string, unknown>;
}

export const saveDeal: Tool = {
  name: 'save-deal',
  area: 'crm',
  summary: 'Creates or updates deals: stage in their workflow, outcome (a reason when lost), probability, value, close date, assignee',
  write: true,
  options: {
    deal: { type: 'string', help: 'The deal to update (URN). Without it, creates one.' },
    title: { type: 'string', help: "The deal's title." },
    workflow: { type: 'string', help: "A new deal's pipeline (workflow name or URN); for an existing deal, only its own." },
    stage: { type: 'string', help: "A stage of the deal's workflow (name or URN)." },
    outcome: { type: 'string', help: `${DEAL_OUTCOMES.join(', ')} (LOST needs --reason).` },
    reason: { type: 'string', help: 'Why the deal was lost.' },
    probability: { type: 'string', help: 'The chance of winning, 0 to 100.' },
    value: { type: 'string', help: 'Its value, such as "12000 GBP".' },
    'close-date': { type: 'string', help: 'When it is expected to close (2027-01-31).' },
    assignee: { type: 'string', help: 'Who owns the deal (identity URN).' },
    company: { type: 'string', help: 'A company (URN) to add to the deal.' },
    contact: { type: 'string', help: "A new deal's contact (identity URN); the API ignores contacts on update." },
  },
  async run(ctx, values, apply) {
    const { made, planned, index } = await planDeals(ctx, values);
    if (apply === undefined) return made;
    checked(made, apply);
    const results: unknown[] = [];
    for (const [position, item] of planned.entries()) {
      if (!item.changes.length) continue;
      try {
        const saved = item.urn
          ? await write(ctx, { tool: 'save-deal', planId: made.planId, action: 'update', endpoint: Endpoint.DEAL, urn: item.urn }, () => ctx.client.update<Deal>(Endpoint.DEAL, item.urn!, item.body))
          : await write(ctx, { tool: 'save-deal', planId: made.planId, action: 'create', endpoint: Endpoint.DEAL }, () => ctx.client.create<Deal>(Endpoint.DEAL, item.body));
        const after = await ctx.client.read<Deal>(Endpoint.DEAL, saved.urn);
        results.push({ created: !item.urn, changes: item.changes, after: dealSummary(after, index) });
      } catch (error) {
        throw new BaackMcpError(
          'PARTLY_DONE',
          `Stopped after ${results.length} deal(s): ${error instanceof Error ? error.message : String(error)}. ` +
            'Plan save-deal again with the same arguments, leaving out any deals it created (they are in details.done): updates already made show no change.',
          { done: results, notDone: planned.slice(position).map((left) => left.urn ?? `new: ${left.title}`) },
        );
      }
    }
    return { mode: 'applied', planId: made.planId, deals: results };
  },
};

async function planDeals(ctx: ToolContext, values: Values) {
  const specs = specsOf(ctx, values, 'deals', NAMES);
  const all = await workflows(ctx);
  const index = stageIndex(all);
  const planned: Planned[] = [];
  const state: unknown[] = [];
  const warnings: string[] = [];
  for (const spec of specs) {
    const current = spec['deal'] ? await readRecord<Deal>(ctx, Endpoint.DEAL, spec['deal'], 'deal') : null;
    state.push(current);
    planned.push(await planOne(ctx, spec, current, all, index, warnings));
  }
  if (!planned.some((item) => item.changes.length)) warnings.push('Nothing to change.');
  const made = plan(
    ctx,
    'save-deal',
    { specs },
    { deals: planned.map(({ urn, title, changes }) => ({ urn, title, action: urn ? 'update' : 'create', changes })) },
    { deals: state, workflows: all.map((workflow) => ({ urn: workflow.urn, stages: stagesInOrder(workflow).map((stage) => stage.urn) })) },
    { warnings },
  );
  return { made, planned, index };
}

async function planOne(
  ctx: ToolContext,
  spec: Record<string, string | undefined>,
  current: Deal | null,
  all: Workflow[],
  index: ReturnType<typeof stageIndex>,
  warnings: string[],
): Promise<Planned> {
  const name = current?.title ?? spec['title'] ?? 'a new deal';
  const outcomeText = spec['outcome'];
  const outcome = outcomeText === undefined ? undefined : DEAL_OUTCOMES.find((option) => option.toLowerCase() === outcomeText.toLowerCase());
  if (outcomeText !== undefined && !outcome) throw new BaackMcpError('BAD_ARGUMENT', `--outcome is one of ${DEAL_OUTCOMES.join(', ')}: ${outcomeText}`);
  if (outcome === 'LOST' && !spec['reason'] && !current?.lostReason) {
    throw new BaackMcpError('REASON_REQUIRED', `Marking ${name} lost needs --reason: why it was lost (price, timing, chose a competitor...).`);
  }
  if (!current && !spec['title']) throw new BaackMcpError('MISSING_ARGUMENT', 'A new deal needs --title.');
  if (current && spec['contact']) throw new BaackMcpError('BAD_ARGUMENT', `The API ignores a deal's contacts on update, so ${name}'s contacts can't be changed here: ask a person to change them in the console.`);

  // The workflow: the one the deal links to; for a new deal, --workflow.
  const own = current ? workflowOfDeal(current, index)?.workflow : undefined;
  let workflow: Workflow | undefined = own;
  if (spec['workflow']) {
    const asked = findWorkflow(all, spec['workflow']);
    if (own && asked.urn !== own.urn) {
      throw new BaackMcpError('WORKFLOW_MISMATCH', `${name} is in the workflow ${own.name}, not ${asked.name}: its stage must be one of ${own.name}'s (${stagesInOrder(own).map((stage) => stage.name).join(', ')}).`);
    }
    workflow = asked;
  }
  if (current?.workflowStage && !own) warnings.push(`${name}'s current stage isn't in any workflow the search found.`);
  if (!current && !workflow) {
    throw new BaackMcpError('MISSING_ARGUMENT', `A new deal needs --workflow, its pipeline. Workflows: ${all.map((w) => w.name).join(', ') || 'none'}.`);
  }
  let stage = undefined as ReturnType<typeof findStage> | undefined;
  if (spec['stage']) {
    if (!workflow) throw new BaackMcpError('MISSING_ARGUMENT', `${name} has no stage yet, so give --workflow with --stage.`);
    stage = findStage(workflow, spec['stage']);
  } else if (!current && workflow) {
    stage = stagesInOrder(workflow)[0];
  }

  const changes: Planned['changes'] = [];
  const body: Record<string, unknown> = current ? { ...current } : { owner: ref(await ctx.company()), outcome: 'OPEN' };
  const set = (field: string, after: unknown, before: unknown, shown: unknown = after, shownBefore: unknown = before) => {
    if (JSON.stringify(after ?? null) === JSON.stringify(before ?? null)) return;
    body[field] = after;
    changes.push({ field, before: shownBefore ?? null, after: shown ?? null });
  };
  if (spec['title'] !== undefined) set('title', spec['title'], current?.title);
  if (stage) {
    const beforeName = current?.workflowStage ? (index.get(current.workflowStage.urn)?.stage.name ?? current.workflowStage.name ?? current.workflowStage.urn) : null;
    if (current?.workflowStage?.urn !== stage.urn) {
      set('workflowStage', ref(stage.urn), current?.workflowStage ? ref(current.workflowStage.urn) : null, `${stage.name} (${workflow!.name})`, beforeName);
    }
  }
  if (outcome) {
    const before = current?.outcome ?? (current ? 'OPEN' : null);
    set('outcome', outcome, before);
    if (outcome !== before) {
      if (outcome === 'OPEN' && current?.closeTimestamp) set('closeTimestamp', null, current.closeTimestamp);
      if (outcome !== 'OPEN' && !current?.closeTimestamp) set('closeTimestamp', toApiTimestamp(ctx.now().toISOString()), null);
    }
  }
  if (spec['reason'] !== undefined) set('lostReason', spec['reason'], current?.lostReason);
  const probability = percent(spec['probability']);
  if (probability !== undefined) set('probability', probability, current?.probability);
  if (spec['value'] !== undefined) {
    const value = parseMoney(spec['value']);
    const before = current?.targetValue;
    if (!(before && before.currencyCode === value.currencyCode && before.unitValue === value.unitValue)) set('targetValue', value, before ?? null, money(value), money(before));
  }
  if (spec['close-date'] !== undefined) set('targetCloseTimestamp', toApiTimestamp(spec['close-date'], 'close-date'), current?.targetCloseTimestamp);
  if (spec['assignee'] !== undefined && current?.assignee?.urn !== spec['assignee']) {
    const target = await linked(ctx, 'identity', spec['assignee'], 'person');
    set('assignee', ref(target.urn), current?.assignee ? ref(current.assignee.urn) : null, target, who(current?.assignee));
  }
  if (spec['company'] !== undefined) {
    const existing = current?.contactCompanies ?? [];
    if (!existing.some((company) => company.urn === spec['company'])) {
      const target = await linked(ctx, 'company', spec['company'], 'company');
      set('contactCompanies', [...existing.map((company) => ref(company.urn)), ref(target.urn)], existing.map((company) => ref(company.urn)), [...existing.map(who), target], existing.map(who));
    }
  }
  if (spec['contact'] !== undefined) {
    const target = await linked(ctx, 'identity', spec['contact'], 'person');
    set('contactIdentities', [ref(target.urn)], [], [target], []);
  }
  if (!current && !changes.some((change) => change.field === 'outcome')) changes.push({ field: 'outcome', before: null, after: 'OPEN' });
  return { urn: current?.urn ?? null, title: (body['title'] as string | undefined) ?? null, changes, body };
}
