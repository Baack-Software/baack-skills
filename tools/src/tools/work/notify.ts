/**
 * `baack work notify`: leaves a message in people's Baack notification inboxes. Assigning a task notifies no one, so
 * this is how someone is told.
 *
 * A message is a post on a message thread linked to the task or page it's about (purpose `TASK_DISCUSSION` or
 * `ENTITY_DISCUSSION`; `GENERAL` when it's about neither), and a notification for each recipient. A thread needs a
 * group, so the thread is in the company's internal notifications group, "Team notifications", created with no members
 * when it doesn't exist: the API notifies a group's subscribed members of each post by itself, and an empty group
 * means only the recipients named are told. The plan shows the recipients and the exact text.
 *
 * Planned again after an apply that stopped part way, it reuses the group and thread, doesn't post the same text twice,
 * and leaves out recipients already notified of that post.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, flag, list, need, plan, str, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { Team, allGroups, memberships, outsideMembers, postsInOrder, threadsOf, type GroupRecord, type ThreadRecord } from '../community/common.ts';
import { identityUrn, pageUrns, readTask, urnsOf } from './common.ts';

export const NOTIFICATION_GROUP = 'Team notifications';

interface Notification {
  urn: string;
  identity?: { urn: string };
  messageThread?: { urn: string };
  notificationCount?: number;
  createdTimestamp?: string;
  updatedTimestamp?: string;
}

export async function inboxOf(ctx: Parameters<Tool['run']>[0], identity: string): Promise<Notification[]> {
  const inbox = await ctx.client.read<{ notifications?: Notification[] }>(Endpoint.IDENTITY_NOTIFICATION_INBOX, identity);
  return Array.isArray(inbox?.notifications) ? inbox.notifications : [];
}

export const notify: Tool = {
  name: 'notify',
  area: 'work',
  summary: "Leaves a message in people's Baack notification inboxes, on a thread linked to a task or page; the plan shows who and the exact text",
  write: true,
  options: {
    recipient: { type: 'string', multiple: true, help: 'Who to tell: an identity URN, or "me" (repeat)' },
    text: { type: 'string', help: 'The exact message' },
    task: { type: 'string', multiple: true, help: 'The task it is about (URN); one' },
    page: { type: 'string', help: 'The page it is about (path or URN), instead of a task' },
    'confirm-outward': { type: 'boolean', help: 'At apply: confirms a message to someone outside the team' },
  },
  async run(ctx, values, apply) {
    const text = need(ctx, values, 'text').trim();
    const recipientValues = list(ctx, values, 'recipient');
    if (!recipientValues.length) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --recipient (an identity URN, or "me").');
    const taskUrns = list(ctx, values, 'task');
    if (taskUrns.length > 1) throw new BaackMcpError('BAD_ARGUMENT', 'notify is about one task: give one --task (one message per person, not one per task).');
    const pageValue = str(ctx, values, 'page');
    if (taskUrns.length && pageValue) throw new BaackMcpError('BAD_ARGUMENT', 'Give --task or --page, not both.');
    const me = await ctx.identity();
    if (!me) throw new BaackMcpError('NO_IDENTITY', "The API names no identity for this token, and a post needs an author: the token's API client needs an identity.");

    const team = new Team(ctx);
    const recipients = [];
    for (const value of [...new Set(recipientValues)]) {
      const urn = await identityUrn(ctx, value, 'recipient');
      const identity = await team.people.read(urn);
      if (!identity) throw new BaackMcpError('NOT_FOUND', `No identity ${urn} (a --recipient).`);
      recipients.push({ urn, label: (await team.people.who({ urn }))?.label ?? null, team: await team.isTeam(urn) });
    }

    const task = taskUrns[0] ? await readTask(ctx, taskUrns[0]) : undefined;
    const pages = pageValue ? await pageUrns(ctx, [pageValue]) : [];
    const about = task
      ? { purpose: 'TASK_DISCUSSION', name: `Task: ${task.title ?? task.urn}`, link: { tasks: [{ urn: task.urn }] }, matches: (t: ThreadRecord) => urnsOf(t.tasks).includes(task.urn) }
      : pages.length
        ? {
            purpose: 'ENTITY_DISCUSSION',
            name: `Page: ${pages[0]!.path ?? pages[0]!.urn}`,
            link: { entities: pages.map((p) => ({ urn: p.urn })) },
            matches: (t: ThreadRecord) => urnsOf(t.entities).some((urn) => pages.some((p) => p.urn === urn)),
          }
        : { purpose: 'GENERAL', name: 'Notifications', link: {}, matches: (t: ThreadRecord) => t.purpose === 'GENERAL' && !urnsOf(t.tasks).length && !urnsOf(t.entities).length };

    const warnings: string[] = [];
    const blocked: string[] = [];
    const groups = (await allGroups(ctx)).filter((g) => (g.name ?? '') === NOTIFICATION_GROUP);
    const group: GroupRecord | undefined = groups[0];
    let thread: ThreadRecord | undefined;
    if (group) {
      const outside = await outsideMembers(team, await memberships(ctx, group.urn));
      if (outside.length) {
        blocked.push(`The group "${NOTIFICATION_GROUP}" has members outside the team (${outside.map((o) => o.label ?? o.urn).join(', ')}), who would be told of every post: a person should check it in Baack.`);
      }
      thread = (await threadsOf(ctx, [group])).map((t) => t.thread).find((t) => t.purpose === about.purpose && about.matches(t));
    } else {
      warnings.push(`Creates the group "${NOTIFICATION_GROUP}", the company's internal group for notifications: it has no members, so its posts notify only the recipients named.`);
    }
    const outsiders = recipients.filter((r) => !r.team);
    if (outsiders.length) {
      warnings.push(`OUTSIDE THE TEAM: ${outsiders.map((r) => r.label ?? r.urn).join(', ')} ${outsiders.length === 1 ? 'is' : 'are'} not on the team. Apply needs --confirm-outward.`);
    }

    const posted = thread ? postsInOrder(thread).find((p) => p.authorIdentity?.urn === me && (p.content ?? '').trim() === text) : undefined;
    const notifications = [];
    for (const recipient of recipients) {
      const existing = thread ? (await inboxOf(ctx, recipient.urn)).find((n) => n.messageThread?.urn === thread!.urn) : undefined;
      const since = existing ? (existing.updatedTimestamp ?? existing.createdTimestamp ?? '') : '';
      const already = !!posted && !!existing && since >= (posted.createdTimestamp ?? '');
      notifications.push({ recipient: recipient.urn, action: already ? 'already notified' : existing ? 'update' : 'create', existing: existing?.urn ?? null, count: existing?.notificationCount ?? 0 });
    }

    const made = plan(
      ctx,
      'notify',
      { recipients: recipients.map((r) => r.urn), text, task: task?.urn, pages: pages.map((p) => p.urn) },
      {
        recipients,
        text,
        about: task ? { task: { urn: task.urn, title: task.title ?? null } } : pages.length ? { page: pages[0] } : null,
        group: { urn: group?.urn ?? null, name: NOTIFICATION_GROUP, create: !group },
        thread: { urn: thread?.urn ?? null, name: thread?.name ?? about.name, purpose: about.purpose, create: !thread },
        post: { alreadyPosted: posted?.urn ?? null },
        notifications: notifications.map(({ recipient, action }) => ({ recipient, action })),
        outward: outsiders.length > 0,
      },
      { group: group?.urn ?? null, thread: thread?.urn ?? null, posts: thread?.posts?.map((p) => p.urn) ?? [], notifications },
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    if (outsiders.length && !flag(ctx, values, 'confirm-outward')) {
      throw new BaackMcpError('CONFIRM_OUTWARD_REQUIRED', 'This message reaches people outside the team: apply again with --confirm-outward once the person has agreed the text and recipients.', { plan: made });
    }

    const owner = await ctx.company();
    let groupUrn = group?.urn;
    if (!groupUrn) {
      const created = await write(ctx, { tool: 'notify', planId: apply, action: 'create', endpoint: Endpoint.GROUP }, () =>
        ctx.client.create<GroupRecord>(Endpoint.GROUP, { owner: { urn: owner }, name: NOTIFICATION_GROUP }),
      );
      groupUrn = created.urn;
    }
    let threadUrn = thread?.urn;
    if (!threadUrn) {
      const created = await write(ctx, { tool: 'notify', planId: apply, action: 'create', endpoint: Endpoint.MESSAGE_THREAD }, () =>
        ctx.client.create<ThreadRecord>(Endpoint.MESSAGE_THREAD, { group: { urn: groupUrn }, purpose: about.purpose, name: about.name, ...about.link }),
      );
      threadUrn = created.urn;
    }
    let postUrn = posted?.urn;
    if (!postUrn) {
      const created = await write(ctx, { tool: 'notify', planId: apply, action: 'create', endpoint: Endpoint.THREAD_POST }, () =>
        ctx.client.create<{ urn: string }>(Endpoint.THREAD_POST, { messageThread: { urn: threadUrn }, authorIdentity: { urn: me }, content: text }),
      );
      postUrn = created.urn;
    }
    const done = [];
    for (const n of notifications) {
      if (n.action === 'already notified') {
        done.push({ recipient: n.recipient, notification: n.existing, action: n.action });
        continue;
      }
      if (n.existing) {
        const current = await ctx.client.read<Notification>(Endpoint.MESSAGE_THREAD_NOTIFICATION, n.existing);
        await write(ctx, { tool: 'notify', planId: apply, action: 'update', endpoint: Endpoint.MESSAGE_THREAD_NOTIFICATION, urn: n.existing, before: current }, () =>
          ctx.client.update(Endpoint.MESSAGE_THREAD_NOTIFICATION, n.existing!, { ...current, notificationCount: (current.notificationCount ?? 0) + 1 }),
        );
        done.push({ recipient: n.recipient, notification: n.existing, action: 'update' });
      } else {
        const created = await write(ctx, { tool: 'notify', planId: apply, action: 'create', endpoint: Endpoint.MESSAGE_THREAD_NOTIFICATION }, () =>
          ctx.client.create<{ urn: string }>(Endpoint.MESSAGE_THREAD_NOTIFICATION, { identity: { urn: n.recipient }, messageThread: { urn: threadUrn }, notificationCount: 1 }),
        );
        done.push({ recipient: n.recipient, notification: created.urn, action: 'create' });
      }
    }
    return { applied: true, planId: apply, group: groupUrn, thread: threadUrn, post: postUrn, text, notifications: done };
  },
};
