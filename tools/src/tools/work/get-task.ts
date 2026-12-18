/** `baack work get-task`: one task with its log (comments and changes), what blocks it and what it blocks, and its workflow. */

import { need } from '../support.ts';
import type { Tool } from '../types.ts';
import {
  People,
  allTasks,
  allWorkflows,
  blocks,
  isOpen,
  readTask,
  readTaskLog,
  stageIndex,
  stagesInOrder,
  summariseLog,
  summariseTask,
  urnsOf,
  type TaskRecord,
} from './common.ts';
import { Endpoint } from '@baack-software/baack-ts-client';

export const getTask: Tool = {
  name: 'get-task',
  area: 'work',
  summary: "One task with its comments and changes, what blocks it and what it blocks, and its workflow's stages",
  write: false,
  options: {
    urn: { type: 'string', help: "The task's URN" },
  },
  async run(ctx, values) {
    const urn = need(ctx, values, 'urn');
    const now = ctx.now();
    const [task, log, tasks, workflows] = await Promise.all([readTask(ctx, urn), readTaskLog(ctx, urn), allTasks(ctx), allWorkflows(ctx)]);
    const people = new People(ctx);
    const stages = stageIndex(workflows);
    const project = task.project?.urn ? await ctx.client.read<{ urn: string; name?: string }>(Endpoint.PROJECT, task.project.urn).catch(() => null) : null;
    const summary = await summariseTask(task, now, { people, stages, projects: project ? new Map([[project.urn, project]]) : new Map() });

    const byUrn = new Map(tasks.map((t) => [t.urn, t]));
    const related = async (urns: string[]) => {
      const out = [];
      for (const other of urns) {
        const record: TaskRecord | null = byUrn.get(other) ?? (await readTask(ctx, other).catch(() => null));
        out.push({
          urn: other,
          title: record?.title ?? null,
          status: record?.status ?? null,
          open: record ? isOpen(record) : null,
          assignee: record ? await people.who(record.assignee) : null,
          due: record?.dueTimestamp ?? null,
        });
      }
      return out;
    };

    const place = task.workflowStage?.urn ? stages.get(task.workflowStage.urn) : undefined;
    const entries = [];
    for (const entry of log) entries.push(await summariseLog(entry, people));
    const comments = entries.filter((entry) => entry.activity === 'COMMENT_ADDED');
    return {
      task: {
        ...summary,
        description: task.description ?? null,
        created: task.createdTimestamp ?? null,
        updated: task.updatedTimestamp ?? null,
        blockedBy: await related(summary.blockedBy),
        blocking: await related(blocks(urn, summary.blocking, tasks)),
        ...(urnsOf(task.associatedTasks).length ? { linkedTasks: await related(urnsOf(task.associatedTasks)) } : {}),
      },
      workflow: place
        ? {
            urn: place.workflow.urn,
            name: place.workflow.name ?? null,
            stages: stagesInOrder(place.workflow).map((stage) => ({ urn: stage.urn, name: stage.name ?? null, order: stage.order ?? null, current: stage.urn === place.stage.urn })),
          }
        : null,
      comments,
      log: entries,
    };
  },
};
