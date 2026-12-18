/**
 * replace-in-content: changes one fact (a phrase, an address) across pages, as drafts, through the core's
 * replace_in_content, so the wording around it stays the editors'. Either finds the phrase itself (--find and
 * --replace-with, in every text, markdown, template and link item under --path, at each item's newest version, and
 * reporting live text a waiting draft has already taken the phrase out of), or
 * takes exact changes in --input. An item where the phrase is there more than once is skipped, to change by hand. An
 * item with a draft already waiting gets the change on top of that draft, and the plan says so. Never publishes.
 */

import { parseEntityName } from '../../core/entities.ts';
import { BaackMcpError } from '../../core/errors.ts';
import { applyReplace, planReplace, replaced, type Change, type EntityChanges, type ReplaceArgs } from '../../core/replace.ts';
import { readEntityState } from '../../core/state.ts';
import { checked, flag, list, plan, str } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import { isPublished, listPages, locatorOf, SCOPE_OPTIONS, type UnreadablePage } from './shared.ts';

const SCANNED = ['text', 'markdown', 'template', 'link'] as const;
type Scanned = (typeof SCANNED)[number];

const count = (value: string, phrase: string) => (phrase ? value.split(phrase).length - 1 : 0);

/** Finds the phrase in the pages in scope, answering the core's changes and the items skipped. */
async function scan(ctx: ToolContext, values: Values, find: string, to: string) {
  const names = list(ctx, values, 'item');
  const kind = str(ctx, values, 'kind');
  if (kind && !(SCANNED as readonly string[]).includes(kind)) throw new BaackMcpError('BAD_ARGUMENT', `--kind is one of ${SCANNED.join(', ')}: ${kind}`);
  const unreadable: UnreadablePage[] = [];
  const pages = await listPages(ctx, { path: str(ctx, values, 'path'), language: str(ctx, values, 'language'), variant: str(ctx, values, 'variant') }, unreadable);
  const entities: EntityChanges[] = [];
  const skipped: { page: string; language: string; key: string; reason: string }[] = [];
  for (const page of pages) {
    const state = await readEntityState(ctx.client, page.urn);
    const changes: Change[] = [];
    for (const item of state.items.values()) {
      if (!(SCANNED as readonly string[]).includes(item.kind)) continue;
      if (kind && item.kind !== kind) continue;
      if (names.length && !names.includes(item.name)) continue;
      const base = { kind: item.kind as Scanned, name: item.name, sortOrder: item.sortOrder, from: find, to };
      const fields = item.kind === 'link' ? (['text', 'href'] as const) : (['value'] as const);
      for (const field of fields) {
        const value = String(item.latest[field] ?? '');
        // A waiting draft that no longer holds the phrase hides it on the live page: changing the draft can't reach
        // it, and publishing the draft as it is removes it. Report it, rather than miss it.
        if (item.hasDraft) {
          const live = String(item.live[field] ?? '');
          const inLive = field === 'href' ? 'value' in replaced(live, 'href', find, to) : count(live, find) > 0;
          const inDraft = field === 'href' ? 'value' in replaced(value, 'href', find, to) : count(value, find) > 0;
          if (inLive && !inDraft) {
            skipped.push({
              page: page.path,
              language: page.language,
              key: item.key,
              reason: `"${find}" is in the live ${field}, but not in the draft waiting to replace it: publishing that draft takes it out. Check the draft with whoever saved it (get-history).`,
            });
            continue;
          }
        }
        if (field === 'href') {
          if ('value' in replaced(value, 'href', find, to)) changes.push({ ...base, field });
          continue;
        }
        // Replaced already, when the new text holds the old (40 to 40.00): changing it again would repeat it.
        if (to.includes(find) && value.includes(to)) continue;
        const times = count(value, find);
        if (times === 1) changes.push({ ...base, field });
        else if (times > 1) skipped.push({ page: page.path, language: page.language, key: item.key, reason: `"${find}" is in its ${field} ${times} times: change it by hand (save-drafts).` });
      }
    }
    if (changes.length) entities.push({ entity: { urn: page.urn }, changes });
  }
  return { entities, skipped, unreadable, pagesRead: pages.length };
}

