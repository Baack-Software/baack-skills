/** `baack community list-groups`: groups with their members by status, how many are outside the team, and threads. */

import { str } from '../support.ts';
import type { Tool } from '../types.ts';
import { urnsOf } from '../work/common.ts';
import { Team, allGroups, memberships } from './common.ts';
import { Endpoint } from '@baack-software/baack-ts-client';
import type { GroupRecord } from './common.ts';

export const listGroups: Tool = {
  name: 'list-groups',
  area: 'community',
  summary: 'Groups with their members by status, how many are outside the team, and how many threads each has',
  write: false,
  options: {
    query: { type: 'string', help: 'Only groups whose name contains this (case ignored)' },
  },
  async run(ctx, values) {
    const query = str(ctx, values, 'query')?.toLowerCase();
    const [groups, members] = await Promise.all([allGroups(ctx), memberships(ctx)]);
    const team = new Team(ctx);
    const shown = groups.filter((g) => !query || (g.name ?? '').toLowerCase().includes(query)).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    const out = [];
    for (const group of shown) {
      const own = members.filter((m) => m.group?.urn === group.urn);
      const byStatus: Record<string, number> = {};
      for (const m of own) byStatus[m.status ?? 'UNKNOWN'] = (byStatus[m.status ?? 'UNKNOWN'] ?? 0) + 1;
      let outside = 0;
      for (const m of own) if (m.status === 'ACTIVE' && !(await team.isTeam(m.identity?.urn))) outside += 1;
      const full = group.messageThreads ? group : await ctx.client.read<GroupRecord>(Endpoint.GROUP, group.urn).catch(() => group);
      out.push({
        urn: group.urn,
        name: group.name ?? null,
        members: byStatus,
        activeOutsideTeam: outside,
        internal: outside === 0,
        threads: urnsOf(full.messageThreads).length,
        ...(group.entity?.urn ? { entity: group.entity.urn } : {}),
      });
    }
    return { count: out.length, groups: out };
  },
};
