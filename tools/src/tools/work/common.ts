/**
 * What the work tools share: task values, reading tasks, task logs, projects, workflows and identities, resolving
 * what people type (a project's name, a stage's name, `me`, a page's path) to URNs, and the summaries tools answer.
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { pathOf } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { isUrn } from '../../core/urn.ts';
import { recordsOf, searchRecords } from '../support.ts';
import type { ToolContext } from '../types.ts';

export const PRIORITIES = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const STATUSES = ['UNDEFINED', 'PENDING', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CLOSED'] as const;
export const OPEN_STATUSES: readonly string[] = ['UNDEFINED', 'PENDING', 'IN_PROGRESS', 'BLOCKED'];

export type Ref = { urn: string; [key: string]: unknown };

export interface TaskRecord {
  urn: string;
  title?: string;
  description?: string;
  status?: string;
  priority?: string;
  dueTimestamp?: string | null;
  assignee?: Ref | null;
  project?: Ref | null;
  workflowStage?: Ref | null;
  blockedBy?: Ref[];
  blocking?: Ref[];
  associatedEntities?: Ref[];
  associatedIdentities?: Ref[];
  associatedCompanies?: Ref[];
  associatedTasks?: Ref[];
  createdTimestamp?: string;
  updatedTimestamp?: string;
  [key: string]: unknown;
}

export interface StageRecord {
  urn: string;
  name?: string;
  order?: number;
}

export interface WorkflowRecord {
  urn: string;
  name?: string;
  stages?: StageRecord[];
  [key: string]: unknown;
}

export interface ProjectRecord {
  urn: string;
  name?: string;
  dueTimestamp?: string | null;
  [key: string]: unknown;
}

export interface TaskLogRecord {
  urn: string;
  task?: Ref;
  activity?: string;
  subject?: { urn?: string; type?: string } | null;
  identity?: Ref | null;
  comment?: string | null;
  replyTo?: Ref | null;
  createdTimestamp?: string;
  sortOrder?: number;
}

export function isOpen(task: { status?: string | undefined }): boolean {
  return OPEN_STATUSES.includes(task.status ?? 'UNDEFINED');
}

/** A task is overdue when it's open and its due time has passed. */
export function isOverdue(task: TaskRecord, now: Date): boolean {
  return isOpen(task) && !!task.dueTimestamp && apiTime(task.dueTimestamp) < now.getTime();
}

/** The API's timestamps are UTC without a zone. */
export function apiTime(value: string): number {
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`).getTime();
}

export function urnsOf(refs: unknown): string[] {
  return Array.isArray(refs) ? refs.map((ref) => (ref as Ref | null)?.urn).filter((urn): urn is string => typeof urn === 'string') : [];
}

// --- reading -----------------------------------------------------------------------------------------------------------

export function allTasks(ctx: ToolContext, contextEntityUrns?: string[]): Promise<TaskRecord[]> {
  return recordsOf<TaskRecord>(ctx, 'TASK', Endpoint.TASK, contextEntityUrns?.length ? { contextEntityUrns } : {});
}

export function allProjects(ctx: ToolContext): Promise<ProjectRecord[]> {
  return recordsOf<ProjectRecord>(ctx, 'PROJECT', Endpoint.PROJECT);
}

export function allWorkflows(ctx: ToolContext): Promise<WorkflowRecord[]> {
  return recordsOf<WorkflowRecord>(ctx, 'WORKFLOW', Endpoint.WORKFLOW);
}

export interface DealRecord {
  urn: string;
  title?: string;
  outcome?: string;
  workflowStage?: Ref | null;
  assignee?: Ref | null;
}

export function allDeals(ctx: ToolContext): Promise<DealRecord[]> {
  return recordsOf<DealRecord>(ctx, 'DEAL', Endpoint.DEAL);
}

export async function readTask(ctx: ToolContext, urn: string): Promise<TaskRecord> {
  if (!isUrn(urn)) throw new BaackMcpError('BAD_ARGUMENT', `A task is given by its URN (from list-tasks): ${urn}`);
  return ctx.client.read<TaskRecord>(Endpoint.TASK, urn);
}

/** A task's log, oldest first. The answer's shape is unconfirmed, so any array in it is read. */
export async function readTaskLog(ctx: ToolContext, taskUrn: string): Promise<TaskLogRecord[]> {
  const answer = await ctx.client.read<unknown>(Endpoint.TASK_LOGS, taskUrn);
  let entries: unknown[] = [];
  if (Array.isArray(answer)) entries = answer;
  else if (answer && typeof answer === 'object') {
    for (const value of Object.values(answer as Record<string, unknown>)) {
      if (Array.isArray(value)) {
        entries = value;
        break;
      }
    }
  }
  const logs = entries.filter((entry): entry is TaskLogRecord => !!entry && typeof entry === 'object' && typeof (entry as TaskLogRecord).urn === 'string');
  return logs.sort((a, b) => (a.createdTimestamp ?? '').localeCompare(b.createdTimestamp ?? '') || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/**
 * Why a comment just saved isn't on its task, or null when it is. The API was seen to save comments without their task
 * (December 2026), answering as if all was well.
 */
export async function commentMissing(ctx: ToolContext, taskUrn: string, commentUrn: string): Promise<string | null> {
  if ((await readTaskLog(ctx, taskUrn)).some((entry) => entry.urn === commentUrn)) return null;
  return `The API saved the comment (${commentUrn}) but it isn't in the task's log, so no one will see it. Don't apply it again: tell the person, and give them the text to add in Baack.`;
}

