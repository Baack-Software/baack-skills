/**
 * list-pipelines: the workflows the company's deals use (found by search, scope WORKFLOW, and matched through each
 * deal's stage), each with its stages in order and the count and value of open deals at each. Workflows no deal uses
 * are listed by name only: they may be task workflows, or pipelines with no deals yet.
 */

import type { Tool } from '../types.ts';
import { dealSummary, deals, stageIndex, stagesInOrder, totals, workflowOfDeal, workflows } from './common.ts';

export const listPipelines: Tool = {
  name: 'list-pipelines',
  area: 'crm',
  summary: 'The workflows deals use, each with its stages in order and the count and value of open deals per stage',
  write: false,
  options: {},
  async run(ctx) {
    const all = await workflows(ctx);
    const index = stageIndex(all);
    const allDeals = await deals(ctx);
    const used = new Set(allDeals.map((deal) => workflowOfDeal(deal, index)?.workflow.urn).filter(Boolean));
    const open = allDeals.filter((deal) => (deal.outcome ?? 'OPEN') === 'OPEN');

    const pipelines = all
      .filter((workflow) => used.has(workflow.urn))
      .map((workflow) => {
        const inWorkflow = allDeals.filter((deal) => workflowOfDeal(deal, index)?.workflow.urn === workflow.urn);
        const openHere = inWorkflow.filter((deal) => (deal.outcome ?? 'OPEN') === 'OPEN');
        return {
          urn: workflow.urn,
          name: workflow.name,
          stages: stagesInOrder(workflow).map((stage) => {
            const atStage = openHere.filter((deal) => deal.workflowStage?.urn === stage.urn);
            return { name: stage.name, urn: stage.urn, order: stage.order, openDeals: atStage.length, openValue: totals(atStage.map((deal) => deal.targetValue)) };
          }),
          openDeals: openHere.length,
          openValue: totals(openHere.map((deal) => deal.targetValue)),
          won: inWorkflow.filter((deal) => deal.outcome === 'WON').length,
          lost: inWorkflow.filter((deal) => deal.outcome === 'LOST').length,
        };
      });
    const unplaced = open.filter((deal) => !workflowOfDeal(deal, index));
    return {
      pipelines,
      otherWorkflows: all.filter((workflow) => !used.has(workflow.urn)).map((workflow) => ({ urn: workflow.urn, name: workflow.name })),
      ...(unplaced.length
        ? { openDealsWithoutAPipeline: unplaced.map((deal) => ({ urn: deal.urn, title: deal.title ?? null, stage: dealSummary(deal, index).stage })) }
        : {}),
    };
  },
};
