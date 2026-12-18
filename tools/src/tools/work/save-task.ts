/**
 * `baack work save-task`: creates or updates one task (from options) or many (from `--input {"tasks": [...]}`) in one
 * plan. Each field it changes is shown before and after; a task's `reason` is saved as a comment on it in the same
 * apply. Links and blockers are added (`remove-blocked-by` takes a blocker off); nothing is deleted.
 *
 * An apply that stopped part way can be planned again: a new task whose title an open task already has is that task,
 * and a reason already in a task's comments isn't added twice.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, list, plan, str, toApiTimestamp, write } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import {
  PRIORITIES,
  STATUSES,
  People,
  allProjects,
  allTasks,
  allWorkflows,
  commentMissing,
  findProject,
  findStage,
  identityUrn,
  isOpen,
  pageUrns,
  readTask,
  readTaskLog,
  stageIndex,
  urnsOf,
  type ProjectRecord,
  type Ref,
  type TaskRecord,
  type WorkflowRecord,
} from './common.ts';

export interface TaskInput {
  urn?: string;
  title?: string;
  description?: string;
  assignee?: string;
  priority?: string;
  due?: string;
  status?: string;
  project?: string;
  stage?: string;
  workflow?: string;
  linkPage?: string[];
  linkPerson?: string[];
  linkCompany?: string[];
  blockedBy?: string[];
  removeBlockedBy?: string[];
  reason?: string;
}

interface Change {
  field: string;
  before: unknown;
  after: unknown;
}

interface PlannedTask {
  action: 'create' | 'update' | 'unchanged';
  urn: string | null;
  title: string | null;
  changes: Change[];
  reason: { text: string; alreadySaved: boolean } | null;
  /** The fields to write, keyed as the API names them. */
  fields: Record<string, unknown>;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : []);
const text = (value: unknown): string | undefined => (value === undefined || value === null ? undefined : String(value));

/** The tasks asked for: `--input {"tasks": [...]}`, or one task from the options. */
export function taskInputs(ctx: ToolContext, values: Values): TaskInput[] {
  const many = ctx.input['tasks'];
  if (Array.isArray(many)) {
    if (!many.length) throw new BaackMcpError('MISSING_ARGUMENT', '--input has an empty "tasks" list.');
    return many.map((raw, index) => {
      if (!raw || typeof raw !== 'object') throw new BaackMcpError('BAD_ARGUMENT', `tasks[${index}] isn't an object.`);
      const task = raw as Record<string, unknown>;
      const links = (task['links'] ?? {}) as Record<string, unknown>;
      return {
        urn: text(task['urn']),
        title: text(task['title']),
        description: text(task['description']),
        assignee: text(task['assignee']),
        priority: text(task['priority']),
        due: text(task['due']),
        status: text(task['status']),
        project: text(task['project']),
        stage: text(task['stage']),
        workflow: text(task['workflow']),
        linkPage: [...strings(task['linkPage']), ...strings(links['pages'])],
        linkPerson: [...strings(task['linkPerson']), ...strings(links['people'])],
        linkCompany: [...strings(task['linkCompany']), ...strings(links['companies'])],
        blockedBy: strings(task['blockedBy']),
        removeBlockedBy: strings(task['removeBlockedBy']),
        reason: text(task['reason']),
      };
    });
  }
  return [
    {
      urn: str(ctx, values, 'urn'),
      title: str(ctx, values, 'title'),
      description: str(ctx, values, 'description'),
      assignee: str(ctx, values, 'assignee'),
      priority: str(ctx, values, 'priority'),
      due: str(ctx, values, 'due'),
      status: str(ctx, values, 'status'),
      project: str(ctx, values, 'project'),
      stage: str(ctx, values, 'stage'),
      workflow: str(ctx, values, 'workflow'),
      linkPage: list(ctx, values, 'link-page'),
      linkPerson: list(ctx, values, 'link-person'),
      linkCompany: list(ctx, values, 'link-company'),
      blockedBy: list(ctx, values, 'blocked-by'),
      removeBlockedBy: list(ctx, values, 'remove-blocked-by'),
      reason: str(ctx, values, 'reason'),
    },
  ];
}

