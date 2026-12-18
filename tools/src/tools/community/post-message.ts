/**
 * `baack community post-message`: a post in a thread (or a new thread in a group), optionally a reply to a post.
 * The API notifies the group's subscribed members of each post, so when the group has active members outside the
 * team the plan warns, names them, and apply needs `--confirm-outward`. The post's author is the token's identity.
 * Planned again after it was posted, it finds the same text already there and posts nothing.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, flag, need, plan, str, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { Team, excerpt, findGroup, memberships, outsideMembers, postsInOrder, readThread, threadsOf, type GroupRecord, type ThreadRecord } from './common.ts';

export const postMessage: Tool = {
  name: 'post-message',
  area: 'community',
  summary: "Posts in a thread (or starts one in a group); warns and needs --confirm-outward when it reaches people outside the team",
  write: true,
  options: {
    thread: { type: 'string', help: "The thread's URN" },
    group: { type: 'string', help: 'Instead of --thread: start a thread in this group (URN or name), called --name' },
    name: { type: 'string', help: "A new thread's name" },
    text: { type: 'string', help: 'The exact post' },
    'reply-to': { type: 'string', help: 'A post in the thread (URN) to reply to' },
    'confirm-outward': { type: 'boolean', help: 'At apply: confirms a post that reaches people outside the team' },
  },
  async run(ctx, values, apply) {
    const text = need(ctx, values, 'text').trim();
    if (!text) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --text.');
    const threadUrn = str(ctx, values, 'thread');
    const groupText = str(ctx, values, 'group');
    const name = str(ctx, values, 'name')?.trim();
    const replyTo = str(ctx, values, 'reply-to');
    if (!threadUrn && !groupText) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --thread, or --group and --name to start a thread.');
    if (threadUrn && groupText) throw new BaackMcpError('BAD_ARGUMENT', 'Give --thread or --group, not both.');
    if (groupText && !name) throw new BaackMcpError('MISSING_ARGUMENT', 'A new thread needs --name.');
    if (groupText && replyTo) throw new BaackMcpError('BAD_ARGUMENT', '--reply-to is for a post in an existing thread.');
    const me = await ctx.identity();
    if (!me) throw new BaackMcpError('NO_IDENTITY', "The API names no identity for this token, and a post needs an author: the token's API client needs an identity.");

    let thread: ThreadRecord | undefined;
    let group: GroupRecord;
    if (threadUrn) {
      thread = await readThread(ctx, threadUrn);
      if (!thread.group?.urn) throw new BaackMcpError('NO_GROUP', `The thread ${threadUrn} names no group, so who it reaches can't be checked.`);
      group = await ctx.client.read<GroupRecord>(Endpoint.GROUP, thread.group.urn);
    } else {
      group = await findGroup(ctx, groupText!);
      thread = (await threadsOf(ctx, [group])).map((t) => t.thread).find((t) => (t.name ?? '').toLowerCase() === name!.toLowerCase());
    }

    const team = new Team(ctx);
    const members = await memberships(ctx, group.urn);
    const outside = await outsideMembers(team, members);
    const notified = members.filter((m) => m.status === 'ACTIVE' && m.inAppNotification === 'SUBSCRIBED').length;
    const warnings: string[] = [];
    const blocked: string[] = [];
    if (outside.length) {
      const names = outside.slice(0, 10).map((o) => o.label ?? o.urn).join(', ');
      warnings.push(
        `OUTSIDE THE TEAM: "${group.name}" has ${outside.length} active member${outside.length === 1 ? '' : 's'} outside the team (${names}${outside.length > 10 ? ', …' : ''}), who can read this post. Apply needs --confirm-outward.`,
      );
    }
    if (!thread && groupText) warnings.push(`Starts a new thread "${name}" in "${group.name}".`);
    let replying: Record<string, unknown> | null = null;
    if (replyTo) {
      const post = thread ? postsInOrder(thread).find((p) => p.urn === replyTo) : undefined;
      if (!post) blocked.push(`${replyTo} isn't a post in this thread: get-thread lists them.`);
      else replying = { urn: post.urn, by: await team.person(post.authorIdentity), excerpt: excerpt(post.content) };
    }
    const already = thread ? postsInOrder(thread).find((p) => p.authorIdentity?.urn === me && (p.content ?? '').trim() === text) : undefined;
    if (already) warnings.push(`This text is already posted in the thread (${already.urn}): apply posts nothing.`);

    const outward = outside.length > 0 && !already;
    const made = plan(
      ctx,
      'post-message',
      { thread: threadUrn, group: group.urn, name, text, replyTo },
      {
        group: { urn: group.urn, name: group.name ?? null, internal: outside.length === 0 },
        thread: { urn: thread?.urn ?? null, name: thread?.name ?? name ?? null, create: !thread },
        text,
        replyTo: replying,
        reach: { activeMembers: members.filter((m) => m.status === 'ACTIVE').length, notifiedInApp: notified, outsideTeam: outside.length },
        alreadyPosted: already?.urn ?? null,
        outward,
      },
      { thread: thread?.urn ?? null, posts: (thread?.posts ?? []).map((p) => p.urn), members: members.map((m) => [m.urn, m.status, m.inAppNotification]) },
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    if (outward && !flag(ctx, values, 'confirm-outward')) {
      throw new BaackMcpError('CONFIRM_OUTWARD_REQUIRED', 'This post reaches people outside the team: apply again with --confirm-outward once the person has approved the exact text.', { plan: made });
    }
    if (already) return { applied: true, planId: apply, thread: thread!.urn, post: already.urn, alreadyPosted: true };
    let urn = thread?.urn;
    if (!urn) {
      const created = await write(ctx, { tool: 'post-message', planId: apply, action: 'create', endpoint: Endpoint.MESSAGE_THREAD }, () =>
        ctx.client.create<ThreadRecord>(Endpoint.MESSAGE_THREAD, { group: { urn: group.urn }, name, purpose: 'GENERAL' }),
      );
      urn = created.urn;
    }
    const post = await write(ctx, { tool: 'post-message', planId: apply, action: 'create', endpoint: Endpoint.THREAD_POST }, () =>
      ctx.client.create<{ urn: string; createdTimestamp?: string }>(Endpoint.THREAD_POST, {
        messageThread: { urn },
        authorIdentity: { urn: me },
        content: text,
        ...(replyTo ? { replyTo: { urn: replyTo } } : {}),
      }),
    );
    return { applied: true, planId: apply, thread: urn, post: post.urn, at: post.createdTimestamp ?? null, reach: { notifiedInApp: notified, outsideTeam: outside.length } };
  },
};