function fromInput(ctx: ToolContext, values: Values): EntityChanges[] {
  const pages = ctx.input['pages'];
  if (!Array.isArray(pages)) return [];
  return pages.map((entry: { page?: string; language?: string; variant?: string; changes?: Change[] }) => ({
    entity: locatorOf(entry.page, entry.language ?? str(ctx, values, 'language'), entry.variant ?? str(ctx, values, 'variant')),
    changes: entry.changes ?? [],
  }));
}

export const replaceInContentTool: Tool = {
  name: 'replace-in-content',
  area: 'content',
  summary: 'Changes one fact (a phrase, an address) across pages, as drafts.',
  options: {
    ...SCOPE_OPTIONS,
    find: { type: 'string', help: 'The exact phrase or address to replace.' },
    'replace-with': { type: 'string', help: 'What replaces it.' },
    item: { type: 'string', multiple: true, help: 'Only items with these names (repeatable).' },
    kind: { type: 'string', help: 'Only items of this kind: text, markdown, template or link.' },
    'allow-live': { type: 'boolean', help: 'Let --input sets create items on published pages, live at once.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const find = str(ctx, values, 'find');
    const to = str(ctx, values, 'replace-with');
    let entities = fromInput(ctx, values);
    let skipped: Awaited<ReturnType<typeof scan>>['skipped'] = [];
    let pagesRead: number | undefined;
    let unreadable: UnreadablePage[] = [];
    if (!entities.length) {
      if (find === undefined || to === undefined) {
        throw new BaackMcpError('MISSING_ARGUMENT', 'Give --find and --replace-with (with --path to narrow it), or exact changes in --input as "pages".');
      }
      if (find === to) throw new BaackMcpError('BAD_ARGUMENT', '--find and --replace-with are the same.');
      ({ entities, skipped, unreadable, pagesRead } = await scan(ctx, values, find, to));
    }
    const args: ReplaceArgs = { entities };
    const core = entities.length ? await planReplace(ctx, args) : undefined;
    const blocked = [...(core?.blocked ?? [])];
    const warnings = [...(core?.warnings ?? [])];
    for (const page of core?.entities ?? []) {
      const where = page.entity.path ?? page.entity.name;
      const creates = page.changes.filter((change) => change.action === 'create');
      if (creates.length && isPublished(page.entity.status)) {
        if (!flag(ctx, values, 'allow-live')) blocked.push(`${where} is published: creating ${creates.map((c) => c.key).join(', ')} would be LIVE AT ONCE. Needs --allow-live, after a publisher's yes.`);
        warnings.push(`${where}: ${creates.map((c) => c.key).join(', ')} GO LIVE AT ONCE.`);
      }
      if (page.changes.some((change) => change.action === 'update') && isPublished(page.entity.status)) {
        warnings.push(`${where} is published: the changes are drafts until a publisher publishes it.`);
      }
    }
    for (const page of unreadable) warnings.push(`${page.path} couldn't be read, so it wasn't searched: ${page.problem}`);
    if (!core) warnings.push(find !== undefined ? `"${find}" wasn't found in any item in scope.` : 'Nothing to change.');
    const made = plan(
      ctx,
      'replace-in-content',
      { args, find, to, allowLive: flag(ctx, values, 'allow-live') },
      {
        ...(pagesRead !== undefined ? { pagesRead } : {}),
        pages: (core?.entities ?? []).map((page) => ({
          page: page.entity.path ?? page.entity.name,
          language: page.entity.language,
          variant: page.entity.variant,
          status: page.entity.status,
          changes: page.changes,
          done: page.done,
          left: page.left,
        })),
        skipped,
        ...(unreadable.length ? { unreadable } : {}),
      },
      core?.planId ?? null,
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    if (!core) return { applied: false, reason: 'Nothing to change.' };
    const result = await applyReplace(ctx, args, core.planId);
    return {
      applied: true,
      pages: result.entities.map((page) => ({ page: page.entity, saved: page.saved })),
      skipped,
      left: core.entities.flatMap((page) => page.left.map((left) => ({ page: parseEntityName(page.entity.name).path, key: left.key }))),
    };
  },
};