function upper<T extends string>(value: string | undefined, allowed: readonly T[], name: string): T | undefined {
  if (value === undefined || value === '') return undefined;
  const found = allowed.find((option) => option.toLowerCase() === value.toLowerCase());
  if (!found) throw new BaackMcpError('BAD_ARGUMENT', `${name} is one of ${allowed.join(', ')}: ${value}`);
  return found;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((urn) => b.includes(urn));

interface World {
  tasks: TaskRecord[];
  byUrn: Map<string, TaskRecord>;
  projects: ProjectRecord[];
  workflows: WorkflowRecord[];
  people: People;
  me: string | undefined;
}

async function planTask(ctx: ToolContext, input: TaskInput, world: World, warnings: string[], blocked: string[], state: unknown[]): Promise<PlannedTask> {
  const label = input.title ?? input.urn ?? 'a new task';
  let current: TaskRecord | undefined;
  if (input.urn) {
    current = world.byUrn.get(input.urn) ?? (await readTask(ctx, input.urn));
  } else {
    if (!input.title) throw new BaackMcpError('MISSING_ARGUMENT', 'A new task needs a title (or give --urn to change one).');
    const same = world.tasks.filter((task) => isOpen(task) && (task.title ?? '').trim().toLowerCase() === input.title!.trim().toLowerCase());
    if (same.length) {
      current = same[0]!;
      warnings.push(`An open task is already called "${input.title}" (${current.urn}): this plan changes that task rather than creating another. Change the title if a second task is meant.`);
    }
  }
  state.push(current ?? { new: input.title });

  const changes: Change[] = [];
  const fields: Record<string, unknown> = {};
  const set = (field: string, apiField: string, before: unknown, after: unknown, value: unknown, same: boolean) => {
    if (same) return;
    changes.push({ field, before, after });
    fields[apiField] = value;
  };

  if (input.title !== undefined) set('title', 'title', current?.title ?? null, input.title, input.title, current?.title === input.title);
  if (input.description !== undefined) set('description', 'description', current?.description ?? null, input.description, input.description, current?.description === input.description);

  // The API refuses a new task without a priority or a status.
  const priority = upper(input.priority, PRIORITIES, 'priority') ?? (current ? undefined : 'NONE');
  if (priority) set('priority', 'priority', current?.priority ?? null, priority, priority, current?.priority === priority);
  const status = upper(input.status, STATUSES, 'status') ?? (current ? undefined : 'PENDING');
  if (status) set('status', 'status', current?.status ?? null, status, status, current?.status === status);

  if (input.due !== undefined) {
    const due = input.due === '' || input.due.toLowerCase() === 'none' ? null : toApiTimestamp(input.due, 'due');
    if (due === null && !current) throw new BaackMcpError('MISSING_DUE', 'The API needs a due date on a new task: ask the person for one.');
    set('due', 'dueTimestamp', current?.dueTimestamp ?? null, due, due, (current?.dueTimestamp ?? null)?.slice(0, 19) === due);
  } else if (!current) {
    throw new BaackMcpError('MISSING_DUE', `The API needs a due date on a new task ("${label}"): ask the person for one, and give --due.`);
  }

  if (input.assignee !== undefined) {
    const none = input.assignee === '' || input.assignee.toLowerCase() === 'none';
    const urn = none ? null : await identityUrn(ctx, input.assignee);
    const before = await world.people.who(current?.assignee);
    const after = urn ? await world.people.who({ urn }) : null;
    if (urn && !after?.label && !(await world.people.read(urn))) blocked.push(`No identity ${urn} (assignee of "${label}").`);
    set('assignee', 'assignee', before, after, urn ? { urn } : null, (current?.assignee?.urn ?? null) === urn);
    if (urn && urn !== world.me && urn !== current?.assignee?.urn) {
      warnings.push(`"${label}" is assigned to ${after?.label ?? urn}. Assigning notifies no one: offer notify.`);
    }
  }

  if (input.project !== undefined) {
    const none = input.project === '' || input.project.toLowerCase() === 'none';
    const project = none ? null : await findProject(ctx, input.project, world.projects);
    const beforeProject = current?.project?.urn ? world.projects.find((p) => p.urn === current!.project!.urn) : undefined;
    set(
      'project',
      'project',
      current?.project?.urn ? { urn: current.project.urn, name: beforeProject?.name ?? null } : null,
      project ? { urn: project.urn, name: project.name ?? null } : null,
      project ? { urn: project.urn } : null,
      (current?.project?.urn ?? null) === (project?.urn ?? null),
    );
  }

  if (input.stage !== undefined) {
    const stages = stageIndex(world.workflows);
    const currentPlace = current?.workflowStage?.urn ? stages.get(current.workflowStage.urn) : undefined;
    const within = input.workflow ? world.workflows.find((w) => w.urn === input.workflow || (w.name ?? '').toLowerCase() === input.workflow!.toLowerCase()) : currentPlace?.workflow;
    if (input.workflow && !within) throw new BaackMcpError('WORKFLOW_NOT_FOUND', `No workflow is ${input.workflow}. list-workflows shows them.`);
    const none = input.stage === '' || input.stage.toLowerCase() === 'none';
    const place = none ? null : findStage(world.workflows, input.stage, within);
    const show = (p: typeof place | undefined) => (p ? { urn: p.stage.urn, name: p.stage.name ?? null, workflow: p.workflow.name ?? null } : null);
    set('stage', 'workflowStage', show(currentPlace) ?? (current?.workflowStage?.urn ? { urn: current.workflowStage.urn } : null), show(place), place ? { urn: place.stage.urn } : null, (current?.workflowStage?.urn ?? null) === (place?.stage.urn ?? null));
    if (place && currentPlace && currentPlace.workflow.urn !== place.workflow.urn) {
      warnings.push(`"${label}" moves from the workflow ${currentPlace.workflow.name} to ${place.workflow.name}.`);
    }
  }

  const addLinks = (field: string, apiField: string, adding: string[]) => {
    const before = urnsOf(current?.[apiField]);
    const after = [...new Set([...before, ...adding])];
    set(field, apiField, before, after, after.map((urn) => ({ urn })), sameList(before, after));
  };
  if (input.linkPage?.length) addLinks('pages', 'associatedEntities', (await pageUrns(ctx, input.linkPage)).map((p) => p.urn));
  if (input.linkPerson?.length) addLinks('people', 'associatedIdentities', input.linkPerson);
  if (input.linkCompany?.length) addLinks('companies', 'associatedCompanies', input.linkCompany);

  if (input.blockedBy?.length || input.removeBlockedBy?.length) {
    const before = urnsOf(current?.blockedBy);
    const removing = input.removeBlockedBy ?? [];
    for (const urn of removing) {
      if (!before.includes(urn)) warnings.push(`"${label}" isn't blocked by ${urn}: nothing to take off.`);
      const blocker = world.byUrn.get(urn);
      if (blocker && isOpen(blocker)) warnings.push(`Takes off an unfinished blocker: "${blocker.title}" (${blocker.status}).`);
    }
    const after = [...new Set([...before.filter((urn) => !removing.includes(urn)), ...(input.blockedBy ?? [])])];
    for (const urn of input.blockedBy ?? []) {
      if (current && urn === current.urn) blocked.push(`"${label}" can't block itself.`);
      else if (!world.byUrn.has(urn) && !(await readTask(ctx, urn).catch(() => null))) blocked.push(`No task ${urn} (a blocker of "${label}").`);
      else if (current && blocksTransitively(current.urn, urn, world.byUrn)) blocked.push(`${urn} already waits on "${label}": blocking on it would make a loop.`);
    }
    const show = (urns: string[]) => urns.map((urn) => ({ urn, title: world.byUrn.get(urn)?.title ?? null, status: world.byUrn.get(urn)?.status ?? null }));
    set('blockedBy', 'blockedBy', show(before), show(after), after.map((urn) => ({ urn })), sameList(before, after));
  }

  let reason: PlannedTask['reason'] = null;
  if (input.reason) {
    const already = current ? (await readTaskLog(ctx, current.urn)).some((entry) => entry.activity === 'COMMENT_ADDED' && entry.comment === input.reason) : false;
    reason = { text: input.reason, alreadySaved: already };
    if (current) state.push({ reasonSaved: already });
  }

  return {
    action: !current ? 'create' : changes.length ? 'update' : 'unchanged',
    urn: current?.urn ?? null,
    title: input.title ?? current?.title ?? null,
    changes,
    reason,
    fields,
  };
}

/** Whether `blocker` already waits on `taskUrn`, directly or through blockedBy chains. */
function blocksTransitively(taskUrn: string, blocker: string, byUrn: Map<string, TaskRecord>): boolean {
  const seen = new Set<string>();
  const queue = [blocker];
  while (queue.length) {
    const next = queue.shift()!;
    if (next === taskUrn) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...urnsOf(byUrn.get(next)?.blockedBy));
  }
  return false;
}

