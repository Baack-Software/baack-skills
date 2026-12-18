/**
 * `baack work list-workflows`: workflows and their stages in order. With `--used-by`, how many tasks and deals sit in
 * each stage: a task and a deal each select a stage (`workflowStage`), so that's how a workflow is known to be used.
 */

import { oneOf, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { allDeals, allTasks, allWorkflows, findWorkflow, isOpen, stagesInOrder, type DealRecord, type TaskRecord, type WorkflowRecord } from './common.ts';

export interface Usage {
  open: number;
  total: number;
}

export function usageOf(stageUrns: string[], tasks: TaskRecord[] | undefined, deals: DealRecord[] | undefined) {
  const count = <T extends { workflowStage?: { urn: string } | null }>(records: T[], open: (record: T) => boolean): Usage => {
    const using = records.filter((record) => stageUrns.includes(record.workflowStage?.urn ?? ''));
    return { open: using.filter(open).length, total: using.length };
  };
  return {
    ...(tasks ? { tasks: count(tasks, isOpen) } : {}),
    ...(deals ? { deals: count(deals, (deal) => (deal.outcome ?? 'OPEN') === 'OPEN') } : {}),
  };
}

export function summariseWorkflow(workflow: WorkflowRecord, tasks?: TaskRecord[], deals?: DealRecord[]) {
  const stages = stagesInOrder(workflow);
  const usage = usageOf(stages.map((s) => s.urn), tasks, deals);
  const selectedBy = [...(usage.tasks?.total ? ['tasks'] : []), ...(usage.deals?.total ? ['deals'] : [])];
  return {
    urn: workflow.urn,
    name: workflow.name ?? null,
    stages: stages.map((stage) => ({ urn: stage.urn, name: stage.name ?? null, order: stage.order ?? null, ...(tasks || deals ? usageOf([stage.urn], tasks, deals) : {}) })),
    ...(tasks || deals ? { usage, selectedBy } : {}),
  };
}

export const listWorkflows: Tool = {
  name: 'list-workflows',
  area: 'work',
  summary: 'Workflows and their stages in order; with --used-by, how many tasks and deals are in each stage',
  write: false,
  options: {
    workflow: { type: 'string', help: 'Only this workflow (URN or name)' },
    'used-by': { type: 'string', help: 'Count what selects each stage: tasks, deals or all' },
  },
  async run(ctx, values) {
    const usedBy = oneOf(ctx, values, 'used-by', ['tasks', 'deals', 'all'] as const);
    const workflowText = str(ctx, values, 'workflow');
    const [workflows, tasks, deals] = await Promise.all([
      allWorkflows(ctx),
      usedBy === 'tasks' || usedBy === 'all' ? allTasks(ctx) : Promise.resolve(undefined),
      usedBy === 'deals' || usedBy === 'all' ? allDeals(ctx) : Promise.resolve(undefined),
    ]);
    const shown = workflowText ? [findWorkflow(workflows, workflowText)] : [...workflows].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    const known = new Set(workflows.flatMap((w) => (w.stages ?? []).map((s) => s.urn)));
    return {
      count: shown.length,
      workflows: shown.map((workflow) => summariseWorkflow(workflow, tasks, deals)),
      ...(tasks ? { tasksWithoutStage: tasks.filter((t) => isOpen(t) && !t.workflowStage?.urn).length } : {}),
      ...(tasks?.some((t) => t.workflowStage?.urn && !known.has(t.workflowStage.urn)) ? { tasksInUnknownStages: tasks.filter((t) => t.workflowStage?.urn && !known.has(t.workflowStage.urn)).length } : {}),
    };
  },
};
