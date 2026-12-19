/**
 * sync-environments: copies what a person picked from a comparison into the target environment. Plan, then apply with
 * the plan's id; apply plans again and refuses if either environment changed since.
 *
 * - Writes in the target only. The source is read, never written.
 * - By default nothing is published, and versions keep their order: the source's published value becomes the next
 *   draft in the target, and the source's latest draft, if there is one, becomes a second draft on top of it. Drafts
 *   between the two aren't copied. An unpublished source
 *   page has only its newest values. A publish takes the newest version, so the plan names every item where that is
 *   the source's unpublished draft.
 * - With `publish`, a page published in the source is published in the target between the two: the published values
 *   go live, and the source's drafts are saved after as drafts.
 * - A publish takes every waiting draft on the page live. So the plan is refused while the target has drafts the
 *   selection doesn't replace, and a page that isn't live yet is held back while any of its items can't be copied.
 * - Never unpublishes, never deletes. Items only in the target are left as they are.
 * - A changed item gets a new version. Where a draft is already waiting in the target, the new one goes on top of it,
 *   with a warning.
 * - A new item on a published target page is live at once. Unless `publish` is taking the page live anyway,
 *   the plan is refused without `allowLive`: a yes from someone allowed to publish.
 * - Lists: a whole page picked is reported with the source lists it's in. With `addToLists`, it joins the target
 *   list with the same name (at the top by default). Nothing is removed from a list, and no list is created.
 * - Not copied, but listed for a person: images (their files live in each company's storage), references to pages the
 *   target doesn't have yet, a change of kind, `published` dates unless asked, and values naming the source
 *   environment unless the person confirms each (`confirm`).
 */

import { Endpoint, type Entity } from '@baack-software/baack-ts-client';
import { sleep } from './core/api.ts';
import { FileAudit, recorded } from './core/audit.ts';
import { normalisePath, parseEntityName } from './core/entities.ts';
import { BaackMcpError, describeError } from './core/errors.ts';
import { checkApply, planIdOf, type PlanBase } from './core/plan.ts';
import { publishEntity, PUBLISHED_KEY, type WriteContext } from './core/publish.ts';
import { fingerprint, readEntityState, type ItemState } from './core/state.ts';
import { fieldsOf, isValueKind, showValue, type ValueKind } from './core/values.ts';
import { createItem, saveVersion } from './core/writes.ts';
import { addToList, listFingerprint, readLists, type NamedList, type PlannedMembership } from './list-membership.ts';
import {
  compareDetailed,
  isPublished,
  isSameEnvironment,
  isUnder,
  namesSource,
  valuesFor,
  type DetailedComparison,
  type DetailedPage,
  type Environment,
  type ItemDiff,
  type SourceValues,
} from './compare.ts';

const TOOL = 'sync-environments';

export interface SyncEnvironmentsArgs {
  /**
   * What to copy, each `<path>`, `<path>/*` (the pages under it), or either with `#<item>`: an item's name, `name:sortOrder`
   * or `kind name:sortOrder`. Such as `/sectors/vets`, `/sectors/*`, `/sectors/vets#hero_title`.
   */
  select: string[];
  language?: string | undefined;
  variant?: string | undefined;
  /** Someone allowed to publish agreed: also publish the pages that are published in the source. Default: drafts only. */
  publish?: boolean | undefined;
  /** Copy one version of each item only: the source's live values or its newest. Default: both, in order. */
  sourceVersion?: 'live' | 'latest' | undefined;
  /** `<path>#<item>`: values naming the source environment that the person has checked and wants copied. */
  confirm?: string[] | undefined;
  /** Someone allowed to publish agreed: new items on published target pages, live at once. */
  allowLive?: boolean | undefined;
  /** Copy `published` date-time items over the target's. One the target lacks is copied anyway when the page is published. */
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
  /** What happens to the page: created, items written, only published, or nothing. */
  action: 'create page' | 'write items' | 'publish' | 'nothing';
  sourceStatus: string | null;
  targetStatus: string | null;
  create: PlannedWrite[];
  /** New versions of changed items: drafts on a published page, until it's published. */
  save: PlannedWrite[];
  /** The page is published after those writes, as it is in the source. */
  publish: boolean;
  /** Why a page published in the source isn't published here. */
  notPublished?: string;
  /** The source's waiting drafts, saved last: on top of its published values, and after any publish. */
  drafts: PlannedWrite[];
  skipped: { key: string; reason: string }[];
  unchanged: number;
}