async function makePlan(ctx: ToolContext, values: Values) {
  const inputs = taskInputs(ctx, values);
  const [tasks, projects, workflows, me] = await Promise.all([allTasks(ctx), allProjects(ctx), allWorkflows(ctx), ctx.identity()]);
  const world: World = { tasks, byUrn: new Map(tasks.map((t) => [t.urn, t])), projects, workflows, people: new People(ctx), me };
  const warnings: string[] = [];
  const blocked: string[] = [];
  const state: unknown[] = [];
  const planned: PlannedTask[] = [];
  for (const input of inputs) planned.push(await planTask(ctx, input, world, warnings, blocked, state));
  const counts = {
    create: planned.filter((t) => t.action === 'create').length,
    update: planned.filter((t) => t.action === 'update').length,
    unchanged: planned.filter((t) => t.action === 'unchanged').length,
    comments: planned.filter((t) => t.reason && !t.reason.alreadySaved).length,
  };
  if (counts.create + counts.update > 1) warnings.push(`Changes ${counts.create + counts.update} tasks: a bulk change, so show this plan to the person before applying.`);
  const shown = planned.map(({ fields: _fields, ...task }) => task);
  const made = plan(ctx, 'save-task', inputs, { tasks: shown, counts }, state, { blocked, warnings });
  return { made, planned };
}

