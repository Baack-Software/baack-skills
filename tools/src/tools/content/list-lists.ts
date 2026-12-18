/** list-lists: the company's entity lists, with how many entries each has. */

import { Endpoint, type EntityList } from '@baack-software/baack-ts-client';
import { searchRecords } from '../support.ts';
import type { Tool } from '../types.ts';

export const listListsTool: Tool = {
  name: 'list-lists',
  area: 'content',
  summary: 'The company\'s entity lists, with how many entries each has.',
  options: {},
  write: false,
  async run(ctx) {
    const found = await searchRecords(ctx, ['ENTITY_LIST']);
    const lists: { urn: string; name: string; entries: number }[] = [];
    for (const result of found) {
      const list = await ctx.client.read<EntityList>(Endpoint.ENTITY_LIST, result.urn);
      lists.push({ urn: list.urn, name: list.name, entries: (list.entities ?? []).length });
    }
    return { count: lists.length, lists: lists.sort((a, b) => a.name.localeCompare(b.name)) };
  },
};
