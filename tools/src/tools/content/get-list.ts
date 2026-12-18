/** get-list: one entity list's entries in order, with each page's path, language and status. */

import { parseEntityName } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { isUrn } from '../../core/urn.ts';
import { readEntityList } from '../../core/lists.ts';
import { searchRecords, str } from '../support.ts';
import type { Tool, ToolContext } from '../types.ts';

/** A list by URN, or by its name (as given, or ending in /<name>). */
export async function findListUrn(ctx: ToolContext, nameOrUrn: string): Promise<string> {
  if (isUrn(nameOrUrn)) return nameOrUrn;
  const bare = nameOrUrn.replace(/^\/+/, '');
  const lists = await searchRecords(ctx, ['ENTITY_LIST']);
  const matches = lists.filter((list) => list.name === nameOrUrn || list.name === bare || (list.name ?? '').endsWith(`/${bare}`));
  if (matches.length === 0) throw new BaackMcpError('LIST_NOT_FOUND', `No entity list is named ${nameOrUrn}: list-lists shows them.`);
  if (matches.length > 1) {
    throw new BaackMcpError('LIST_AMBIGUOUS', `${matches.length} lists match ${nameOrUrn}: give the URN.`, {
      lists: matches.map((list) => ({ urn: list.urn, name: list.name })),
    });
  }
  return matches[0]!.urn;
}

export const getListTool: Tool = {
  name: 'get-list',
  area: 'content',
  summary: 'An entity list\'s entries in order, with each page\'s path, language and status.',
  options: {
    urn: { type: 'string', help: 'The list\'s URN.' },
    name: { type: 'string', help: 'The list\'s name, such as sectors.' },
  },
  write: false,
  async run(ctx, values) {
    const given = str(ctx, values, 'urn') ?? str(ctx, values, 'name');
    if (!given) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --name or --urn.');
    const list = await readEntityList(ctx.client, await findListUrn(ctx, given), { hydrate: true });
    return {
      urn: list.urn,
      name: list.name,
      count: list.entries.length,
      entries: list.entries.map((entry) => ({
        sortOrder: entry.sortOrder,
        urn: entry.entityUrn,
        ...(entry.name ? { path: parseEntityName(entry.name).path ?? entry.name } : {}),
        ...(entry.language ? { language: entry.language, variant: entry.variant ?? '', status: entry.status } : {}),
        ...(entry.error ? { error: entry.error } : {}),
      })),
    };
  },
};
