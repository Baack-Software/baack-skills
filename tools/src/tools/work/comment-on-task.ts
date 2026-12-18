/** `baack work comment-on-task`: a comment on a task (a task log entry), or a reply to one of its log entries. */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, need, plan, str, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { People, commentMissing, readTask, readTaskLog } from './common.ts';

export const commentOnTask: Tool = {
  name: 'comment-on-task',
  area: 'work',
  summary: 'Adds a comment to a task, or a reply to one of its log entries',
  write: true,
  options: {
    urn: { type: 'string', help: "The task's URN" },
    text: { type: 'string', help: 'The comment' },
    'reply-to': { type: 'string', help: 'A log entry of the task (URN, from get-task) to reply to' },
  },
  async run(ctx, values, apply) {
    const urn = need(ctx, values, 'urn');
    const text = need(ctx, values, 'text').trim();
    if (!text) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --text.');
    const replyTo = str(ctx, values, 'reply-to');
    const [task, log, me] = await Promise.all([readTask(ctx, urn), readTaskLog(ctx, urn), ctx.identity()]);
    const people = new People(ctx);
    const blocked: string[] = [];
    const warnings: string[] = [];
    let replyingTo: Record<string, unknown> | null = null;
    if (replyTo) {
      const entry = log.find((e) => e.urn === replyTo);
      if (!entry) blocked.push(`${replyTo} isn't in this task's log: get-task lists its entries.`);
      else replyingTo = { urn: entry.urn, activity: entry.activity ?? null, by: await people.who(entry.identity), comment: entry.comment ?? null };
    }
    const already = log.find((e) => e.activity === 'COMMENT_ADDED' && e.comment === text && (e.replyTo?.urn ?? null) === (replyTo ?? null));
    if (already) warnings.push(`This comment is already on the task (${already.urn}): apply adds nothing.`);
    const made = plan(
      ctx,
      'comment-on-task',
      { urn, text, replyTo },
      { task: { urn, title: task.title ?? null }, comment: text, replyTo: replyingTo, alreadySaved: already?.urn ?? null },
      { log: log.map((e) => e.urn) },
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    if (already) return { applied: true, planId: apply, task: urn, comment: already.urn, alreadySaved: true };
    const saved = await write(ctx, { tool: 'comment-on-task', planId: apply, action: 'create', endpoint: Endpoint.TASK_LOG }, () =>
      ctx.client.create<{ urn: string }>(Endpoint.TASK_LOG, {
        task: { urn },
        activity: 'COMMENT_ADDED',
        comment: text,
        ...(replyTo ? { replyTo: { urn: replyTo } } : {}),
        ...(me ? { identity: { urn: me } } : {}),
      }),
    );
    const missing = await commentMissing(ctx, urn, saved.urn);
    if (missing) return { applied: false, planId: apply, task: urn, commentNotShown: missing };
    return { applied: true, planId: apply, task: urn, comment: saved.urn };
  },
};
