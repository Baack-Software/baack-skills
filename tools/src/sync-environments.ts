/**
 * sync-environments: copies what a person picked from a comparison into the target environment. Plan, then apply with
 * the plan's id; apply plans again and refuses if either environment changed since.
 *
 * - Writes in the target only. The source is read, never written.
 * - A page the target doesn't have is created unpublished, with the picked items.
 * - A changed item gets a new version in the target: a draft on a published page. Where a draft is
 *   already waiting there, the new one goes on top of it, with a warning.
 * - A new item on a published target page is live at once, so the plan is refused without `allowLive`: a yes from
 *   someone allowed to publish.
 * - Never publishes, never deletes. Items only in the target are left as they are.
 * - Lists: a whole page picked is reported with the source lists it's in. With `addToLists`, it joins the target
 *   list with the same name (at the top by default). Nothing is removed from a list, and no list is created.
 * - Not copied, but listed for a person: images (their files live in each company's storage), references to pages the
 *   target doesn't have yet, a change of kind, `published` dates unless asked, and values naming the source
 *   environment unless the person confirms each (`confirm`).
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { FileAudit, recorded } from './core/audit.ts';
import { normalisePath, parseEntityName } from './core/entities.ts';
import { BaackMcpError } from './core/errors.ts';
import { checkApply, planIdOf, type PlanBase } from './core/plan.ts';
import type { WriteContext } from './core/publish.ts';
import { fingerprint, type ItemState } from './core/state.ts';
import { fieldsOf, isValueKind, showValue, type ValueKind } from './core/values.ts';
import { createItem, saveVersion } from './core/writes.ts';
import { addToList, listFingerprint, readLists, type NamedList, type PlannedMembership } from './list-membership.ts';
import { compareDetailed, isUnder, type DetailedComparison, type DetailedPage, type Environment, type ItemDiff } from './compare.ts';

const TOOL = 'sync-environments';

export interface SyncEnvironmentsArgs {
  /**
   * What to copy, each `<path>`, `<path>/*` (the pages under it), or either with `#<item>`: an item's name, `name:sortOrder`
   * or `kind name:sortOrder`. Such as `/sectors/vets`, `/sectors/*`, `/sectors/vets#hero_title`.
   */
  select: string[];
  language?: string | undefined;
  variant?: string | undefined;
  /** Copy the source's live values (default) or its latest, drafts included. */
  sourceVersion?: 'live' | 'latest' | undefined;
  /** `<path>#<item>`: values naming the source environment that the person has checked and wants copied. */
  confirm?: string[] | undefined;
  /** Someone allowed to publish agreed: new items on published target pages, live at once. */
  allowLive?: boolean | undefined;
  /** Copy `published` date-time items too. */
  publishedDates?: boolean | undefined;
  /** Add whole pages picked to the target lists named as the source lists they're in: all of them, or these names. */
  addToLists?: true | string[] | undefined;
  /** Where in a target list: top (first, the default) or bottom. */
  listPosition?: 'top' | 'bottom' | undefined;
}

interface Selector {
  raw: string;
  path: string;
  under: boolean;
  item?: string | undefined;
}

export interface PlannedWrite {
  key: string;
  value: unknown;
  /** For a save: the target's newest value before it. */
  from?: unknown;
  /** Live at once: a new item on a published page. */
  live?: boolean;
}

export interface PlannedPage {
  path: string;
  language: string;
  variant: string;
  /** What happens to the page: created (unpublished), items written, or nothing. */
  action: 'create page' | 'write items' | 'nothing';
  targetStatus: string | null;
  create: PlannedWrite[];
  /** New versions of changed items: drafts on a published page. */
  save: PlannedWrite[];
  skipped: { key: string; reason: string }[];
  unchanged: number;
}

export interface SyncEnvironmentsPlan extends PlanBase {
  source: { profile: string; company: string; api: string; values: 'live' | 'latest' };
  target: { profile: string; company: string; api: string };
  pages: PlannedPage[];
  /** The source lists each whole page picked is in, and what happens in the target's list of that name. */
  lists: PlannedMembership[];
  /** What's left for a person after applying: publishing, images, references. */
  forAPerson: string[];
}

