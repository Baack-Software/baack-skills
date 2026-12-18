/**
 * page-weight: the image items under a path, from each page's live view: each file's size (a HEAD request's
 * content-length, through web.ts) and type, whether every file is WebP, and the heaviest images first. Reads only; a
 * lighter image goes on as a draft with upload-image.
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { int, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { listPages, SCOPE_OPTIONS, type UnreadablePage } from './shared.ts';
import { checkAll } from './web.ts';

const SIZES = ['src', 'mediumSrc', 'largeSrc'] as const;

const isWebp = (url: string, type: string | null) => (type ? type.toLowerCase().startsWith('image/webp') : /\.webp(\?|#|$)/i.test(url));

export const pageWeightTool: Tool = {
  name: 'page-weight',
  area: 'content',
  summary: 'Image items under a path: each file\'s size, whether it\'s WebP, the heaviest first.',
  options: {
    ...SCOPE_OPTIONS,
    limit: { type: 'string', help: 'How many of the heaviest images to list (default 20).' },
  },
  write: false,
  async run(ctx, values) {
    const limit = int(ctx, values, 'limit') ?? 20;
    const unreadable: UnreadablePage[] = [];
    const pages = await listPages(ctx, { path: str(ctx, values, 'path'), language: str(ctx, values, 'language'), variant: str(ctx, values, 'variant') }, unreadable);
    const images: { page: string; language: string; variant?: string; key: string; altText: string | null; files: Partial<Record<(typeof SIZES)[number], string>> }[] = [];
    for (const page of pages) {
      const view = await ctx.client.read<Entity>(Endpoint.ENTITY_VIEW, page.urn);
      for (const image of view.images ?? []) {
        const files = Object.fromEntries(SIZES.filter((size) => typeof image[size] === 'string' && image[size]).map((size) => [size, image[size] as string]));
        images.push({ page: page.path, language: page.language, ...(page.variant ? { variant: page.variant } : {}), key: `image ${image.name}:${image.sortOrder}`, altText: image.altText ?? null, files });
      }
    }
    const answers = await checkAll([...new Set(images.flatMap((image) => Object.values(image.files)))].sort());

    const unknownSize: { url: string; reason: string }[] = [];
    const weighed = images.map((image) => {
      const files = Object.entries(image.files).map(([size, url]) => {
        const answer = answers.get(url!)!;
        if ('error' in answer) {
          unknownSize.push({ url: url!, reason: answer.error });
          return { size, url: url!, bytes: null, type: null };
        }
        if (answer.status >= 400 || answer.contentLength === null) unknownSize.push({ url: url!, reason: answer.status >= 400 ? `status ${answer.status}` : 'no content-length' });
        return { size, url: url!, bytes: answer.status >= 400 ? null : answer.contentLength, type: answer.contentType };
      });
      const sizes = files.map((file) => file.bytes ?? 0);
      return {
        page: image.page,
        language: image.language,
        ...(image.variant ? { variant: image.variant } : {}),
        key: image.key,
        altText: image.altText,
        files,
        largestBytes: sizes.length ? Math.max(...sizes) : 0,
        webp: files.length > 0 && files.every((file) => isWebp(file.url, file.type)),
        missing: SIZES.filter((size) => !image.files[size]),
      };
    });
    const heaviest = [...weighed].sort((a, b) => b.largestBytes - a.largestBytes);
    return {
      pages: pages.length,
      images: weighed.length,
      totalBytes: weighed.reduce((sum, image) => sum + image.files.reduce((inner, file) => inner + (file.bytes ?? 0), 0), 0),
      heaviest: heaviest.slice(0, limit),
      notWebp: weighed.filter((image) => image.files.length && !image.webp).map((image) => ({ page: image.page, language: image.language, ...(image.variant ? { variant: image.variant } : {}), key: image.key })),
      noFiles: weighed.filter((image) => !image.files.length).map((image) => ({ page: image.page, language: image.language, ...(image.variant ? { variant: image.variant } : {}), key: image.key })),
      ...(unknownSize.length ? { unknownSize } : {}),
      ...(unreadable.length ? { unreadable } : {}),
    };
  },
};