export interface SyncEnvironmentsPlan extends PlanBase {
  /** `drafts`: nothing is published. `publish`: pages published in the source are published. */
  mode: 'drafts' | 'publish';
  source: { profile: string; company: string; api: string; values: SourceValues };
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
  if (isSameEnvironment(source, target)) {
    throw new BaackMcpError('SAME_COMPANY', `The source and the target are the same company (${source.companyUrn}) on the same API.`);
  }
  if (args.sourceVersion && args.publish) {
    throw new BaackMcpError('BAD_ARGUMENT', '--publish takes each page as it is in the source, so it can\'t be used with --source-version.');
  }
  if (!args.select.length) throw new BaackMcpError('NOTHING_SELECTED', 'Pick what to copy: --select <path>[#<item>].');
  const selectors = args.select.map(parseSelector);
  const confirmed = (args.confirm ?? []).map(parseSelector);
  /** Both versions, in order: the published value, then a newer draft. */
  const inOrder = !args.sourceVersion;
  const values: SourceValues = args.sourceVersion ?? 'match';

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
      sourceStatus: diff.sourceStatus ?? null,
      targetStatus: diff.targetStatus ?? null,
      create: [],
      save: [],
      publish: false,
      drafts: [],
      skipped: [],
      unchanged: 0,
    };
    pages.push(planned);
    if (!page.from) {
      planned.skipped.push({ key: '(page)', reason: `Only in ${target.label}: left alone.` });
      continue;
    }
    const published = !!page.to && isPublished(diff.targetStatus);
    /** The page is published in the source, and the person asked for it to be published here too. */
    const toPublish = !!args.publish && isPublished(diff.sourceStatus);
    const pageValues = valuesFor(values, diff.sourceStatus);
    const whole = selectors.some((selector) => !selector.item && pageMatches(selector, diff.path));
    /** Items whose live value in the target isn't the source's until a publish. */
    let waitsForPublish = false;
    const copied: { item: ItemDiff; sourceItem: ItemState }[] = [];
    const picked = diff.items.filter((item) => selectors.some((selector) => pageMatches(selector, diff.path) && itemMatches(selector, item.key)));
    const pathOnly = (list: Selector[], item: ItemDiff) => list.some((selector) => selector.path === diff.path && !selector.under && !!selector.item && itemMatches(selector, item.key));

    for (const item of picked) {
      const skip = (reason: string) => planned.skipped.push({ key: item.key, reason });
      const sourceItem = page.fromState?.items.get(item.key);
      if (item.state === 'only in target') continue;
      if (item.state === 'same' || item.state === 'same as a waiting draft') {
        planned.unchanged += 1;
        if (item.state === 'same as a waiting draft') waitsForPublish = true;
        if (sourceItem) copied.push({ item, sourceItem });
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
      const dateForPublish = toPublish && item.state === 'new';
      if (item.key === PUBLISHED_KEY && !args.publishedDates && !dateForPublish) {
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
      copied.push({ item, sourceItem });
      // Already live in the target, under someone's draft: that draft is left alone. Or both versions came over in an
      // earlier sync, and the newest is already the source's draft.
      if (inOrder && (item.liveSame || (!toPublish && sourceItem.hasDraft && item.latestSame))) {
        planned.unchanged += 1;
        continue;
      }
      const write = writeFields(detailed, sourceItem, pageValues);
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

    const needsPublish = !published || planned.save.length > 0 || waitsForPublish;
    if (toPublish && needsPublish) {
      const left = planned.skipped.filter((skip) => skip.key !== PUBLISHED_KEY).map((skip) => skip.key);
      if (!published && !whole) {
        planned.notPublished = 'Only some of its items were picked, and it isn\'t live in the target yet: pick the whole page to publish it.';
      } else if (!published && left.length) {
        planned.notPublished = `It isn't live in the target yet, and these weren't copied: ${left.join(', ')}. Fix them, then sync again.`;
      } else {
        planned.publish = true;
      }
    }

    /** Items whose published value is dealt with, and only the source's draft of it is left behind. */
    const draftsLeft = new Set<string>();
    // The source's own waiting drafts, saved last so a publish doesn't take them live.
    if (inOrder && isPublished(diff.sourceStatus) && !planned.notPublished) {
      for (const { item, sourceItem } of copied) {
        if (!sourceItem.hasDraft) continue;
        const draft = writeFields(detailed, sourceItem, 'latest');
        if (!draft) {
          planned.skipped.push({ key: item.key, reason: 'Its waiting draft in the source can\'t be copied as it is.' });
          continue;
        }
        const targetItem = page.toState?.items.get(item.key);
        const there = !!targetItem && !!item.latestSame;
        if (there && !planned.publish) continue;
        // The draft is checked as the published value was: it can name the source, or move a date, where that didn't.
        const leave = (reason: string) => {
          draftsLeft.add(item.key);
          planned.skipped.push({ key: item.key, reason });
        };
        if (!there && item.key === PUBLISHED_KEY && !args.publishedDates) {
          leave('The source\'s newer draft of its published date: copied only with --published-dates.');
          continue;
        }
        if (!there && namesSource(source, target, sourceItem.kind, sourceItem.latest) && !pathOnly(confirmed, item)) {
          leave(`The source's newer draft names ${source.label}'s company or API. Check it, then --confirm '${diff.path}#${item.key}'.`);
          continue;
        }
        if (planned.publish && targetItem?.hasDraft && !planned.save.some((write) => write.key === item.key)) {
          // A draft is waiting here too: the live value goes back on top, so the publish doesn't take the draft live.
          const now = writeFields(detailed, sourceItem, 'live');
          if (!now) continue;
          fields.set(`${pageId(page)}|${item.key}`, now.fields);
          planned.save.push({ key: item.key, value: now.shown, from: show(targetItem) });
        }
        const saved = planned.save.some((write) => write.key === item.key);
        if (targetItem?.hasDraft && !there && !saved && item.state !== 'same as a waiting draft') {
          warnings.push(
            `${item.key} on ${where}: ${target.label} has its own draft waiting, and ${source.label}'s draft is saved on top of it (the earlier one stays in the history): tell whoever saved it.`,
          );
        }
        fields.set(`${pageId(page)}|draft|${item.key}`, draft.fields);
        if (!planned.publish) {
          const approved = saved || !targetItem || item.state === 'same as a waiting draft';
          warnings.push(
            `${item.key} on ${where}: the newest version will be ${source.label}'s unpublished draft, and a publish takes the newest. ` +
              (approved
                ? 'To take only the published value live, publish before this draft is saved (--publish), or restore the version under it first (restore-version).'
                : `The value live in ${target.label} is already ${source.label}'s published one.`),
          );
        }
        planned.drafts.push({ key: item.key, value: draft.shown, from: writeFields(detailed, sourceItem, 'live')?.shown ?? null });
      }
    }

    if (planned.publish && page.toState) {
      const written = new Set(planned.save.map((write) => write.key));
      const matching = new Set(diff.items.filter((item) => item.state === 'same as a waiting draft' && picked.includes(item)).map((item) => item.key));
      const others = [...page.toState.items.values()].filter((item) => item.hasDraft && !written.has(item.key) && !matching.has(item.key));
      if (others.length) {
        blocked.push(
          `Publishing ${where} in ${target.label} would also take these waiting drafts live: ${others.map((item) => item.key).join(', ')}. ` +
            'Someone there publishes or replaces them first, or sync without --publish and leave publishing to them.',
        );
      }
      // A status of PUBLISHED says no draft is waiting, even where a history can't be read.
      const unknown = [...page.toState.items.values()].filter((item) => !item.verified).map((item) => item.key);
      if (unknown.length && diff.targetStatus === 'PUBLISHED_WITH_DRAFTS') {
        blocked.push(`${where} has drafts waiting in ${target.label}, and the history of ${unknown.join(', ')} couldn't be read, so they may be among them.`);
      }
      if (diff.targetStatus === 'PUBLISH') blocked.push(`A publish of ${where} in ${target.label} is already in progress.`);
      const dated = page.toState.items.has(PUBLISHED_KEY) || planned.create.some((write) => write.key === PUBLISHED_KEY);
      if (published && !dated) {
        warnings.push(`${where} has no published date item, so publishing moves the date it shows to now. If it shows a date, set it first (set-published-date).`);
      }
      const left = planned.skipped.filter((skip) => skip.key !== PUBLISHED_KEY && !draftsLeft.has(skip.key)).map((skip) => skip.key);
      if (left.length) warnings.push(`${where} is published without ${left.join(', ')}, which weren't copied.`);
    }
    if (inOrder && !isPublished(diff.sourceStatus) && published && (planned.create.length || planned.save.length)) {
      warnings.push(`${where} is unpublished in ${source.label} but published in ${target.label}: it stays live, and changes are drafts.`);
    }

    if (!page.to) planned.action = 'create page';
    else if (planned.create.length || planned.save.length || planned.drafts.length) planned.action = 'write items';
    else if (planned.publish) planned.action = 'publish';

    const live = planned.create.filter((write) => write.live);
    if (live.length && !args.allowLive && !toPublish) {
      blocked.push(
        `${where} is published in ${target.label}, so ${live.length} new item(s) would be live at once: ` +
          `${live.map((write) => write.key).join(', ')}. Pass --allow-live once someone allowed to publish agrees, or leave them out.`,
      );
    }
    const waiting = new Set([...planned.drafts, ...(planned.publish ? [] : planned.save)].map((write) => write.key)).size;
    if (planned.notPublished) {
      forAPerson.push(`${where} is published in ${source.label} but not published in ${target.label}: ${planned.notPublished}`);
    } else if (planned.action === 'create page' && !planned.publish) {
      forAPerson.push(`Publish ${where} in ${target.label} when it's ready: it's created unpublished.`);
    } else if (!published && !planned.publish && isPublished(diff.sourceStatus)) {
      forAPerson.push(`Publish ${where} in ${target.label} when it's ready: it's published in ${source.label}, and unpublished here.`);
    } else if (waiting && (published || planned.publish)) {
      forAPerson.push(`Review and publish the ${waiting} item(s) with drafts on ${where} in ${target.label} (someone allowed to publish).`);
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
          if (!planned?.publish && !isPublished(diff.targetStatus)) {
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
    mode: args.publish ? ('publish' as const) : ('drafts' as const),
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
  const results: AppliedPage[] = [];

  for (const page of plan.pages) {
    if (page.action === 'nothing') continue;
    const detail = planned.detailed.pages.find((entry) => entry.diff.path === page.path && entry.diff.language === page.language && entry.diff.variant === page.variant)!;
    let entityUrn = detail.to?.urn;
    if (!entityUrn) entityUrn = await createPage(ctx, log, target, page);
    const done: AppliedPage = {
      path: page.path, language: page.language, variant: page.variant, entityUrn, createdPage: !detail.to,
      created: [], saved: [], published: false, drafts: [],
    };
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
    if (page.publish) {
      try {
        const status = await publishEntity(ctx, TOOL, plan.planId, entityUrn);
        done.published = isPublished(status);
        if (!done.published) done.notPublished = `The publish hasn't finished: the page's status is ${status}.`;
      } catch (error) {
        // Such as a token without permission to publish: what was written waits as drafts, for a publisher.
        done.notPublished = `${target.label} refused the publish: ${describeError(error).message}`;
      }
      if (!done.published) {
        // The source's drafts would go on top of the values meant to be live, so they wait for the publish too.
        if (page.drafts.length) done.notPublished += ` The source's drafts weren't saved: ${page.drafts.map((write) => write.key).join(', ')}.`;
        continue;
      }
    }
    if (page.drafts.length) {
      const state = await readEntityState(ctx.client, entityUrn);
      for (const write of page.drafts) {
        const item = state.items.get(write.key);
        if (!item) throw new BaackMcpError('VERIFY_FAILED', `${write.key} isn't on ${page.path} after writing it.`, { results });
        await saveVersion(
          ctx,
          log,
          { kind: item.kind as ValueKind, name: item.name, sortOrder: item.sortOrder, key: write.key },
          item.latest,
          planned.fields.get(`${pageId(detail)}|draft|${write.key}`)!,
          entityUrn,
        );
        done.drafts.push(write.key);
      }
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

  // Check: compare again; every item written now matches the source: live on a page this published, and in the
  // target's newest version elsewhere. A publish can take a moment to show, so that is read again before reporting it.
  const check = () => compareDetailed(source, target, {
    ...(args.language ? { language: args.language } : {}),
    ...(args.variant !== undefined ? { variant: args.variant } : {}),
    sourceVersion: plan.source.values,
    includeSame: true,
    pageFilter: (path) => results.some((result) => result.path === path),
  });
  let mismatched: string[] = [];
  let notLiveYet: string[] = [];
  for (const delay of [0, 1_000, 3_000, 6_000]) {
    if (delay) await sleep(delay);
    const after = await check();
    mismatched = [];
    notLiveYet = [];
    for (const result of results) {
      const page = after.pages.find((entry) => entry.diff.path === result.path && entry.diff.language === result.language && entry.diff.variant === result.variant);
      for (const key of [...result.created, ...result.saved]) {
        const item = page?.diff.items.find((entry) => entry.key === key);
        if (item?.state === 'same' || item?.liveSame) continue;
        // The source's draft went on top, so the newest version is that draft.
        if (!result.published && result.drafts.includes(key) && item?.latestSame) continue;
        if (result.published) notLiveYet.push(`${result.path} ${key}`);
        else if (item?.state !== 'same as a waiting draft') mismatched.push(`${result.path} ${key}`);
      }
    }
    if (!notLiveYet.length) break;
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
    ...(notLiveYet.length ? { notLiveYet } : {}),
    skipped: plan.pages.flatMap((page) => page.skipped.map((skip) => ({ path: page.path, language: page.language, ...skip }))),
    forAPerson: plan.forAPerson,
    ...(ctx.audit instanceof FileAudit ? { auditLog: ctx.audit.path() } : {}),
  };
}

interface AppliedPage {
  path: string;
  language: string;
  variant: string;
  entityUrn: string;
  createdPage: boolean;
  created: string[];
  saved: string[];
  published: boolean;
  /** Why a page meant to be published isn't. */
  notPublished?: string;
  /** The source's drafts, saved as drafts. */
  drafts: string[];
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