/** Reads identities' labels once per run. */
export class People {
  private readonly cache = new Map<string, Promise<Record<string, unknown> | null>>();
  private readonly ctx: ToolContext;

  constructor(ctx: ToolContext) {
    this.ctx = ctx;
  }

  read(urn: string): Promise<Record<string, unknown> | null> {
    let found = this.cache.get(urn);
    if (!found) {
      found = this.ctx.client.read<Record<string, unknown>>(Endpoint.IDENTITY, urn).catch(() => null);
      this.cache.set(urn, found);
    }
    return found;
  }

  /** `{ urn, label }`: the label from the identity's label or first name, null if it can't be read. */
  async who(ref: unknown): Promise<{ urn: string; label: string | null } | null> {
    const urn = (ref as Ref | null | undefined)?.urn;
    if (!urn) return null;
    const given = (ref as { label?: string | null }).label;
    if (given) return { urn, label: given };
    const identity = await this.read(urn);
    return { urn, label: labelOf(identity) };
  }
}

export function labelOf(identity: unknown): string | null {
  if (!identity || typeof identity !== 'object') return null;
  const value = identity as { label?: string | null; persons?: { names?: { givenName?: string; familyName?: string | null }[] }[] };
  if (value.label) return value.label;
  const name = (value.persons ?? []).flatMap((person) => person.names ?? [])[0];
  return name ? [name.givenName, name.familyName].filter(Boolean).join(' ') : null;
}

// --- resolving what people type --------------------------------------------------------------------------------------

/** An identity URN, or `me` for the token's identity. */
export async function identityUrn(ctx: ToolContext, value: string, option = 'assignee'): Promise<string> {
  if (value.toLowerCase() === 'me') {
    const me = await ctx.identity();
    if (!me) throw new BaackMcpError('NO_IDENTITY', `The API names no identity for this token, so --${option} me can't be used: give an identity URN.`);
    return me;
  }
  if (!isUrn(value)) throw new BaackMcpError('BAD_ARGUMENT', `--${option} is an identity URN or "me": ${value}`);
  return value;
}

/** A project by URN or by name (case ignored). */
export async function findProject(ctx: ToolContext, value: string, projects?: ProjectRecord[]): Promise<ProjectRecord> {
  const all = projects ?? (await allProjects(ctx));
  const found = isUrn(value) ? all.filter((p) => p.urn === value) : all.filter((p) => (p.name ?? '').toLowerCase() === value.toLowerCase());
  if (found.length === 1) return found[0]!;
  if (found.length > 1) {
    throw new BaackMcpError('AMBIGUOUS_PROJECT', `${found.length} projects are called ${value}: give one by URN.`, { projects: found.map((p) => ({ urn: p.urn, name: p.name })) });
  }
  if (isUrn(value)) return ctx.client.read<ProjectRecord>(Endpoint.PROJECT, value);
  throw new BaackMcpError('PROJECT_NOT_FOUND', `No project is called ${value}. list-projects shows them; save-project makes one.`);
}

/** A workflow by URN or name. */
export function findWorkflow(workflows: WorkflowRecord[], value: string): WorkflowRecord {
  const found = workflows.filter((w) => w.urn === value || (w.name ?? '').toLowerCase() === value.toLowerCase());
  if (found.length === 1) return found[0]!;
  if (found.length > 1) {
    throw new BaackMcpError('AMBIGUOUS_WORKFLOW', `${found.length} workflows are called ${value}: give one by URN.`, { workflows: found.map((w) => ({ urn: w.urn, name: w.name })) });
  }
  throw new BaackMcpError('WORKFLOW_NOT_FOUND', `No workflow is ${value}. list-workflows shows them.`);
}

export interface StagePlace {
  workflow: WorkflowRecord;
  stage: StageRecord;
}

/** Every stage by URN, with its workflow. */
export function stageIndex(workflows: WorkflowRecord[]): Map<string, StagePlace> {
  const index = new Map<string, StagePlace>();
  for (const workflow of workflows) for (const stage of workflow.stages ?? []) if (stage.urn) index.set(stage.urn, { workflow, stage });
  return index;
}

/**
 * A stage by URN, or by name: within the workflow given, else the task's current workflow, else the only workflow
 * with a stage of that name.
 */
