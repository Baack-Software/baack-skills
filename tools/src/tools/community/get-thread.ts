/** `baack community get-thread`: a thread's posts in order, who wrote each, and who a reply in it would reach. */

import { Endpoint } from '@baack-software/baack-ts-client';
import { need } from '../support.ts';
import type { Tool } from '../types.ts';
import { Team, memberships, outsideMembers, postsInOrder, readThread, summariseThread, type GroupRecord } from './common.ts';

export const getThread: Tool = {
  name: 'get-thread',
  area: 'community',
  summary: "A thread's posts in order with who wrote each, and who a post in it would reach",
  write: false,
  options: {
    thread: { type: 'string', help: "The thread's URN" },
  },
  async run(ctx, values) {
    const thread = await readThread(ctx, need(ctx, values, 'thread'));
    const team = new Team(ctx);
    const group = thread.group?.urn ? await ctx.client.read<GroupRecord>(Endpoint.GROUP, thread.group.urn).catch(() => null) : null;
    const members = group ? await memberships(ctx, group.urn) : [];
    const outside = await outsideMembers(team, members);
    const posts = [];
    for (const post of postsInOrder(thread)) {
      posts.push({ urn: post.urn, at: post.createdTimestamp ?? null, by: await team.person(post.authorIdentity), ...(post.replyTo?.urn ? { replyTo: post.replyTo.urn } : {}), text: post.content ?? '' });
    }
    return {
      thread: await summariseThread(thread, group, team),
      reach: {
        activeMembers: members.filter((m) => m.status === 'ACTIVE').length,
        notifiedInApp: members.filter((m) => m.status === 'ACTIVE' && m.inAppNotification === 'SUBSCRIBED').length,
        outsideTeam: outside.map((o) => o.label ?? o.urn),
        internal: outside.length === 0,
      },
      posts,
    };
  },
};
