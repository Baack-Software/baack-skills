/**
 * The item writes the tools share, each logged: create an item, save a new version of one (a draft on a published
 * entity), and publish an entity when what's waiting is covered.
 */

import { recorded } from './audit.ts';
import { BaackMcpError } from './errors.ts';
import { KINDS, type ItemSummary } from './items.ts';
import type { WriteContext } from './publish.ts';
import type { ValueKind } from './values.ts';

export interface WriteLog {
  tool: string;
  planId: string;
}

/** Creates an item on an entity: live at once on a published entity. */
export async function createItem(
  ctx: WriteContext,
  log: WriteLog,
  item: { kind: ValueKind; name: string; sortOrder: number; key: string },
  fields: Record<string, unknown>,
  entityUrn: string,
): Promise<string | undefined> {
  const endpoint = KINDS[item.kind].endpoint;
  const saved = await recorded(ctx.audit, { ...log, action: 'create', endpoint, key: item.key }, () =>
    ctx.client.create<{ urn?: string }>(endpoint, {
      ...fields,
      name: item.name,
      sortOrder: item.sortOrder,
      entity: { urn: entityUrn },
    }),
  );
  return saved?.urn;
}

/** Saves a new version of an item from `base` (its newest version), with `fields` as its value. */
export async function saveVersion(
  ctx: WriteContext,
  log: WriteLog,
  item: { kind: ValueKind; name: string; sortOrder: number; key: string },
  base: ItemSummary,
  fields: Record<string, unknown>,
  entityUrn: string,
): Promise<string> {
  if (!base.urn) throw new BaackMcpError('NO_URN', `${item.key} has no URN to save from.`);
  const endpoint = KINDS[item.kind].endpoint;
  const saved = await recorded(
    ctx.audit,
    { ...log, action: 'update', endpoint, urn: base.urn, key: item.key, before: base },
    () =>
      ctx.client.update<{ urn?: string }>(endpoint, base.urn!, {
        ...fields,
        urn: base.urn,
        name: item.name,
        sortOrder: item.sortOrder,
        entity: { urn: entityUrn },
      }),
    () => base.urn,
  );
  if (!saved?.urn) throw new BaackMcpError('SAVE_FAILED', `Saving ${item.key} returned no URN.`);
  return saved.urn;
}
