/**
 * upload_image: puts a local image on an entity as an image item, resized to the three sizes the editor offers (960,
 * 1,600 and 2,880 wide, never enlarged), as WebP at quality 82. Ported from the site's screenshots script.
 *
 * - A missing image item is created with its alt text and files (live at once on a published entity).
 * - An image item with no file gets its files.
 * - An image item with a file is the editors': reported, unless `replace`, which replaces every size at new addresses
 *   so caches don't keep the old ones (safety rule 8): a new version with its file slots cleared, a publish, then the
 *   files uploaded to the version now live (an API client can't upload to an unpublished version). As the publish
 *   would take any other draft live, `replace` needs a published entity with no drafts waiting.
 *
 * sharp is an optional dependency, loaded only here.
 */

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { FileAudit, recorded } from './audit.ts';
import { readEntity, type EntityLocator } from './entities.ts';
import { BaackMcpError } from './errors.ts';
import { checkApply, planIdOf, type PlanBase } from './plan.ts';
import { headerOf, publishEntity, PUBLISHED_KEY, type EntityHeader, type WriteContext } from './publish.ts';
import { fingerprint, itemKey, readEntityState } from './state.ts';

export const IMAGE_SIZES = [
  { size: 'DEFAULT', width: 960 },
  { size: 'MEDIUM', width: 1_600 },
  { size: 'LARGE', width: 2_880 },
] as const;

const WEBP_QUALITY = 82;
const FORMATS = new Set(['png', 'jpeg', 'webp', 'gif', 'avif', 'tiff']);
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

export interface ImageArgs {
  entity: EntityLocator;
  /** The image item's name, such as hero or screenshot_image. */
  name: string;
  sortOrder?: number | undefined;
  /** The local image file. A relative path is from the server's working directory. */
  file: string;
  altText: string;
  /** Replace an image that has files already, every size at a new address. */
  replace?: boolean | undefined;
}

export interface ImagePlan extends PlanBase {
  entity: EntityHeader;
  key: string;
  source: { path: string; format: string; width: number; height: number; bytes: number; sha256: string };
  sizes: { size: string; width: number }[];
  action: 'create' | 'add-files' | 'replace' | 'none';
  /** The image there is now, if any. */
  current?: { urn?: string | undefined; src?: unknown; altText?: unknown } | undefined;
}

const TOOL = 'upload_image';

type Sharp = typeof import('sharp')['default'];

async function loadSharp(): Promise<Sharp> {
  try {
    return (await import('sharp')).default;
  } catch {
    throw new BaackMcpError('SHARP_MISSING', 'upload_image needs sharp, an optional dependency: npm install sharp.');
  }
}

