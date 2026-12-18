/** The ops area's tools. Each tool is in its own file in this folder; list them here. */

import type { Tool } from '../types.ts';
import { getUsage } from './get-usage.ts';

export const tools: Tool[] = [getUsage];
