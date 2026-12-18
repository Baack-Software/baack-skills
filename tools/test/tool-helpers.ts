/**
 * Running registry tools against the fake API in tests: a ToolContext over a FakeBaack, with the writes logged in
 * memory, and a `tool` helper that plans and applies like the command does.
 */

import { MemoryAudit } from '../src/core/audit.ts';
import { toolContext } from '../src/cli.ts';
import type { FakeBaack } from '../src/mock-api.ts';
import { findTool } from '../src/tools/registry.ts';
import type { ToolContext, Values } from '../src/tools/types.ts';

export function contextFor(fake: FakeBaack, input: Record<string, unknown> = {}, now = new Date('2026-12-09T09:00:00Z')): ToolContext & { audit: MemoryAudit } {
  return toolContext(fake.client, fake.apiUrl, new MemoryAudit(), input, () => now) as ToolContext & { audit: MemoryAudit };
}

/** Runs a tool by name: values as the command line would parse them, and a planId to apply. */
export async function tool(fake: FakeBaack, name: string, values: Values = {}, apply?: string, input: Record<string, unknown> = {}): Promise<any> {
  const found = findTool(name);
  if (!found) throw new Error(`No tool named ${name}.`);
  return found.run(contextFor(fake, input), values, apply);
}

/** Plans, then applies the plan's id with the same arguments. */
export async function planAndApply(fake: FakeBaack, name: string, values: Values = {}, input: Record<string, unknown> = {}): Promise<{ plan: any; applied: any }> {
  const plan = await tool(fake, name, values, undefined, input);
  const applied = await tool(fake, name, values, plan.planId, input);
  return { plan, applied };
}

/** Writes the fake saw, leaving out searches (a search is a POST but writes nothing). */
export function realWrites(fake: FakeBaack) {
  return fake.writes().filter((write) => !write.path.startsWith('/n/v1/search/'));
}