export function findStage(workflows: WorkflowRecord[], value: string, within?: WorkflowRecord): StagePlace {
  const index = stageIndex(workflows);
  if (isUrn(value)) {
    const place = index.get(value);
    if (!place) throw new BaackMcpError('STAGE_NOT_FOUND', `No workflow has the stage ${value}. list-workflows shows them.`);
    return place;
  }
  const named = [...index.values()].filter((place) => (place.stage.name ?? '').toLowerCase() === value.toLowerCase());
  const inWorkflow = within ? named.filter((place) => place.workflow.urn === within.urn) : [];
  if (inWorkflow.length === 1) return inWorkflow[0]!;
  if (named.length === 1) return named[0]!;
  if (named.length > 1) {
    throw new BaackMcpError('AMBIGUOUS_STAGE', `${named.length} workflows have a stage called ${value}: give --workflow, or the stage's URN.`, {
      stages: named.map((place) => ({ urn: place.stage.urn, workflow: place.workflow.name ?? place.workflow.urn })),
    });
  }
  throw new BaackMcpError('STAGE_NOT_FOUND', `No workflow has a stage called ${value}${within ? ` (${within.name})` : ''}. list-workflows shows them.`);
}

export function stagesInOrder(workflow: WorkflowRecord): StageRecord[] {
  return [...(workflow.stages ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Pages by URN, or by path (every language and variant at that path). */
export async function pageUrns(ctx: ToolContext, values: string[]): Promise<{ urn: string; path: string | null; language: string | null }[]> {
  if (!values.length) return [];
  const byPath = values.filter((value) => !isUrn(value));
  const entities = byPath.length ? ((await searchRecords(ctx, ['ENTITY'])).map((item) => item.item as Entity | undefined).filter(Boolean) as Entity[]) : [];
  const pages: { urn: string; path: string | null; language: string | null }[] = [];
  for (const value of values) {
    if (isUrn(value)) {
      const entity = entities.find((e) => e.urn === value);
      pages.push({ urn: value, path: entity ? (pathOf(entity.name) ?? null) : null, language: entity?.language ?? null });
      continue;
    }
    const path = `/${value.trim().replace(/^\/+|\/+$/g, '')}`;
    const found = entities.filter((entity) => pathOf(entity.name ?? '') === path);
    if (!found.length) throw new BaackMcpError('PAGE_NOT_FOUND', `No page is at ${path}. list-pages shows them.`);
    for (const entity of found) pages.push({ urn: entity.urn, path, language: entity.language ?? null });
  }
  return pages;
}

// --- summaries -------------------------------------------------------------------------------------------------------

export interface TaskSummary {
  urn: string;
  title: string | null;
  status: string;
  priority: string;
  due: string | null;
  overdue: boolean;
  assignee: { urn: string; label: string | null } | null;
  project: { urn: string; name: string | null } | null;
  stage: { urn: string; name: string | null; workflow: string | null } | null;
  blockedBy: string[];
  blocking: string[];
  links: { pages: string[]; people: string[]; companies: string[]; tasks: string[] };
}

/** A task as list-tasks answers it. Names come from the lookups given, so a list reads few records. */
export async function summariseTask(
  task: TaskRecord,
  now: Date,
  lookups: { people: People; projects?: Map<string, ProjectRecord>; stages?: Map<string, StagePlace> },
): Promise<TaskSummary> {
  const projectUrn = task.project?.urn;
  const stageUrn = task.workflowStage?.urn;
  const place = stageUrn ? lookups.stages?.get(stageUrn) : undefined;
  return {
    urn: task.urn,
    title: task.title ?? null,
    status: task.status ?? 'UNDEFINED',
    priority: task.priority ?? 'NONE',
    due: task.dueTimestamp ?? null,
    overdue: isOverdue(task, now),
    assignee: await lookups.people.who(task.assignee),
    project: projectUrn ? { urn: projectUrn, name: lookups.projects?.get(projectUrn)?.name ?? (task.project?.['name'] as string | undefined) ?? null } : null,
    stage: stageUrn ? { urn: stageUrn, name: place?.stage.name ?? (task.workflowStage?.['name'] as string | undefined) ?? null, workflow: place?.workflow.name ?? null } : null,
    blockedBy: urnsOf(task.blockedBy),
    blocking: urnsOf(task.blocking),
    links: {
      pages: urnsOf(task.associatedEntities),
      people: urnsOf(task.associatedIdentities),
      companies: urnsOf(task.associatedCompanies),
      tasks: urnsOf(task.associatedTasks),
    },
  };
}

/** One task log entry, as people read it. */
export async function summariseLog(entry: TaskLogRecord, people: People) {
  return {
    urn: entry.urn,
    at: entry.createdTimestamp ?? null,
    activity: entry.activity ?? null,
    by: await people.who(entry.identity),
    ...(entry.comment ? { comment: entry.comment } : {}),
    ...(entry.replyTo?.urn ? { replyTo: entry.replyTo.urn } : {}),
    ...(entry.subject?.urn ? { subject: { urn: entry.subject.urn, type: entry.subject.type ?? null } } : {}),
  };
}

/** What a task blocks: its own `blocking` list and every task that lists it in `blockedBy`. */
export function blocks(taskUrn: string, blocking: string[], tasks: TaskRecord[]): string[] {
  const found = new Set(blocking);
  for (const task of tasks) if (urnsOf(task.blockedBy).includes(taskUrn)) found.add(task.urn);
  return [...found];
}
