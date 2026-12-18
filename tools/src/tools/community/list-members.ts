/**
 * `baack community list-members`: a group's memberships with status, how each joined, and notification preferences.
 * Who has opted out is listed, so nothing is sent to them by a channel they left.
 */

import { need, oneOf } from '../support.ts';
import type { Tool } from '../types.ts';
import { MEMBERSHIP_STATUSES, Team, findGroup, memberships } from './common.ts';

export const listMembers: Tool = {
  name: 'list-members',
  area: 'community',
  summary: "A group's members with status, how they joined (with or without consent), and their notification preferences",
  write: false,
  options: {
    group: { type: 'string', help: 'The group (URN or name)' },
    status: { type: 'string', help: `Only this status: ${MEMBERSHIP_STATUSES.join(', ')}` },
  },
  async run(ctx, values) {
    const group = await findGroup(ctx, need(ctx, values, 'group'));
    const status = oneOf(ctx, values, 'status', MEMBERSHIP_STATUSES);
    const team = new Team(ctx);
    const all = (await memberships(ctx, group.urn)).filter((m) => !status || m.status === status);
    const members: {
      membership: string;
      identity: { urn: string; label: string | null; team: boolean } | null;
      status: string | null;
      enrollment: string | null;
      notifications: { inApp: string | null; email: string | null; sms: string | null };
    }[] = [];
    for (const m of all) {
      members.push({
        membership: m.urn,
        identity: await team.person(m.identity),
        status: m.status ?? null,
        enrollment: m.enrollment ?? null,
        notifications: { inApp: m.inAppNotification ?? null, email: m.emailNotification ?? null, sms: m.smsNotification ?? null },
      });
    }
    members.sort((a, b) => (a.identity?.label ?? '').localeCompare(b.identity?.label ?? ''));
    const label = (m: (typeof members)[number]) => m.identity?.label ?? m.identity?.urn ?? m.membership;
    const unsubscribed = (channel: 'inApp' | 'email' | 'sms') => members.filter((m) => m.notifications[channel] === 'UNSUBSCRIBED').map(label);
    return {
      group: { urn: group.urn, name: group.name ?? null },
      count: members.length,
      outsideTeam: members.filter((m) => !m.identity?.team).length,
      unsubscribed: { inApp: unsubscribed('inApp'), email: unsubscribed('email'), sms: unsubscribed('sms') },
      withoutConsent: members.filter((m) => m.enrollment === 'BY_OWNER_WITHOUT_CONSENT').map(label),
      blockedOrBanned: members.filter((m) => m.status === 'BLOCKED_BY_MEMBER' || m.status === 'BANNED_BY_OWNER').map((m) => ({ who: label(m), status: m.status })),
      members,
    };
  },
};
