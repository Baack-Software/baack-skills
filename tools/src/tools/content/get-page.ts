/**
 * get-page: one page's items, live or newest, with markdown as its source. An exact match only: a path the entity view
 * answers with another language or variant is reported as a miss, never read as if it were the page.
 */

import { isBaackApiError, type Entity } from '@baack-software/baack-ts-client';
import { isUrnLocator, parseEntityName, readEntity } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { readEntityState } from '../../core/state.ts';
import { flag } from '../support.ts';
import type { Tool } from '../types.ts';
import { PAGE_OPTIONS, pageLocator, valueOf } from './shared.ts';

export const getPageTool: Tool = {
  name: 'get-page',
  area: 'content',
  summary: 'One page\'s items, live or newest (--latest), markdown as source. Exact match only.',
  options: {
    ...PAGE_OPTIONS,
    latest: { type: 'boolean', help: 'The newest version of each item, drafts included, instead of the live one.' },
  },
  write: false,
  async run(ctx, values) {
    const locator = pageLocator(ctx, values);
    const latest = flag(ctx, values, 'latest');
    let entity: Entity;
    try {
      entity = await readEntity(ctx.client, locator);
    } catch (error) {
      if (isUrnLocator(locator)) throw error;
      const mismatch = error instanceof BaackMcpError && error.code === 'ENTITY_MISMATCH';
      const missing = isBaackApiError(error) && error.status === 404;
      if (!mismatch && !missing) throw error;
      const returned = mismatch ? (error.details?.['returned'] as { name?: string; language?: string; variant?: string } | undefined) : undefined;
      return {
        found: false,
        path: locator.path,
        language: locator.language,
        variant: locator.variant,
        message: `There is no page at ${locator.path} in ${locator.language}${locator.variant ? `, variant ${locator.variant}` : ''}.`,
        ...(returned
          ? {
              siteWouldShow: {
                path: parseEntityName(returned.name ?? '').path ?? returned.name,
                language: returned.language,
                variant: returned.variant ?? '',
              },
            }
          : {}),
      };
    }
    const state = await readEntityState(ctx.client, entity.urn);
    const items = [...state.items.values()]
      .sort((a, b) => a.name.localeCompare(b.name) || a.sortOrder - b.sortOrder || a.kind.localeCompare(b.kind))
      .map((item) => ({
        kind: item.kind,
        name: item.name,
        sortOrder: item.sortOrder,
        ...valueOf(latest ? item.latest : item.live),
        draftWaiting: item.hasDraft,
        ...(latest && item.hasDraft ? { live: valueOf(item.live) } : {}),
        ...(item.verified ? {} : { historyUnreadable: item.unverifiedReason ?? true }),
      }));
    return {
      found: true,
      version: latest ? 'latest' : 'live',
      urn: entity.urn,
      path: parseEntityName(entity.name).path ?? entity.name,
      language: entity.language,
      variant: entity.variant ?? '',
      status: entity.status,
      publishTimestamp: entity.publishTimestamp ?? null,
      ...(entity.alternativeLanguages?.length
        ? { otherLanguages: entity.alternativeLanguages.map((alt) => ({ urn: alt.urn, language: alt.language ?? null })) }
        : {}),
      items,
    };
  },
};
