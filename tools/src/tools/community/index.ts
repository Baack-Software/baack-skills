/** The community area's tools. Each tool is in its own file in this folder; list them here. */

import type { Tool } from '../types.ts';
import { getThread } from './get-thread.ts';
import { listGroups } from './list-groups.ts';
import { listMembers } from './list-members.ts';
import { listThreads } from './list-threads.ts';
import { postMessage } from './post-message.ts';
import { saveMembership } from './save-membership.ts';

export const tools: Tool[] = [listGroups, listMembers, saveMembership, listThreads, getThread, postMessage];
