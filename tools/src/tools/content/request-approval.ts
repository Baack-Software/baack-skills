/**
 * request-approval: creates a review task for a publisher, linked to the page, whose description is the handover the
 * caller gives and then what is waiting on the page (unpublished, or each item's draft and when it was saved). The task
 * names the publisher as assignee; assigning notifies no one. An open task with the same title already linked to the
 * page is reported instead of a second one, so a rerun creates nothing.
 */

import { Endpoint, type Identity, type Task } from '@baack-software/baack-ts-client';
import { parseEntityName, readEntity } from '../../core/entities.ts';
import { describeError } from '../../core/errors.ts';
import { headerOf } from '../../core/publish.ts';
import { fingerprint, readEntityState } from '../../core/state.ts';
import { checked, identitySummary, need, oneOf, plan, recordsOf, ref, str, timestamp, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { PAGE_OPTIONS, pageLocator } from './shared.ts';

const PRIORITIES = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
const OPEN = new Set(['UNDEFINED', 'PENDING', 'IN_PROGRESS', 'BLOCKED', undefined, null, '']);

export const requestApprovalTool: Tool = {
  name: 'request-approval',
  area: 'content',
  summary: 'Creates a review task for a publisher, linked to the page, summarising what is waiting.',
  options: {
    ...PAGE_OPTIONS,
    assignee: { type: 'string', help: 'The publisher\'s identity URN, as the person named them.' },
    due: { type: 'string', help: 'When by: 2026-12-31, or a date and time (UTC).' },
    title: { type: 'string', help: 'Default: Review and publish: <path> (<language>).' },
    description: { type: 'string', help: 'The handover: what the page is for, sources, open questions.' },
    priority: { type: 'string', help: 'NONE, LOW, MEDIUM, HIGH or CRITICAL.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const entity = await readEntity(ctx.client, pageLocator(ctx, values));
    const state = await readEntityState(ctx.client, entity.urn);
    const path = parseEntityName(entity.name).path ?? entity.name;
    const assignee = need(ctx, values, 'assignee');
    const due = timestamp(ctx, values, 'due');
    // The API refuses a new task without a priority.
    const priority = oneOf(ctx, values, 'priority', PRIORITIES) ?? 'NONE';
    const title = str(ctx, values, 'title') ?? `Review and publish: ${path} (${entity.language}${entity.variant ? `, ${entity.variant}` : ''})`;
    const blocked: string[] = [];
    const warnings: string[] = [];
    if (!due) blocked.push('Give --due: the API needs a due date on a task. Ask the person when the review is needed by.');

    let publisher: Record<string, unknown> | null = null;
    try {
      publisher = identitySummary(await ctx.client.read<Identity>(Endpoint.IDENTITY, assignee));
    } catch (error) {
      blocked.push(`The assignee ${assignee} couldn't be read (${describeError(error).message}): give a person's identity URN.`);
    }

    // What's waiting, for the publisher.
    const drafts = [...state.items.values()].filter((item) => item.hasDraft);
    const waiting =
      entity.status === 'DRAFT_UNPUBLISHED'
        ? [`The page is unpublished, with ${state.items.size} items: publishing it puts it live.`]
        : drafts.length
          ? [`Drafts waiting (publishing the page takes them all live):`, ...drafts.map((item) => `- ${item.key}, saved ${item.latest.createdTimestamp ?? 'at an unknown time'}`)]
          : ['Nothing is waiting on the page: it is published and has no drafts.'];
    if (entity.status !== 'DRAFT_UNPUBLISHED' && !drafts.length) warnings.push('The page has nothing waiting to publish: check this is the page meant.');
    const given = str(ctx, values, 'description');
    const description = [given, `Page: ${path} (${entity.language}${entity.variant ? `, ${entity.variant}` : ''}), ${entity.status}.`, ...waiting]
      .filter(Boolean)
      .join('\n');

    // A task like this already open: nothing to create.
    const tasks = await recordsOf<Task>(ctx, 'TASK', Endpoint.TASK, { contextEntityUrns: [entity.urn] });
    const existing = tasks.find(
      (task) => task.title === title && OPEN.has(task.status as string) && (task.associatedEntities ?? []).some((linked) => linked?.urn === entity.urn),
    );
    if (existing) warnings.push(`An open task with this title is already linked to the page (${existing.urn}): nothing is created. Comment on it instead (work comment-on-task).`);

    const task = {
      title,
      description,
      assignee: publisher ? { urn: assignee, label: publisher['label'] ?? null } : { urn: assignee },
      dueTimestamp: due ?? null,
      priority,
      status: 'PENDING',
      linkedPage: { urn: entity.urn, path, language: entity.language, variant: entity.variant ?? '' },
    };
    const made = plan(
      ctx,
      'request-approval',
      { page: entity.urn, assignee, due, title, description, priority },
      { page: headerOf(entity), task: existing ? null : task, ...(existing ? { existing: { urn: existing.urn, title: existing.title, status: existing.status } } : {}) },
      [fingerprint(state), existing?.urn ?? null],
      { blocked, warnings: [...warnings, 'Assigning the task notifies no one: offer an inbox message (work notify).'] },
    );
    if (!apply) return made;
    checked(made, apply);
    if (existing) return { applied: false, reason: 'An open task with this title is already linked to the page.', task: { urn: existing.urn, title: existing.title } };

    const owner = await ctx.company();
    const body = {
      owner: ref(owner),
      title,
      description,
      dueTimestamp: due,
      assignee: ref(assignee),
      status: 'PENDING',
      priority,
      associatedEntities: [ref(entity.urn)],
      associatedIdentities: [],
      associatedCompanies: [],
      associatedTasks: [],
      blockedBy: [],
      blocking: [],
    };
    const created = await write(ctx, { tool: 'request-approval', planId: made.planId, action: 'create', endpoint: Endpoint.TASK }, () =>
      ctx.client.create<Task>(Endpoint.TASK, body),
    );
    const after = await ctx.client.read<Task>(Endpoint.TASK, created.urn);
    return {
      applied: true,
      task: {
        urn: after.urn,
        title: after.title,
        assignee: after.assignee?.urn ?? null,
        dueTimestamp: after.dueTimestamp ?? null,
        status: after.status ?? null,
        linkedPages: (after.associatedEntities ?? []).map((linked) => linked.urn),
      },
      note: 'The page stays as it is until the publisher publishes it in Baack.',
    };
  },
};
