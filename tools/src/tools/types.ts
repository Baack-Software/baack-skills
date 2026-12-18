/**
 * What every tool in the registry is: a name, the options it takes, and a function that answers JSON. The CLI finds a
 * tool by name, parses its options, builds a ToolContext for the chosen environment and prints what `run` answers.
 *
 * Write tools follow plan, then apply: called without `apply` they write nothing and answer a plan with a `planId`;
 * called with the same arguments and `apply: <planId>` they make the plan again, check it's the same
 * (`checkApply`), and write. Every write goes through `recorded`, so it's in the write log.
 */

import type { BaackClient } from '@baack-software/baack-ts-client';
import type { Audit } from '../core/audit.ts';

export type Area = 'core' | 'content' | 'work' | 'crm' | 'community' | 'billing' | 'ops';

export interface OptionSpec {
  type: 'string' | 'boolean';
  multiple?: boolean;
  /** One line for --help. */
  help: string;
}

/** Parsed options: a string, a boolean, or a list of strings for a `multiple` option. */
export type Values = Record<string, string | boolean | string[] | undefined>;

export interface ToolContext {
  client: BaackClient;
  apiUrl: string;
  audit: Audit;
  /** The token's company URN, read once. Searches and new records are owned by it. */
  company(): Promise<string>;
  /** The token's identity URN, read once: the author of posts and comments. Undefined if the API gives none. */
  identity(): Promise<string | undefined>;
  /** Arguments given as JSON with --input (a file, or - for stdin), merged under the options. */
  input: Record<string, unknown>;
  /** Now, for due dates and ages; tests fix it. */
  now(): Date;
}

export interface Tool {
  /** As typed after the area: `list-tasks` for `baack work list-tasks`. Unique across areas. */
  name: string;
  area: Area;
  /** One line: what it does. */
  summary: string;
  options: Record<string, OptionSpec>;
  /** A write tool: plans by default, writes with --apply <planId>. */
  write: boolean;
  run(ctx: ToolContext, values: Values, apply: string | undefined): Promise<unknown>;
}