export const saveTask: Tool = {
  name: 'save-task',
  area: 'work',
  summary: 'Creates or updates tasks (one from options, many from --input {"tasks": [...]}), each field before and after, with a reason saved as a comment',
  write: true,
  options: {
    urn: { type: 'string', help: "The task to change. Without it, a new task" },
    title: { type: 'string', help: 'Title: the outcome, not the topic' },
    description: { type: 'string', help: 'Description' },
    assignee: { type: 'string', help: 'An identity URN, "me", or "none" to unassign' },
    priority: { type: 'string', help: PRIORITIES.join(', ') },
    due: { type: 'string', help: 'Due date (2026-12-31, 17:00 UTC) or date and time. Needed for a new task' },
    status: { type: 'string', help: STATUSES.join(', ') },
    project: { type: 'string', help: 'A project by URN or name, or "none"' },
    stage: { type: 'string', help: 'A workflow stage by URN or name, or "none"' },
    workflow: { type: 'string', help: 'The workflow a stage name is in, when several have it' },
    'link-page': { type: 'string', multiple: true, help: 'Link a page (path or URN)' },
    'link-person': { type: 'string', multiple: true, help: 'Link an identity (URN)' },
    'link-company': { type: 'string', multiple: true, help: 'Link a company (URN)' },
    'blocked-by': { type: 'string', multiple: true, help: 'Add a task (URN) this one waits on' },
    'remove-blocked-by': { type: 'string', multiple: true, help: 'Take a blocker (URN) off this task' },
    reason: { type: 'string', help: 'Why: saved as a comment on the task with the change' },
  },
  async run(ctx, values, apply) {
    const { made, planned } = await makePlan(ctx, values);
    if (!apply) return made;
    checked(made, apply);
    const owner = await ctx.company();
    const results = [];
    for (const task of planned) {
      let urn = task.urn;
      let stageRestored = false;
      let stageLost = false;
      if (task.action === 'create') {
        const body = {
          owner: { urn: owner },
          title: '',
          description: '',
          associatedEntities: [],
          associatedIdentities: [],
          associatedCompanies: [],
          associatedTasks: [],
          blockedBy: [],
          blocking: [],
          ...task.fields,
        };
        const created = await write(ctx, { tool: 'save-task', planId: apply, action: 'create', endpoint: Endpoint.TASK }, () => ctx.client.create<TaskRecord>(Endpoint.TASK, body));
        urn = created.urn;
      } else if (task.action === 'update') {
        const current = await readTask(ctx, task.urn!);
        await write(ctx, { tool: 'save-task', planId: apply, action: 'update', endpoint: Endpoint.TASK, urn: task.urn!, before: current }, () =>
          ctx.client.update<TaskRecord>(Endpoint.TASK, task.urn!, { ...current, ...task.fields }),
        );
        // The API clears a task's stage on any update that doesn't move it to another, so put it back.
        const stage = 'workflowStage' in task.fields ? (task.fields['workflowStage'] as Ref | null) : current.workflowStage;
        if (stage?.urn) {
          const saved = await readTask(ctx, task.urn!);
          if (!saved.workflowStage?.urn) {
            await write(ctx, { tool: 'save-task', planId: apply, action: 'update', endpoint: Endpoint.TASK, urn: task.urn!, before: saved }, () =>
              ctx.client.update<TaskRecord>(Endpoint.TASK, task.urn!, { ...saved, workflowStage: { urn: stage.urn } }),
            );
            stageRestored = (await readTask(ctx, task.urn!)).workflowStage?.urn === stage.urn;
            stageLost = !stageRestored;
          }
        }
      }
      let comment: string | null = null;
      let commentNotShown: string | null = null;
      if (task.reason && !task.reason.alreadySaved && urn) {
        const me = await ctx.identity();
        const saved = await write(ctx, { tool: 'save-task', planId: apply, action: 'create', endpoint: Endpoint.TASK_LOG }, () =>
          ctx.client.create<{ urn: string }>(Endpoint.TASK_LOG, { task: { urn }, activity: 'COMMENT_ADDED', comment: task.reason!.text, ...(me ? { identity: { urn: me } } : {}) }),
        );
        commentNotShown = await commentMissing(ctx, urn, saved.urn);
        if (!commentNotShown) comment = saved.urn;
      }
      const after = urn ? await readTask(ctx, urn) : undefined;
      const notApplied = Object.entries(task.fields)
        .filter(([field, value]) => after && !sameValue(after[field], value))
        .map(([field]) => field);
      if (stageLost && !notApplied.includes('workflowStage')) notApplied.push('workflowStage');
      results.push({
        action: task.action,
        urn,
        title: after?.title ?? task.title,
        changes: task.changes,
        ...(comment ? { comment } : task.reason?.alreadySaved ? { comment: 'already saved' } : {}),
        ...(commentNotShown ? { commentNotShown } : {}),
        ...(stageRestored ? { stageRestored } : {}),
        ...(notApplied.length ? { notApplied, note: 'The API answered without these changes: check them in Baack.' } : {}),
      });
    }
    return { applied: true, planId: apply, tasks: results };
  },
};

function sameValue(stored: unknown, wanted: unknown): boolean {
  if (wanted === null) return stored === null || stored === undefined;
  if (Array.isArray(wanted)) return sameList(urnsOf(stored), urnsOf(wanted));
  if (typeof wanted === 'object') return (stored as { urn?: string } | null)?.urn === (wanted as { urn: string }).urn;
  if (typeof wanted === 'string' && typeof stored === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(wanted)) return stored.slice(0, 19) === wanted.slice(0, 19);
  return stored === wanted;
}
