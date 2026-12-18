/**
 * create-translation: creates an unpublished page in another language from an existing one: the same path, variant,
 * item names, kinds and sort orders. Translated values come in --input; every other wording item (text, markdown,
 * template, link) is copied from the source's live value as a starting point and flagged as untranslated. Numbers,
 * dates, money and JSON are copied as they are, and each price copied is listed with its currency and a warning, since
 * another language often means another market; a reference points at the target language's page at the same path, or
 * is left out; images are left out (upload-image, after).
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { parseEntityName, readEntity } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { findEntity } from '../../core/publish.ts';
import { readEntityState } from '../../core/state.ts';
import type { ItemInput } from '../../core/sync.ts';
import { fieldsOf, isValueKind } from '../../core/values.ts';
import { need } from '../support.ts';
import type { Tool } from '../types.ts';
import { applyCreate, itemsFrom, planCreate } from './create-page.ts';
import { PAGE_OPTIONS, pageLocator } from './shared.ts';

const WORDING = new Set(['text', 'markdown', 'template', 'link']);

export const createTranslationTool: Tool = {
  name: 'create-translation',
  area: 'content',
  summary: 'Creates an unpublished page in another language from an existing one, with the same item names.',
  options: {
    ...PAGE_OPTIONS,
    'target-language': { type: 'string', help: 'The new page\'s language, such as de-DE.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const source = await readEntity(ctx.client, pageLocator(ctx, values));
    const target = need(ctx, values, 'target-language');
    if (target.toLowerCase() === source.language.toLowerCase()) throw new BaackMcpError('BAD_ARGUMENT', `The source is in ${source.language} already.`);
    const path = parseEntityName(source.name).path;
    if (!path) throw new BaackMcpError('BAD_ARGUMENT', `${source.name} isn't page content, so it has no path to translate at.`);
    const variant = source.variant ?? '';
    const state = await readEntityState(ctx.client, source.urn);

    const blocked: string[] = [];
    const given = ctx.input['items'] === undefined ? [] : itemsFrom(ctx.input['items'], blocked);
    const translated = new Map(given.map((item) => [`${item.kind} ${item.name}:${item.sortOrder ?? 0}`, item]));
    const items: ItemInput[] = [];
    const untranslated: string[] = [];
    const pricesCopied: { key: string; currency: string | null; value: number | null }[] = [];
    const notCopied: { key: string; reason: string }[] = [];
    const fromSource = new Set<string>();

    for (const item of [...state.items.values()].sort((a, b) => a.key.localeCompare(b.key))) {
      fromSource.add(item.key);
      const own = translated.get(item.key);
      if (own) {
        items.push(own);
        continue;
      }
      if (!isValueKind(item.kind)) {
        notCopied.push({ key: item.key, reason: 'An image: add it with upload-image once the page exists.' });
        continue;
      }
      const fields = fieldsOf(item.kind, item.live);
      if (item.kind === 'reference') {
        const to = (fields['entityReference'] as { urn?: string } | undefined)?.urn;
        const referenced = to ? await ctx.client.read<Entity>(Endpoint.ENTITY_VIEW, to).catch(() => undefined) : undefined;
        const refPath = referenced ? parseEntityName(referenced.name).path : undefined;
        const there = refPath ? await findEntity(ctx.client, { path: refPath, language: target, variant }) : undefined;
        if (!there) {
          notCopied.push({ key: item.key, reason: `It refers to ${refPath ?? to}, which has no ${target} page.` });
          continue;
        }
        items.push({ kind: 'reference', name: item.name, sortOrder: item.sortOrder, entityUrn: there.urn });
        continue;
      }
      items.push({ kind: item.kind, name: item.name, sortOrder: item.sortOrder, ...fields } as ItemInput);
      if (WORDING.has(item.kind)) untranslated.push(item.key);
      if (item.kind === 'money') {
        const unitValue = fields['unitValue'];
        pricesCopied.push({
          key: item.key,
          currency: typeof fields['currencyCode'] === 'string' ? fields['currencyCode'] : null,
          value: typeof unitValue === 'number' ? unitValue / 100 : null,
        });
      }
    }
    const added = given.filter((item) => !fromSource.has(`${item.kind} ${item.name}:${item.sortOrder ?? 0}`)).map((item) => `${item.kind} ${item.name}:${item.sortOrder ?? 0}`);

    const warnings: string[] = [];
    if (untranslated.length) warnings.push(`${untranslated.length} items are copied in ${source.language}, untranslated: translate them before review.`);
    if (pricesCopied.length) {
      const currencies = [...new Set(pricesCopied.map((price) => price.currency ?? 'no currency'))].join(', ');
      warnings.push(
        `${pricesCopied.length} prices are copied as they are, in ${currencies}, from the ${source.language} page. ` +
          `If ${target} readers pay in another currency or at other prices, give the ${target} prices in --input; otherwise confirm these are right for ${target}.`,
      );
    }
    if (added.length) warnings.push(`These items aren't on the source page: ${added.join(', ')}.`);
    const args = { entity: { path, language: target, variant }, items, createEntity: true };
    const { made, syncPlanId } = await planCreate(
      ctx,
      'create-translation',
      args,
      { source: { urn: source.urn, path, language: source.language, variant }, untranslated, pricesCopied, notCopied, added },
      { blocked, warnings },
    );
    if (!apply) return { ...made, note: 'The translation is created unpublished: a publisher publishes it in Baack.' };
    return { ...(await applyCreate(ctx, args, made, apply, syncPlanId)), untranslated, pricesCopied, notCopied };
  },
};