async function readSource(file: string) {
  const path = resolve(file);
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) throw new BaackMcpError('NO_FILE', `No file at ${path}.`);
  if (info.size > MAX_SOURCE_BYTES) throw new BaackMcpError('FILE_TOO_LARGE', `${path} is over 50 MB.`);
  const bytes = await readFile(path);
  const sharp = await loadSharp();
  const meta = await sharp(bytes).metadata().catch(() => undefined);
  if (!meta?.format || !FORMATS.has(meta.format) || !meta.width || !meta.height) {
    throw new BaackMcpError('NOT_AN_IMAGE', `${path} isn't an image this can resize (PNG, JPEG, WebP, GIF, AVIF or TIFF).`);
  }
  return {
    bytes,
    source: {
      path,
      format: meta.format,
      width: meta.width,
      height: meta.height,
      bytes: info.size,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}

export async function planImage(ctx: WriteContext, args: ImageArgs): Promise<ImagePlan> {
  const { source } = await readSource(args.file);
  const entity = await readEntity(ctx.client, args.entity);
  const state = await readEntityState(ctx.client, entity.urn);
  const key = itemKey('image', args.name, args.sortOrder ?? 0);
  const item = state.items.get(key);
  const blocked: string[] = [];
  const warnings: string[] = [];
  if (!args.altText.trim()) blocked.push('Give the image alt text.');

  let action: ImagePlan['action'];
  if (!item) action = 'create';
  else if (!item.latest['src']) action = 'add-files';
  else if (!args.replace) {
    action = 'none';
    blocked.push(`${key} has an image already, the editors': pass replace to replace every size.`);
  } else {
    action = 'replace';
    const drafts = [...state.items.values()].filter((i) => i.hasDraft).map((i) => i.key);
    const unverified = [...state.items.values()].filter((i) => !i.verified).map((i) => i.key);
    if (entity.status !== 'PUBLISHED' || drafts.length) {
      blocked.push(
        `Replacing publishes the entity, which would take its drafts live too: it needs a published entity with none waiting (${entity.status}${drafts.length ? `; ${drafts.join(', ')}` : ''}).`,
      );
    }
    if (unverified.length) blocked.push(`No history could be read for ${unverified.join(', ')}, so their drafts are unknown.`);
    if (!state.items.has(PUBLISHED_KEY)) {
      warnings.push('Replacing publishes the entity, which moves its date with no published item: call set_published_date first for a dated page.');
    }
  }
  if (item && action === 'add-files' && item.latest['altText'] !== args.altText) {
    warnings.push(`${key}'s alt text is "${String(item.latest['altText'] ?? '')}": it's kept (the files are added).`);
  }
  if (action === 'create' && entity.status !== 'DRAFT_UNPUBLISHED') warnings.push('The entity is published: the new image is live at once.');

  const sizes = IMAGE_SIZES.map(({ size, width }) => ({ size, width: Math.min(width, source.width) }));
  const changes = {
    entity: headerOf(entity),
    key,
    source,
    sizes,
    action,
    ...(item ? { current: { urn: item.latest.urn, src: item.latest['src'], altText: item.latest['altText'] } } : {}),
  };
  return {
    planId: planIdOf({ tool: TOOL, args, apiUrl: ctx.apiUrl, changes, state: fingerprint(state) }),
    tool: TOOL,
    ...changes,
    blocked,
    warnings,
  };
}

export async function applyImage(ctx: WriteContext, args: ImageArgs, planId: string | undefined) {
  const plan = checkApply(await planImage(ctx, args), planId);
  const { bytes } = await readSource(args.file);
  if (createHash('sha256').update(bytes).digest('hex') !== plan.source.sha256) {
    throw new BaackMcpError('PLAN_CHANGED', 'The file changed since the plan: plan again.');
  }
  const sharp = await loadSharp();
  const files = await Promise.all(
    IMAGE_SIZES.map(async ({ size, width }) => ({
      size,
      data: await sharp(bytes).resize({ width, withoutEnlargement: true }).webp({ quality: WEBP_QUALITY }).toBuffer(),
    })),
  );
  const log = { tool: TOOL, planId: plan.planId };
  const entityUrn = plan.entity.urn;
  const sortOrder = args.sortOrder ?? 0;
  const stem = basename(plan.source.path, extname(plan.source.path)).replace(/[^\w.-]+/g, '-');

  let target: string | undefined;
  if (plan.action === 'create') {
    const created = await recorded(ctx.audit, { ...log, action: 'create', endpoint: Endpoint.IMAGE, key: plan.key }, () =>
      ctx.client.create<{ urn?: string }>(Endpoint.IMAGE, { name: args.name, sortOrder, altText: args.altText, entity: { urn: entityUrn } }),
    );
    target = created?.urn;
  } else if (plan.action === 'add-files') {
    target = plan.current?.urn;
  } else if (plan.action === 'replace') {
    const urn = plan.current!.urn!;
    await recorded(
      ctx.audit,
      { ...log, action: 'update', endpoint: Endpoint.IMAGE, urn, key: plan.key, before: plan.current },
      () =>
        ctx.client.update(Endpoint.IMAGE, urn, {
          urn,
          name: args.name,
          sortOrder,
          entity: { urn: entityUrn },
          altText: args.altText,
          src: null,
          mediumSrc: null,
          largeSrc: null,
        }),
      () => urn,
    );
    await publishEntity(ctx, TOOL, plan.planId, entityUrn);
    const live = await ctx.client.read<Entity>(Endpoint.ENTITY_VIEW, entityUrn);
    target = live.images?.find((image) => image.name === args.name && image.sortOrder === sortOrder)?.urn;
    if (!target || target === urn) throw new BaackMcpError('REPLACE_FAILED', `${plan.key}'s new version isn't live, so no files were uploaded.`);
  }
  if (!target) throw new BaackMcpError('NO_URN', `There's no image item to upload ${plan.key}'s files to.`);

  for (const { size, data } of files) {
    const form = new FormData();
    form.append('imageItemUrn', target);
    form.append('imageItemSize', size);
    form.append('src', new Blob([new Uint8Array(data)], { type: 'image/webp' }), `${stem}-${size.toLowerCase()}.webp`);
    await recorded(
      ctx.audit,
      { ...log, action: 'upload', endpoint: Endpoint.IMAGE_FILE, urn: target, key: `${plan.key} ${size}`, before: { bytes: data.length } },
      () => ctx.client.upload(Endpoint.IMAGE_FILE, form),
      () => target,
    );
  }

  const after = await ctx.client.read<Entity>(Endpoint.ENTITY_VIEW, entityUrn);
  const image = after.images?.find((i) => i.name === args.name && i.sortOrder === sortOrder);
  return {
    applied: true,
    key: plan.key,
    action: plan.action,
    urn: image?.urn ?? target,
    src: image?.src ?? null,
    mediumSrc: image?.mediumSrc ?? null,
    largeSrc: image?.largeSrc ?? null,
    bytes: Object.fromEntries(files.map(({ size, data }) => [size, data.length])),
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}
