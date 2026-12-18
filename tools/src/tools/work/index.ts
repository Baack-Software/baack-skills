/** The work area's tools. Each tool is in its own file in this folder; list them here. */

import type { Tool } from '../types.ts';
import { commentOnTask } from './comment-on-task.ts';
import { getInbox } from './get-inbox.ts';
import { getTask } from './get-task.ts';
import { listProjects } from './list-projects.ts';
import { listTasks } from './list-tasks.ts';
import { listWorkflows } from './list-workflows.ts';
import { notify } from './notify.ts';
import { saveProject } from './save-project.ts';
import { saveTask } from './save-task.ts';
import { saveWorkflow } from './save-workflow.ts';

export const tools: Tool[] = [listTasks, getTask, saveTask, commentOnTask, listProjects, saveProject, listWorkflows, saveWorkflow, notify, getInbox];
