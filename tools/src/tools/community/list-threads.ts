/**
 * `baack community list-threads`: message threads linked to a group, page, task, project or company, newest activity
 * first, with when the last post was and whether the team replied last. Threads are found through groups (a thread
 * always has one), so every group is read unless `--group` is given.
 */

import { flag, int, list, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { pageUrns } from '../work/common.ts';
import { Team, allGroups, findGroup, summariseThread, threadsOf } from './common.ts';

export const listThreads: Tool = {
  name: 'list-threads',
  area: 'community',
  summary: 'Threads linked to a group, page, task, project or company, with the last post and whether the team replied last',
  write: false,
  options: {
    group: { type: 'string', help: 'Threads in this group (URN or name)' },
    page: { type: 'string', help: 'Threads about this page (path or URN)' },
    task: { type: 'string', multiple: true, help: 'Threads about this task (URN)' },
    project: { type: 'string', help: 'Threads about this project (URN)' },
    company: { type: 'string', help: 'Threads about this company (URN)' },
    unanswered: { type: 'boolean', help: 'Only threads whose last post is from someone outside the team' },
    limit: { type: 'string', help: 'At most this many threads (default 100)' },
  },
  async run(ctx, values) {
    const groupText = str(ctx, values, 'group');
    const pages = (await pageUrns(ctx, str(ctx, values, 'page') ? [str(ctx, values, 'page')!] : [])).map((p) => p.urn);
    const tasks = list(ctx, values, 'task');
    const project = str(ctx, values, 'project');
    const company = str(ctx, values, 'company');
    const unanswered = flag(ctx, values, 'unanswered');
    const limit = int(ctx, values, 'limit') ?? 100;
    const groups = groupText ? [await findGroup(ctx, groupText)] : await allGroups(ctx);
    const team = new Team(ctx);
    const summaries = [];
    for (const { thread, group } of await threadsOf(ctx, groups)) {
      const summary = await summariseThread(thread, group, team);
      if (pages.length && !summary.links.pages.some((urn) => pages.includes(urn))) continue;
      if (tasks.length && !summary.links.tasks.some((urn) => tasks.includes(urn))) continue;
      if (project && !summary.links.projects.includes(project)) continue;
      if (company && !summary.links.companies.includes(company)) continue;
      if (unanswered && summary.teamRepliedLast !== false) continue;
      summaries.push(summary);
    }
    summaries.sort((a, b) => (b.lastPost?.at ?? '').localeCompare(a.lastPost?.at ?? ''));
    return {
      count: summaries.length,
      ...(summaries.length > limit ? { more: `${summaries.length - limit} more: raise --limit or narrow the filters.` } : {}),
      waitingOnTeam: summaries.filter((s) => s.teamRepliedLast === false).length,
      threads: summaries.slice(0, limit),
    };
  },
};
