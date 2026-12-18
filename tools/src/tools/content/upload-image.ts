/**
 * upload-image: resizes a local image to the core's three widths (960, 1,600 and 2,880, never enlarged) as WebP at
 * quality 82, and saves it on an image item without publishing:
 *
 * - An existing image item gets a new version, with the alt text given and its file slots cleared, and the files are
 *   uploaded to that version: a draft on a published page, at new addresses so caches don't keep the old ones. On
 *   top of a draft already waiting on the item, if there is one, and the plan says so.
 * - No image item by that name: one is created and its files uploaded. A new item on a published page is LIVE AT ONCE,
 *   so that needs --allow-live.
 *
 * Unlike the core's upload_image, this never publishes. sharp is an optional dependency, loaded only here.
 */

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { Endpoint } from '@baack-software/baack-ts-client';
import { parseEntityName, readEntity } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { IMAGE_SIZES } from '../../core/images.ts';
import { headerOf } from '../../core/publish.ts';
import { fingerprint, itemKey, readEntityState } from '../../core/state.ts';
import { checked, flag, int, need, plan, str, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { isPublished, PAGE_OPTIONS, pageLocator } from './shared.ts';

const WEBP_QUALITY = 82;
const FORMATS = new Set(['png', 'jpeg', 'webp', 'gif', 'avif', 'tiff']);
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

type Sharp = typeof import('sharp')['default'];

async function loadSharp(): Promise<Sharp> {
  try {
    return (await import('sharp')).default;
  } catch {
    throw new BaackMcpError('SHARP_MISSING', 'upload-image needs sharp, an optional dependency of the baack command: npm install sharp.');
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
    source: { path, format: meta.format, width: meta.width, height: meta.height, bytes: info.size, sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}

export const uploadImageTool: Tool = {
  name: 'upload-image',
  area: 'content',
  summary: 'Resizes a local image to three WebP widths and saves it on an image item as a draft. Never publishes.',
  options: {
    ...PAGE_OPTIONS,
    name: { type: 'string', help: 'The image item\'s name, such as hero_image.' },
    'sort-order': { type: 'string', help: 'Its sort order (default 0).' },
    file: { type: 'string', help: 'The local image file: PNG, JPEG, WebP, GIF, AVIF or TIFF.' },
    'alt-text': { type: 'string', help: 'What the image shows, for people who can\'t see it.' },
    'allow-live': { type: 'boolean', help: 'A new image item on a published page goes live at once. Only after a publisher\'s yes.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const name = need(ctx, values, 'name');
    const sortOrder = int(ctx, values, 'sort-order') ?? 0;
    const altText = str(ctx, values, 'alt-text') ?? '';
    const { source } = await readSource(need(ctx, values, 'file'));
    const entity = await readEntity(ctx.client, pageLocator(ctx, values));
    const state = await readEntityState(ctx.client, entity.urn);
    const path = parseEntityName(entity.name).path ?? entity.name;
    const key = itemKey('image', name, sortOrder);
    const item = state.items.get(key);
    const live = isPublished(entity.status);
    const blocked: string[] = [];
    const warnings: string[] = [];
    if (!altText.trim()) blocked.push('Give --alt-text: what the image shows, for people who can\'t see it.');

    let action: 'create' | 'new-version';
    if (!item) {
      action = 'create';
      if (live) {
        if (!flag(ctx, values, 'allow-live')) {
          blocked.push(`${path} has no image ${name}:${sortOrder}, and it is published: a new image item is LIVE AT ONCE. Only someone allowed to publish can agree (--allow-live).`);
        }
        warnings.push(`THIS IMAGE GOES LIVE AT ONCE: ${path} is published, and a new item has no draft.`);
      }
    } else {
      action = 'new-version';
      if (item.hasDraft) {
        warnings.push(
          `${path} ${key}: a draft is already waiting, so this saves on top of it. Publishing takes the newest version and skips the earlier draft (it stays in the history): tell whoever saved it.`,
        );
      }
      if (!item.verified) warnings.push(`${key}'s history couldn't be read, so a draft may be waiting that this replaces.`);
      if (live) warnings.push(`${path} is published: the new image is a draft until a publisher publishes the page.`);
      if (item.latest['altText'] && item.latest['altText'] !== altText) warnings.push(`The alt text changes from "${String(item.latest['altText'])}".`);
    }
    const sizes = IMAGE_SIZES.map(({ size, width }) => ({ size, width: Math.min(width, source.width) }));
    const made = plan(
      ctx,
      'upload-image',
      { page: entity.urn, name, sortOrder, altText, allowLive: flag(ctx, values, 'allow-live') },
      {
        page: headerOf(entity),
        key,
        action,
        altText,
        source,
        sizes,
        ...(item ? { current: { src: item.latest['src'] ?? null, mediumSrc: item.latest['mediumSrc'] ?? null, largeSrc: item.latest['largeSrc'] ?? null, altText: item.latest['altText'] ?? null } } : {}),
      },
      fingerprint(state),
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);

    const { bytes } = await readSource(need(ctx, values, 'file'));
    const sharp = await loadSharp();
    const files = await Promise.all(
      IMAGE_SIZES.map(async ({ size, width }) => ({
        size,
        data: await sharp(bytes).resize({ width, withoutEnlargement: true }).webp({ quality: WEBP_QUALITY }).toBuffer(),
      })),
    );
    const log = { tool: 'upload-image', planId: made.planId };
    let target: string | undefined;
    if (action === 'create') {
      const created = await write(ctx, { ...log, action: 'create', endpoint: Endpoint.IMAGE }, () =>
        ctx.client.create<{ urn?: string }>(Endpoint.IMAGE, { name, sortOrder, altText, entity: { urn: entity.urn } }),
      );
      target = created?.urn;
    } else {
      const base = item!.latest;
      const saved = await write(ctx, { ...log, action: 'update', endpoint: Endpoint.IMAGE, urn: base.urn, before: base }, () =>
        ctx.client.update<{ urn?: string }>(Endpoint.IMAGE, base.urn!, {
          urn: base.urn,
          name,
          sortOrder,
          entity: { urn: entity.urn },
          altText,
          src: null,
          mediumSrc: null,
          largeSrc: null,
        }),
      );
      target = saved?.urn;
    }
    if (!target) throw new BaackMcpError('NO_URN', `Saving ${key} returned no URN, so no files were uploaded.`);

    const stem = basename(source.path, extname(source.path)).replace(/[^\w.-]+/g, '-');
    for (const { size, data } of files) {
      const form = new FormData();
      form.append('imageItemUrn', target);
      form.append('imageItemSize', size);
      form.append('src', new Blob([new Uint8Array(data)], { type: 'image/webp' }), `${stem}-${size.toLowerCase()}.webp`);
      await write(ctx, { ...log, action: 'upload', endpoint: Endpoint.IMAGE_FILE, urn: target, before: { size, bytes: data.length } }, () =>
        ctx.client.upload(Endpoint.IMAGE_FILE, form),
      ).catch((error: unknown) => {
        throw new BaackMcpError(
          'UPLOAD_FAILED',
          `Uploading the ${size} file to ${target} failed: ${error instanceof Error ? error.message : String(error)}. The image version is saved without all its files: plan and apply again.`,
        );
      });
    }

    const after = (await readEntityState(ctx.client, entity.urn)).items.get(key);
    return {
      applied: true,
      page: path,
      key,
      action,
      urn: after?.latest.urn ?? target,
      src: after?.latest['src'] ?? null,
      mediumSrc: after?.latest['mediumSrc'] ?? null,
      largeSrc: after?.latest['largeSrc'] ?? null,
      altText: after?.latest['altText'] ?? altText,
      draftWaiting: after?.hasDraft ?? false,
      bytes: Object.fromEntries(files.map(({ size, data }) => [size, data.length])),
    };
  },
};
