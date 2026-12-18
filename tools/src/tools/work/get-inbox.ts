/** `baack work get-inbox`: what's waiting in an identity's Baack notification inbox, with each thread's last post. */

import { int, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { Team, excerpt, postsInOrder, readThread, threadLinks } from '../community/common.ts';
import { identityUrn } from './common.ts';
import { inboxOf } from './notify.ts';

export const getInbox: Tool = {
  name: 'get-inbox',
  area: 'work',
  summary: "An identity's notification inbox (default: me), with each thread's subject and last post",
  write: false,
  options: {
    identity: { type: 'string', help: 'An identity URN, or "me" (the default)' },
    limit: { type: 'string', help: 'At most this many notifications (default 50)' },
  },
  async run(ctx, values) {
    const identity = await identityUrn(ctx, str(ctx, values, 'identity') ?? 'me', 'identity');
    const limit = int(ctx, values, 'limit') ?? 50;
    const team = new Team(ctx);
    const notifications = (await inboxOf(ctx, identity)).sort((a, b) =>
      (b.updatedTimestamp ?? b.createdTimestamp ?? '').localeCompare(a.updatedTimestamp ?? a.createdTimestamp ?? ''),
    );
    const shown = [];
    for (const notification of notifications.slice(0, limit)) {
      const thread = notification.messageThread?.urn ? await readThread(ctx, notification.messageThread.urn).catch(() => null) : null;
      const last = thread ? postsInOrder(thread).at(-1) : undefined;
      shown.push({
        urn: notification.urn,
        count: notification.notificationCount ?? null,
        at: notification.updatedTimestamp ?? notification.createdTimestamp ?? null,
        thread: thread
          ? { urn: thread.urn, name: thread.name ?? null, purpose: thread.purpose ?? null, links: threadLinks(thread) }
          : { urn: notification.messageThread?.urn ?? null, unreadable: true },
        lastPost: last ? { at: last.createdTimestamp ?? null, by: await team.person(last.authorIdentity), text: excerpt(last.content, 500) } : null,
      });
    }
    return {
      identity: await team.people.who({ urn: identity }),
      count: notifications.length,
      ...(notifications.length > shown.length ? { more: `${notifications.length - shown.length} more: raise --limit.` } : {}),
      notifications: shown,
    };
  },
};
