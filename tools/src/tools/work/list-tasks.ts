/** `baack work list-tasks`: tasks filtered by who, project, status, priority, dates, links and stage. */

import { flag, int, list, str, timestamp } from '../support.ts';
import { BaackMcpError } from '../../core/errors.ts';
import type { Tool } from '../types.ts';
import {
  OPEN_STATUSES,
  PRIORITIES,
  STATUSES,
  People,
  allProjects,
  allTasks,
  allWorkflows,
  apiTime,
  findProject,
  findStage,
  identityUrn,
  isOpen,
  isOverdue,
  pageUrns,
  stageIndex,
  summariseTask,
  urnsOf,
  blocks,
} from './common.ts';

/** A comma-separated list of values from a set, upper case. */
function valuesFrom(text: string | undefined, allowed: readonly string[], name: string): string[] {
  if (!text) return [];
  return text.split(',').map((value) => {
    const found = allowed.find((option) => option.toLowerCase() === value.trim().toLowerCase());
    if (!found) throw new BaackMcpError('BAD_ARGUMENT', `--${name} takes ${allowed.join(', ')} (several with commas): ${value}`);
    return found;
  });
}

export const listTasks: Tool = {
  name: 'list-tasks',
  area: 'work',
  summary: 'Tasks filtered by assignee, project, status, priority, due date, stage, or linked page, person or company',
  write: false,
  options: {
    assignee: { type: 'string', help: 'An identity URN, "me", or "none" for unassigned tasks' },
    project: { type: 'string', help: 'A project, by URN or name' },
    status: { type: 'string', help: `${STATUSES.join(', ')}; several with commas. Default: open (the first four)` },
    priority: { type: 'string', help: `${PRIORITIES.join(', ')}; several with commas` },
    'due-before': { type: 'string', help: 'Due before this date (2026-12-31)' },
    'due-after': { type: 'string', help: 'Due after this date' },
    overdue: { type: 'boolean', help: 'Only open tasks past their due date' },
    'link-page': { type: 'string', multiple: true, help: 'Linked to this page (a path or URN)' },
    'link-person': { type: 'string', multiple: true, help: 'Linked to this identity (URN)' },
    'link-company': { type: 'string', multiple: true, help: 'Linked to this company (URN)' },
    stage: { type: 'string', help: 'In this workflow stage, by URN or name' },
    workflow: { type: 'string', help: 'With --stage: the workflow the stage name is in; alone, tasks in any of its stages' },
    'include-closed': { type: 'boolean', help: 'Include COMPLETED and CLOSED tasks' },
    limit: { type: 'string', help: 'At most this many tasks (default 200)' },
  },
  async run(ctx, values) {
    const now = ctx.now();
    const statusText = str(ctx, values, 'status');
    const statuses = valuesFrom(statusText, STATUSES, 'status');
    const priorities = valuesFrom(str(ctx, values, 'priority'), PRIORITIES, 'priority');
    const dueBefore = timestamp(ctx, values, 'due-before');
    const dueAfter = timestamp(ctx, values, 'due-after');
    const overdue = flag(ctx, values, 'overdue');
    const includeClosed = flag(ctx, values, 'include-closed');
    const limit = int(ctx, values, 'limit') ?? 200;
    const assigneeText = str(ctx, values, 'assignee');
    const assignee = assigneeText && assigneeText.toLowerCase() !== 'none' ? await identityUrn(ctx, assigneeText) : undefined;
    const pages = await pageUrns(ctx, list(ctx, values, 'link-page'));
    const people = list(ctx, values, 'link-person');
    const companies = list(ctx, values, 'link-company');

    const [tasks, projects, workflows] = await Promise.all([allTasks(ctx, pages.map((p) => p.urn)), allProjects(ctx), allWorkflows(ctx)]);
    const projectText = str(ctx, values, 'project');
    const project = projectText ? await findProject(ctx, projectText, projects) : undefined;
    const stageText = str(ctx, values, 'stage');
    const workflowText = str(ctx, values, 'workflow');
    const workflow = workflowText ? workflows.find((w) => w.urn === workflowText || (w.name ?? '').toLowerCase() === workflowText.toLowerCase()) : undefined;
    if (workflowText && !workflow) throw new BaackMcpError('WORKFLOW_NOT_FOUND', `No workflow is ${workflowText}. list-workflows shows them.`);
    const stage = stageText ? findStage(workflows, stageText, workflow).stage.urn : undefined;
    const stagesOfWorkflow = !stage && workflow ? new Set(urnsOf(workflow.stages)) : undefined;

    const matching = tasks.filter((task) => {
      if (statuses.length ? !statuses.includes(task.status ?? 'UNDEFINED') : !includeClosed && !isOpen(task)) return false;
      if (priorities.length && !priorities.includes(task.priority ?? 'NONE')) return false;
      if (assigneeText?.toLowerCase() === 'none' ? !!task.assignee?.urn : assignee && task.assignee?.urn !== assignee) return false;
      if (project && task.project?.urn !== project.urn) return false;
      if (stage && task.workflowStage?.urn !== stage) return false;
      if (stagesOfWorkflow && !stagesOfWorkflow.has(task.workflowStage?.urn ?? '')) return false;
      if (overdue && !isOverdue(task, now)) return false;
      if (dueBefore && !(task.dueTimestamp && apiTime(task.dueTimestamp) < apiTime(dueBefore))) return false;
      if (dueAfter && !(task.dueTimestamp && apiTime(task.dueTimestamp) > apiTime(dueAfter))) return false;
      if (pages.length && !urnsOf(task.associatedEntities).some((urn) => pages.some((page) => page.urn === urn))) return false;
      if (people.length && !urnsOf(task.associatedIdentities).some((urn) => people.includes(urn))) return false;
      if (companies.length && !urnsOf(task.associatedCompanies).some((urn) => companies.includes(urn))) return false;
      return true;
    });
    matching.sort((a, b) => (a.dueTimestamp ?? '9999').localeCompare(b.dueTimestamp ?? '9999') || (a.title ?? '').localeCompare(b.title ?? ''));

    const lookups = { people: new People(ctx), projects: new Map(projects.map((p) => [p.urn, p])), stages: stageIndex(workflows) };
    const shown = matching.slice(0, limit);
    const summaries = [];
    for (const task of shown) summaries.push(await summariseTask(task, now, lookups));
    const titles = new Map(tasks.map((task) => [task.urn, { title: task.title ?? null, status: task.status ?? 'UNDEFINED' }]));
    return {
      filters: {
        statuses: statuses.length ? statuses : includeClosed ? 'all' : OPEN_STATUSES,
        ...(priorities.length ? { priorities } : {}),
        ...(assigneeText ? { assignee: assignee ?? 'none' } : {}),
        ...(project ? { project: { urn: project.urn, name: project.name ?? null } } : {}),
        ...(stage ? { stage } : {}),
        ...(workflow ? { workflow: { urn: workflow.urn, name: workflow.name ?? null } } : {}),
        ...(overdue ? { overdue } : {}),
        ...(dueBefore ? { dueBefore } : {}),
        ...(dueAfter ? { dueAfter } : {}),
        ...(pages.length ? { pages } : {}),
        ...(people.length ? { people } : {}),
        ...(companies.length ? { companies } : {}),
      },
      count: matching.length,
      ...(matching.length > shown.length ? { shown: shown.length, more: `${matching.length - shown.length} more: raise --limit or narrow the filters.` } : {}),
      tasks: summaries.map((summary) => ({
        ...summary,
        blockedBy: summary.blockedBy.map((urn) => ({ urn, ...(titles.get(urn) ?? { title: null, status: null }) })),
        blocking: blocks(summary.urn, summary.blocking, tasks).map((urn) => ({ urn, ...(titles.get(urn) ?? { title: null, status: null }) })),
      })),
    };
  },
};
