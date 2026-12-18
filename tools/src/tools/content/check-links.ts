/**
 * check-links: every link item and every link in markdown or template items under a path, from each page's live
 * content. Each distinct address is checked once (web.ts: HEAD, else GET, a timeout, a pause between) and reported as
 * broken (4xx, 5xx, unreachable), redirected (with where it ends), insecure (http:) or not checked (relative links
 * without --site, with whether Baack has a page at that path). Reads only.
 */

import { normalisePath } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { readEntityState } from '../../core/state.ts';
import { int, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { listPages, SCOPE_OPTIONS, type UnreadablePage } from './shared.ts';
import { checkAll } from './web.ts';

interface Where {
  page: string;
  language: string;
  /** The page's variant, when it isn't the default one. */
  variant?: string;
  item: string;
}

/**
 * The URL a link written on the site asks for. A root-relative link (`/pricing`) is under the site's own path, so
 * against `https://example.com/demo` it's `https://example.com/demo/pricing`, as the site serves it.
 */
export function onSite(address: string, site: string): string {
  const base = site.endsWith('/') ? site : `${site}/`;
  if (address.startsWith('/') && !address.startsWith('//')) return new URL(address.slice(1), base).toString();
  return new URL(address, base).toString();
}

const SKIPPED = /^(mailto:|tel:|sms:|javascript:|data:|#)/i;

/** The addresses in markdown or HTML: [text](url), <url>, href="url". */
export function linksIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) found.push(match[1]!);
  for (const match of text.matchAll(/<((?:https?:)?\/\/[^>\s]+)>/g)) found.push(match[1]!);
  for (const match of text.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) found.push(match[1]!);
  return found;
}

export const checkLinksTool: Tool = {
  name: 'check-links',
  area: 'content',
  summary: 'Checks every link under a path once, politely: broken, redirected, insecure, not checked.',
  options: {
    ...SCOPE_OPTIONS,
    site: { type: 'string', help: 'The site\'s address, such as https://www.example.com or https://example.com/demo, to check relative links against.' },
    limit: { type: 'string', help: 'At most this many distinct addresses (default 500).' },
  },
  write: false,
  async run(ctx, values) {
    const site = str(ctx, values, 'site');
    const limit = int(ctx, values, 'limit') ?? 500;
    if (site && !/^https?:\/\//i.test(site)) throw new BaackMcpError('BAD_ARGUMENT', `--site is an address starting https://: ${site}`);
    const unreadable: UnreadablePage[] = [];
    const pages = await listPages(ctx, { path: str(ctx, values, 'path'), language: str(ctx, values, 'language'), variant: str(ctx, values, 'variant') }, unreadable);

    // Every address, with where it is.
    const found = new Map<string, Where[]>();
    const add = (href: string, where: Where) => {
      const address = href.trim();
      if (!address || SKIPPED.test(address)) return;
      found.set(address, [...(found.get(address) ?? []), where]);
    };
    for (const page of pages) {
      const state = await readEntityState(ctx.client, page.urn);
      for (const item of state.items.values()) {
        const where: Where = { page: page.path, language: page.language, ...(page.variant ? { variant: page.variant } : {}), item: item.key };
        if (item.kind === 'link' && typeof item.live['href'] === 'string') add(item.live['href'], where);
        if ((item.kind === 'markdown' || item.kind === 'template') && typeof item.live['value'] === 'string') {
          for (const href of linksIn(item.live['value'])) add(href, where);
        }
      }
    }

    // What to request: absolute addresses, and relative ones against --site.
    const toCheck = new Map<string, string>(); // address as written > URL requested
    const notChecked: { url: string; reason: string; baackPage?: 'found' | 'missing'; where: Where[] }[] = [];
    let contentPaths: Set<string> | undefined;
    for (const [address, where] of found) {
      if (/^https?:\/\//i.test(address)) toCheck.set(address, address);
      else if (address.startsWith('//')) toCheck.set(address, `https:${address}`);
      else if (/^[a-z][a-z0-9+.-]*:/i.test(address)) notChecked.push({ url: address, reason: 'Not a web address.', where });
      else if (site) toCheck.set(address, onSite(address, site));
      else {
        contentPaths ??= new Set((await listPages(ctx)).map((page) => page.path));
        const path = normalisePath(address.split(/[?#]/)[0]!);
        notChecked.push({ url: address, reason: 'A relative link: give --site to check it.', baackPage: contentPaths.has(path) ? 'found' : 'missing', where });
      }
    }
    const addresses = [...toCheck.keys()].sort();
    const checking = addresses.slice(0, limit);
    const answers = await checkAll(checking.map((address) => toCheck.get(address)!));

    const broken = [];
    const redirected = [];
    let ok = 0;
    for (const address of checking) {
      const url = toCheck.get(address)!;
      const answer = answers.get(url)!;
      const where = found.get(address)!;
      const shown = url === address ? { url } : { url, written: address };
      if ('error' in answer) broken.push({ ...shown, error: answer.error, where });
      else if (answer.status >= 400) broken.push({ ...shown, status: answer.status, ...(answer.redirected ? { finalUrl: answer.url } : {}), where });
      else if (answer.redirected || (answer.url && answer.url !== url)) redirected.push({ ...shown, finalUrl: answer.url, status: answer.status, where });
      else ok += 1;
    }
    const insecure = [...found.entries()].filter(([address]) => /^http:\/\//i.test(address)).map(([url, where]) => ({ url, where }));
    return {
      pages: pages.length,
      ...(unreadable.length ? { unreadable } : {}),
      addresses: found.size,
      checked: checking.length,
      ok,
      broken,
      redirected,
      insecure,
      notChecked,
      ...(addresses.length > limit ? { truncated: `${addresses.length - limit} addresses weren't checked: raise --limit or narrow --path.` } : {}),
    };
  },
};