interface Planned {
  plan: SyncEnvironmentsPlan;
  detailed: DetailedComparison;
  /** The fields to write, by `<page key>|<item key>`. */
  fields: Map<string, Record<string, unknown>>;
  /** Pages to add, by target list URN, in order. */
  listAdds: Map<string, string[]>;
}

export async function planSyncEnvironments(source: Environment, target: Environment, args: SyncEnvironmentsArgs) {
  return (await makePlan(source, target, args)).plan;
}

async function makePlan(source: Environment, target: Environment, args: SyncEnvironmentsArgs): Promise<Planned> {
  const blocked: string[] = [];
  const warnings: string[] = [];
  if (source.companyUrn === target.companyUrn) {
    throw new BaackMcpError('SAME_COMPANY', `The source and the target are the same company (${source.companyUrn}).`);
  }
  if (!args.select.length) throw new BaackMcpError('NOTHING_SELECTED', 'Pick what to copy: --select <path>[#<item>].');
  const selectors = args.select.map(parseSelector);
  const confirmed = (args.confirm ?? []).map(parseSelector);
  const values = args.sourceVersion ?? 'live';

  const detailed = await compareDetailed(source, target, {
    ...(args.language ? { language: args.language } : {}),
    ...(args.variant !== undefined ? { variant: args.variant } : {}),
    sourceVersion: values,
    includeSame: true,
    pageFilter: (path) => selectors.some((selector) => pageMatches(selector, path)),
  });

  for (const selector of selectors) {
    if (!detailed.pages.some((page) => page.from && pageMatches(selector, page.diff.path))) {
      blocked.push(`${selector.raw} matches no page in ${source.label}${args.language ? ` in ${args.language}` : ''}.`);
    }
  }

  const fields = new Map<string, Record<string, unknown>>();
  const pages: PlannedPage[] = [];
  const forAPerson: string[] = [];
  for (const page of detailed.pages) {
    const { diff } = page;
    const where = `${diff.path} (${diff.language}${diff.variant ? `, ${diff.variant}` : ''})`;
    const planned: PlannedPage = {
      path: diff.path,
      language: diff.language,
      variant: diff.variant,
      action: 'nothing',
      targetStatus: diff.targetStatus ?? null,
      create: [],
      save: [],
      skipped: [],
      unchanged: 0,
    };
    pages.push(planned);
    if (!page.from) {
      planned.skipped.push({ key: '(page)', reason: `Only in ${target.label}: left alone.` });
      continue;
    }
    const published = !!page.to && isPublished(diff.targetStatus);
    const picked = diff.items.filter((item) => selectors.some((selector) => pageMatches(selector, diff.path) && itemMatches(selector, item.key)));
    const pathOnly = (list: Selector[], item: ItemDiff) => list.some((selector) => selector.path === diff.path && !selector.under && !!selector.item && itemMatches(selector, item.key));

    for (const item of picked) {
      const skip = (reason: string) => planned.skipped.push({ key: item.key, reason });
      const sourceItem = page.fromState?.items.get(item.key);
      if (item.state === 'only in target') continue;
      if (item.state === 'same' || item.state === 'same as a waiting draft') {
        planned.unchanged += 1;
        continue;
      }
      if (!sourceItem) continue;
      if (item.state === 'kind differs') {
        skip(`${target.label} has it as another kind: a person decides.`);
        continue;
      }
      if (sourceItem.kind === 'image') {
        skip(`An image: upload its file in ${target.label} (upload-image).`);
        forAPerson.push(`Upload the image ${item.key} on ${where} in ${target.label}.`);
        continue;
      }
      if (sourceItem.kind === 'dateTime' && sourceItem.name === 'published' && !args.publishedDates) {
        skip('A published date: copied only with --published-dates.');
        continue;
      }
      if (item.blocked) {
        const reason = item.notes?.find((note) => note.startsWith('Blocked')) ?? 'Blocked.';
        skip(`${reason.replace(/^Blocked: /, '')} Then sync again.`);
        forAPerson.push(`${item.key} on ${where}: ${reason.replace(/^Blocked: /, '')}`);
        continue;
      }
      if (item.check && !pathOnly(confirmed, item)) {
        skip(`Its value names ${source.label}'s company or API. Check it, then --confirm '${diff.path}#${item.key}'.`);
        continue;
      }
      const write = writeFields(detailed, sourceItem, values);
      if (!write) {
        skip('Its kind has no value this tool copies.');
        continue;
      }
      fields.set(`${pageId(page)}|${item.key}`, write.fields);
      if (!sourceItem.verified) warnings.push(`${item.key} on ${where}: its history in ${source.label} couldn't be read, so its live value is the view's.`);
      if (item.state === 'new') {
        planned.create.push({ key: item.key, value: write.shown, ...(published ? { live: true } : {}) });
      } else {
        const targetItem = page.toState?.items.get(item.key);
        planned.save.push({ key: item.key, value: write.shown, from: targetItem ? show(targetItem) : null });
        if (targetItem?.hasDraft) {
          warnings.push(
            `${item.key} on ${where}: a draft is already waiting in ${target.label}, so this saves on top of it. Publishing takes the newest version and skips the earlier draft (it stays in the history): tell whoever saved it.`,
          );
        }
        if (targetItem && !targetItem.verified) warnings.push(`${item.key} on ${where}: its history in ${target.label} couldn't be read, so a waiting draft can't be ruled out.`);
      }
    }

    if (!page.to) planned.action = 'create page';
    else if (planned.create.length || planned.save.length) planned.action = 'write items';

    const live = planned.create.filter((write) => write.live);
    if (live.length && !args.allowLive) {
      blocked.push(
        `${where} is published in ${target.label}, so ${live.length} new item(s) would be live at once: ` +
          `${live.map((write) => write.key).join(', ')}. Pass --allow-live once someone allowed to publish agrees, or leave them out.`,
      );
    }
    if (planned.action === 'create page') {
      forAPerson.push(`Publish ${where} in ${target.label} when it's ready: it's created unpublished.`);
    } else if (planned.save.length && published) {
      forAPerson.push(`Review and publish the ${planned.save.length} draft(s) on ${where} in ${target.label} (someone allowed to publish).`);
    }
  }

  // Lists: for whole pages picked.
  const position = args.listPosition ?? 'top';
  const lists: PlannedMembership[] = [];
  const listAdds = new Map<string, string[]>();
  const listState: unknown[] = [];
  const wholePages = detailed.pages.filter(
    (page) => page.from && selectors.some((selector) => !selector.item && pageMatches(selector, page.diff.path)),
  );
  if (wholePages.length) {
    const [sourceLists, targetLists] = await Promise.all([readLists(source), readLists(target)]);
    const byName = new Map<string, NamedList[]>();
    for (const list of targetLists) byName.set(list.short, [...(byName.get(list.short) ?? []), list]);
    for (const page of wholePages) {
      const { diff } = page;
      const where = `${diff.path} (${diff.language}${diff.variant ? `, ${diff.variant}` : ''})`;
      for (const list of sourceLists.filter((l) => l.entries.some((entry) => entry.entityUrn === page.from!.urn))) {
        listState.push(listFingerprint(list));
        const base = { list: list.short, path: diff.path, language: diff.language, variant: diff.variant };
        const matches = byName.get(list.short) ?? [];
        if (matches.length > 1) {
          blocked.push(`${target.label} has ${matches.length} lists named ${list.short}: a person picks one.`);
          continue;
        }
        const match = matches[0];
        if (!match) {
          lists.push({ ...base, action: 'no such list in target' });
          forAPerson.push(`${where} is in the list ${list.short} in ${source.label}, which ${target.label} doesn't have.`);
          continue;
        }
        listState.push(listFingerprint(match));
        if (page.to && match.entries.some((entry) => entry.entityUrn === page.to!.urn)) {
          lists.push({ ...base, action: 'already there' });
        } else if (!args.addToLists || (Array.isArray(args.addToLists) && !args.addToLists.includes(list.short))) {
          lists.push({ ...base, action: 'not asked' });
        } else {
          lists.push({ ...base, action: 'add', position });
          listAdds.set(match.urn, [...(listAdds.get(match.urn) ?? []), pageId(page)]);
          const planned = pages.find((p) => p.path === diff.path && p.language === diff.language && p.variant === diff.variant);
          if (planned?.action === 'create page' || !isPublished(diff.targetStatus)) {
            warnings.push(`${where} is unpublished in ${target.label}: the list ${list.short} will name it before it's live.`);
          }
        }
      }
    }
    if (Array.isArray(args.addToLists)) {
      for (const name of args.addToLists) {
        if (!lists.some((entry) => entry.list === name)) blocked.push(`No page picked is in a list named ${name} in ${source.label}.`);
      }
    }
  } else if (args.addToLists) {
    blocked.push('Lists hold whole pages: pick a page without #<item> to add it to lists.');
  }

  const changes = {
    source: { profile: source.label, company: source.companyUrn, api: source.apiUrl, values },
    target: { profile: target.label, company: target.companyUrn, api: target.apiUrl },
    pages,
    lists,
    forAPerson,
  };
  const state = [detailed.pages.map((page) => [pageId(page), fingerprint(page.fromState), fingerprint(page.toState)]), listState];
  const plan: SyncEnvironmentsPlan = {
    planId: planIdOf({ tool: TOOL, args, apiUrl: `${source.apiUrl} ${target.apiUrl}`, changes, state }),
    tool: TOOL,
    ...changes,
    blocked,
    warnings,
  };
  return { plan, detailed, fields, listAdds };
}

