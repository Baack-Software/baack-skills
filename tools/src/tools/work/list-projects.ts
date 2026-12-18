/** `baack work list-projects`: projects with their due dates and how many tasks are open, overdue and done. */

import { str } from '../support.ts';
import type { Tool } from '../types.ts';
import { allProjects, allTasks, isOpen, isOverdue } from './common.ts';

export const listProjects: Tool = {
  name: 'list-projects',
  area: 'work',
  summary: 'Projects with their due dates and counts of open, overdue and finished tasks',
  write: false,
  options: {
    query: { type: 'string', help: 'Only projects whose name contains this (case ignored)' },
  },
  async run(ctx, values) {
    const query = str(ctx, values, 'query')?.toLowerCase();
    const now = ctx.now();
    const [projects, tasks] = await Promise.all([allProjects(ctx), allTasks(ctx)]);
    const shown = projects
      .filter((project) => !query || (project.name ?? '').toLowerCase().includes(query))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    return {
      count: shown.length,
      projects: shown.map((project) => {
        const own = tasks.filter((task) => task.project?.urn === project.urn);
        return {
          urn: project.urn,
          name: project.name ?? null,
          due: project.dueTimestamp ?? null,
          tasks: {
            open: own.filter(isOpen).length,
            overdue: own.filter((task) => isOverdue(task, now)).length,
            blocked: own.filter((task) => task.status === 'BLOCKED').length,
            completed: own.filter((task) => task.status === 'COMPLETED').length,
            closed: own.filter((task) => task.status === 'CLOSED').length,
          },
        };
      }),
      openTasksWithoutProject: tasks.filter((task) => isOpen(task) && !task.project?.urn).length,
    };
  },
};
