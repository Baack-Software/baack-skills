/**
 * Every tool the command has, by area. A tool's name is unique across areas, so `baack list-tasks` and
 * `baack work list-tasks` are the same tool.
 */

import { tools as billing } from './billing/index.ts';
import { tools as community } from './community/index.ts';
import { tools as content } from './content/index.ts';
import { tools as crm } from './crm/index.ts';
import { tools as ops } from './ops/index.ts';
import { tools as work } from './work/index.ts';
import type { Area, Tool } from './types.ts';

export const AREAS: Area[] = ['content', 'work', 'crm', 'community', 'billing', 'ops'];

export function allTools(): Tool[] {
  const tools = [...content, ...work, ...crm, ...community, ...billing, ...ops];
  const seen = new Set<string>();
  for (const tool of tools) {
    if (seen.has(tool.name)) throw new Error(`Two tools are named ${tool.name}.`);
    seen.add(tool.name);
  }
  return tools;
}

export function findTool(name: string): Tool | undefined {
  return allTools().find((tool) => tool.name === name);
}

/** The help for one tool, from its options. */
export function toolHelp(tool: Tool): string {
  const lines = [`baack ${tool.area} ${tool.name}: ${tool.summary}`, ''];
  for (const [name, option] of Object.entries(tool.options)) {
    const arg = option.type === 'string' ? ` <${name}>` : '';
    lines.push(`  --${name}${arg}${option.multiple ? ' (repeatable)' : ''}`.padEnd(34) + option.help);
  }
  lines.push('  --input <file>'.padEnd(34) + 'Arguments as JSON (a file, or - for stdin); options given win.');
  if (tool.write) lines.push('  --apply <planId>'.padEnd(34) + 'Write what the plan with the same arguments showed. Without it, plans only.');
  lines.push('  --env <file> | --profile <name>'.padEnd(34) + 'The environment to use (baack env list).');
  return lines.join('\n');
}

/** Every tool, one line each, for --help. */
export function toolsHelp(): string {
  return AREAS.map((area) => {
    const tools = allTools().filter((tool) => tool.area === area);
    if (!tools.length) return '';
    return [`  ${area}:`, ...tools.map((tool) => `    ${tool.name}`.padEnd(32) + tool.summary + (tool.write ? ' (plan, then --apply)' : ''))].join('\n');
  })
    .filter(Boolean)
    .join('\n');
}