export async function applySyncEnvironments(
  source: Environment,
  target: Environment,
  ctx: WriteContext,
  args: SyncEnvironmentsArgs,
  planId: string | undefined,
) {
  if (ctx.client !== target.client) throw new BaackMcpError('WRONG_CLIENT', 'Writes go to the target only.');
  const planned = await makePlan(source, target, args);
  const plan = checkApply(planned.plan, planId);
  const log = { tool: TOOL, planId: plan.planId };
  const results: { path: string; language: string; variant: string; entityUrn: string; createdPage: boolean; created: string[]; saved: string[] }[] = [];

  for (const page of plan.pages) {
    if (page.action === 'nothing') continue;
    const detail = planned.detailed.pages.find((entry) => entry.diff.path === page.path && entry.diff.language === page.language && entry.diff.variant === page.variant)!;
    let entityUrn = detail.to?.urn;
    if (!entityUrn) entityUrn = await createPage(ctx, log, target, page);
    const done = { path: page.path, language: page.language, variant: page.variant, entityUrn, createdPage: !detail.to, created: [] as string[], saved: [] as string[] };
    results.push(done);
    for (const write of page.create) {
      const kind = write.key.split(' ')[0] as ValueKind;
      const { name, sortOrder } = parseKey(write.key);
      await createItem(ctx, log, { kind, name, sortOrder, key: write.key }, planned.fields.get(`${pageId(detail)}|${write.key}`)!, entityUrn);
      done.created.push(write.key);
    }
    for (const write of page.save) {
      const targetItem = detail.toState!.items.get(write.key)!;
      await saveVersion(
        ctx,
        log,
        { kind: targetItem.kind as ValueKind, name: targetItem.name, sortOrder: targetItem.sortOrder, key: write.key },
        targetItem.latest,
        planned.fields.get(`${pageId(detail)}|${write.key}`)!,
        entityUrn,
      );
      done.saved.push(write.key);
    }
  }

  // Lists, once every page exists in the target.
  const urnOf = new Map<string, string>();
  for (const page of planned.detailed.pages) if (page.to) urnOf.set(pageId(page), page.to.urn);
  for (const result of results) urnOf.set(`${result.path}\u0000${result.language}\u0000${result.variant}`, result.entityUrn);
  const listed: { list: string; added: { urn: string; sortOrder: number }[] }[] = [];
  for (const [listUrn, ids] of planned.listAdds) {
    const urns = ids.map((id) => urnOf.get(id)).filter((urn): urn is string => !!urn);
    listed.push({ list: listUrn, added: await addToList(ctx, log, listUrn, urns, args.listPosition ?? 'top') });
  }

  // Check: compare again; every item written now matches the source in the target's newest version.
  const after = await compareDetailed(source, target, {
    ...(args.language ? { language: args.language } : {}),
    ...(args.variant !== undefined ? { variant: args.variant } : {}),
    sourceVersion: args.sourceVersion ?? 'live',
    includeSame: true,
    pageFilter: (path) => results.some((result) => result.path === path),
  });
  const mismatched: string[] = [];
  for (const result of results) {
    const page = after.pages.find((entry) => entry.diff.path === result.path && entry.diff.language === result.language && entry.diff.variant === result.variant);
    for (const key of [...result.created, ...result.saved]) {
      const state = page?.diff.items.find((item) => item.key === key)?.state;
      if (state !== 'same' && state !== 'same as a waiting draft') mismatched.push(`${result.path} ${key}`);
    }
  }
  if (mismatched.length) {
    throw new BaackMcpError('VERIFY_FAILED', `After writing, these still differ from ${source.label}: ${mismatched.join(', ')}.`, { results });
  }

  return {
    applied: true,
    source: plan.source,
    target: plan.target,
    pages: results,
    ...(listed.length ? { lists: plan.lists.filter((entry) => entry.action === 'add') } : {}),
    skipped: plan.pages.flatMap((page) => page.skipped.map((skip) => ({ path: page.path, language: page.language, ...skip }))),
    forAPerson: plan.forAPerson,
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}

async function createPage(ctx: WriteContext, log: { tool: string; planId: string }, target: Environment, page: PlannedPage): Promise<string> {
  const created = await recorded(ctx.audit, { ...log, action: 'create-entity', endpoint: Endpoint.ENTITY }, () =>
    ctx.client.create<Entity>(Endpoint.ENTITY, {
      owner: { urn: target.companyUrn },
      status: 'DRAFT_UNPUBLISHED',
      name: page.path,
      language: page.language,
      variant: page.variant,
    }),
  );
  if (!created?.urn) throw new BaackMcpError('CREATE_FAILED', `Creating ${page.path} returned no URN.`);
  if (parseEntityName(created.name).path !== page.path) {
    throw new BaackMcpError('CREATE_FAILED', `${page.path} was created as ${created.name}.`);
  }
  return created.urn;
}

/** The fields to write for a source item, with a reference pointed at the target's page. */
function writeFields(detailed: DetailedComparison, item: ItemState, values: 'live' | 'latest'): { fields: Record<string, unknown>; shown: unknown } | undefined {
  const version = values === 'latest' ? item.latest : item.live;
  if (item.kind === 'reference') {
    const urn = (version['entityReference'] as { urn?: string } | undefined)?.urn;
    const mapped = urn ? detailed.targetUrnForSourceUrn.get(urn) : undefined;
    if (!mapped) return undefined;
    return { fields: { entityReference: { urn: mapped } }, shown: mapped };
  }
  if (!isValueKind(item.kind)) return undefined;
  const fields = fieldsOf(item.kind, version);
  return { fields, shown: showValue(item.kind, fields) };
}

function show(item: ItemState): unknown {
  if (item.kind === 'reference') return (item.latest['entityReference'] as { urn?: string } | undefined)?.urn ?? null;
  return isValueKind(item.kind) ? showValue(item.kind, fieldsOf(item.kind, item.latest)) : null;
}

function isPublished(status: string | undefined): boolean {
  return !!status && status.startsWith('PUBLISHED');
}

function pageId(page: DetailedPage): string {
  return `${page.diff.path}\u0000${page.diff.language}\u0000${page.diff.variant}`;
}

function parseSelector(raw: string): Selector {
  const hash = raw.indexOf('#');
  const pagePart = (hash < 0 ? raw : raw.slice(0, hash)).trim();
  const item = hash < 0 ? undefined : raw.slice(hash + 1).trim() || undefined;
  const under = pagePart.endsWith('/*');
  if (!pagePart.startsWith('/')) throw new BaackMcpError('BAD_SELECTION', `A selection starts with a page path, such as /sectors/vets: ${JSON.stringify(raw)}`);
  return { raw, path: normalisePath(under ? pagePart.slice(0, -2) : pagePart), under, item };
}

function pageMatches(selector: Selector, path: string): boolean {
  return selector.under ? isUnder(path, selector.path) && path !== selector.path : path === selector.path;
}

function itemMatches(selector: Selector, key: string): boolean {
  if (!selector.item) return true;
  const { name, sortOrder } = parseKey(key);
  return selector.item === key || selector.item === `${name}:${sortOrder}` || selector.item === name;
}

function parseKey(key: string): { name: string; sortOrder: number } {
  const match = /^\S+ (.+):(\d+)$/.exec(key);
  if (!match) throw new BaackMcpError('BAD_KEY', `Not an item key: ${key}`);
  return { name: match[1]!, sortOrder: Number(match[2]) };
}
