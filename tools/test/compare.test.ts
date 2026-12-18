import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run } from '../src/cli.ts';
import { compareEnvironments, type Comparison, type Environment } from '../src/compare.ts';
import { MemoryAudit } from '../src/core/audit.ts';
import { applySyncEnvironments, planSyncEnvironments } from '../src/sync-environments.ts';
import { FakeBaack } from './fake-baack.ts';

const realFetch = globalThis.fetch;
let staging: FakeBaack;
let production: FakeBaack;

const env = (fake: FakeBaack, label: string): Environment => ({ label, client: fake.client, companyUrn: fake.company, apiUrl: fake.apiUrl });
const page = (comparison: Comparison, path: string) => comparison.pages.find((p) => p.path === path);
const item = (comparison: Comparison, path: string, key: string) => page(comparison, path)?.items.find((i) => i.key === key);

beforeEach(() => {
  staging = new FakeBaack({ slug: 'staging', host: 'staging.test' });
  production = new FakeBaack({ slug: 'production', host: 'production.test' });

  const vets = staging.addEntity('/sectors/vets', 'en-GB');
  staging.addItem(vets, 'text', 'hero_title', { value: 'Care for every pet' });
  staging.addItem(vets, 'markdown', 'intro', { value: 'Independent **vets**.' });
  staging.addItem(vets, 'text', 'cta', { value: 'Book a demo' });
  staging.addItem(vets, 'text', 'badge', { value: 'New' });
  staging.addItem(vets, 'text', 'strap', { value: 'Waiting copy' });
  staging.addItem(vets, 'text', 'faq_title', { value: 'Questions' });
  const about = staging.addEntity('/about', 'en-GB');
  staging.addItem(vets, 'reference', 'more', { entityReference: { urn: about.urn } });
  const fresh = staging.addEntity('/sectors/dentists', 'en-GB', { published: false });
  staging.addItem(fresh, 'text', 'hero_title', { value: 'Smiles' });
  const draftOnly = staging.item(vets.urn, 'text', 'cta')!;
  staging.saveDraft(draftOnly, { value: 'Book a call' });

  const live = production.addEntity('/sectors/vets', 'en-GB');
  production.addItem(live, 'text', 'hero_title', { value: 'Care for pets' });
  production.addItem(live, 'markdown', 'intro', { value: 'Independent **vets**.' });
  production.addItem(live, 'text', 'cta', { value: 'Book a demo' });
  production.addItem(live, 'markdown', 'badge', { value: 'New' });
  const strap = production.addItem(live, 'text', 'strap', { value: 'Old copy' });
  production.saveDraft(strap, { value: 'Someone else\'s copy' });
  production.addItem(live, 'text', 'legacy_note', { value: 'Keep me' });
  production.addEntity('/legacy', 'en-GB');
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('compare-environments', () => {
  it('matches pages by path, language and variant, and items by kind, name and sortOrder', async () => {
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));

    assert.equal(page(result, '/sectors/vets')?.state, 'changed');
    assert.equal(page(result, '/sectors/dentists')?.state, 'new');
    assert.equal(page(result, '/about')?.state, 'new');
    assert.equal(page(result, '/legacy')?.state, 'only in target');

    const hero = item(result, '/sectors/vets', 'text hero_title:0');
    assert.equal(hero?.state, 'changed');
    assert.equal(hero?.source, 'Care for every pet');
    assert.deepEqual(hero?.target, { live: 'Care for pets' });

    assert.equal(item(result, '/sectors/vets', 'text faq_title:0')?.state, 'new');
    assert.match(item(result, '/sectors/vets', 'text faq_title:0')!.notes!.join(' '), /live at once/);
    assert.equal(item(result, '/sectors/vets', 'text legacy_note:0')?.state, 'only in target');
  });

  it('compares markdown source from histories, not the rendered view, and leaves out what is the same', async () => {
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    assert.equal(item(result, '/sectors/vets', 'markdown intro:0'), undefined, 'same items are left out by default');
    assert.equal(result.summary.items.same, 2, 'intro, and cta, whose source differs only by a draft');
    const withSame = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { includeSame: true });
    assert.equal(item(withSame, '/sectors/vets', 'markdown intro:0')?.state, 'same');
  });

  it("reports a kind change and someone's waiting draft, without counting them as copyable", async () => {
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    const badge = item(result, '/sectors/vets', 'text badge:0');
    assert.equal(badge?.state, 'kind differs');
    assert.equal(badge?.blocked, true);
    assert.equal(item(result, '/sectors/vets', 'markdown badge:0'), undefined, 'the other kind is reported once, with it');

    const strap = item(result, '/sectors/vets', 'text strap:0');
    assert.equal(strap?.state, 'changed, draft waiting');
    assert.deepEqual(strap?.target, { live: 'Old copy', latest: "Someone else's copy" });
  });

  it('compares live source values by default, and drafts when asked', async () => {
    const live = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    assert.equal(item(live, '/sectors/vets', 'text cta:0'), undefined, 'live values are the same');
    const latest = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { sourceVersion: 'latest' });
    assert.equal(item(latest, '/sectors/vets', 'text cta:0')?.state, 'changed');
    assert.equal(item(latest, '/sectors/vets', 'text cta:0')?.source, 'Book a call');
  });

  it("blocks a reference to a page the target doesn't have, and maps one it does", async () => {
    const blocked = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    const more = item(blocked, '/sectors/vets', 'reference more:0');
    assert.equal(more?.blocked, true);
    assert.match(more!.notes!.join(' '), /\/about .*Copy that page first/);

    const about = production.addEntity('/about', 'en-GB');
    production.addItem(production.entities[0]!, 'reference', 'more', { entityReference: { urn: about.urn } });
    const mapped = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    assert.equal(item(mapped, '/sectors/vets', 'reference more:0'), undefined, 'the same page in each company is the same reference');
  });

  it('filters by path, language and item name', async () => {
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), {
      path: 'sectors',
      items: ['hero_title'],
    });
    assert.deepEqual(result.pages.map((p) => p.path), ['/sectors/dentists', '/sectors/vets']);
    assert.deepEqual(page(result, '/sectors/vets')!.items.map((i) => i.key), ['text hero_title:0']);
    const none = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { language: 'fr-FR' });
    assert.equal(none.pages.length, 0);
  });

  it('makes no writes in either environment', async () => {
    await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { includeSame: true });
    assert.deepEqual([...staging.writes(), ...production.writes()].filter((w) => !w.path.startsWith('/n/v1/search/')), []);
  });
});

describe('baack content compare-environments', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'baack-tools-compare-'));
    await writeFile(join(dir, 'staging.env'), 'BAACK_API_URL=https://staging.test\nBAACK_API_TOKEN=staging-token\n');
    await writeFile(join(dir, 'production.env'), 'BAACK_API_URL=https://production.test\nBAACK_API_TOKEN=production-token\n');
    await writeFile(join(dir, 'staging-copy.env'), 'BAACK_API_URL=https://staging.test\nBAACK_API_TOKEN=other-token\n');
  });

  async function baack(argv: string[]) {
    let out = '';
    const code = await run(argv, {
      out: (text) => {
        out += text;
      },
      env: { BAACK_CONFIG_FILE: join(dir, 'env'), BAACK_API_TOKEN: 'a-shell-token' },
      terminal: { input: new PassThrough() as unknown as NodeJS.ReadStream, output: new PassThrough() as unknown as NodeJS.WriteStream },
    });
    return { code, json: JSON.parse(out) };
  }

  it('compares two profiles', async () => {
    const { code, json } = await baack(['content', 'compare-environments', '--from', 'staging', '--to', 'production', '--path', '/sectors/vets']);
    assert.equal(code, 0, JSON.stringify(json));
    assert.equal(json.source.company, staging.company);
    assert.equal(json.target.company, production.company);
    assert.equal(json.pages[0].state, 'changed');
  });

  it('refuses two profiles for the same company', async () => {
    const { code, json } = await baack(['compare-environments', '--from', 'staging', '--to', 'staging-copy']);
    assert.equal(code, 1);
    assert.equal(json.error.code, 'SAME_COMPANY');
  });

  it('takes env files as environments, and refuses the same file twice', async () => {
    const files = await mkdtemp(join(tmpdir(), 'baack-tools-site-'));
    await writeFile(join(files, '.env.staging'), 'BAACK_API_URL=https://staging.test\nBAACK_API_TOKEN=staging-token\n');
    const { code, json } = await baack(['compare-environments', '--from', join(files, '.env.staging'), '--to', 'production', '--path', '/sectors/vets']);
    assert.equal(code, 0, JSON.stringify(json));
    assert.equal(json.source.company, staging.company);
    const same = await baack(['compare-environments', '--from', join(dir, 'staging.env'), '--to', 'staging']);
    assert.equal(same.json.error.code, 'SAME_PROFILE');
  });

  it("refuses a profile with no token, even with one in the shell", async () => {
    const { code, json } = await baack(['compare-environments', '--from', 'staging', '--to', 'live']);
    assert.equal(code, 1);
    assert.equal(json.error.code, 'NO_TOKEN');
    assert.match(json.error.message, /baack setup --profile live/);
  });
});

describe('sync-environments', () => {
  const ctx = () => ({ client: production.client, apiUrl: production.apiUrl, audit: new MemoryAudit() });
  const staged = () => env(staging, 'staging');
  const live = () => env(production, 'production');
  const entityAt = (fake: FakeBaack, path: string) => fake.entities.find((e) => e.name.endsWith(`/content${path}`));
  // A search is a POST that writes nothing.
  const realWrites = (fake: FakeBaack) => fake.writes().filter((w) => !w.path.startsWith('/n/v1/search/'));
  const sourceWrites = () => realWrites(staging);

  it('creates a page the target lacks, unpublished, with its items, and writes nothing to the source', async () => {
    const args = { select: ['/sectors/dentists'] };
    const plan = await planSyncEnvironments(staged(), live(), args);
    assert.deepEqual(plan.blocked, []);
    const page = plan.pages.find((p) => p.path === '/sectors/dentists')!;
    assert.equal(page.action, 'create page');
    assert.deepEqual(page.create, [{ key: 'text hero_title:0', value: 'Smiles' }]);
    assert.match(plan.forAPerson.join(' '), /Publish \/sectors\/dentists .* unpublished/);

    const audit = new MemoryAudit();
    const result = await applySyncEnvironments(staged(), live(), { ...ctx(), audit }, args, plan.planId);
    assert.equal(result.pages[0]!.createdPage, true);
    const created = entityAt(production, '/sectors/dentists')!;
    assert.equal(created.status, 'DRAFT_UNPUBLISHED');
    assert.deepEqual(production.latestValue(production.item(created.urn, 'text', 'hero_title')!), { value: 'Smiles' });
    assert.deepEqual(audit.entries.map((e) => e.action), ['create-entity', 'create']);
    assert.deepEqual(sourceWrites(), []);
  });

  it('saves a changed item on a published page as a draft, leaving the live value', async () => {
    const args = { select: ['/sectors/vets#hero_title'] };
    const plan = await planSyncEnvironments(staged(), live(), args);
    const page = plan.pages.find((p) => p.path === '/sectors/vets')!;
    assert.deepEqual(page.save, [{ key: 'text hero_title:0', value: 'Care for every pet', from: 'Care for pets' }]);
    assert.deepEqual(page.create, []);
    await applySyncEnvironments(staged(), live(), ctx(), args, plan.planId);
    const hero = production.item(entityAt(production, '/sectors/vets')!.urn, 'text', 'hero_title')!;
    assert.deepEqual(production.liveValue(hero), { value: 'Care for pets' });
    assert.deepEqual(production.latestValue(hero), { value: 'Care for every pet' });
    assert.match(plan.forAPerson.join(' '), /Review and publish the 1 draft/);
  });

  it('refuses new items on a published page until someone allowed to publish agrees', async () => {
    const args = { select: ['/sectors/vets#faq_title'] };
    const plan = await planSyncEnvironments(staged(), live(), args);
    assert.match(plan.blocked.join(' '), /live at once: text faq_title:0/);
    await assert.rejects(applySyncEnvironments(staged(), live(), ctx(), args, plan.planId), /PLAN_BLOCKED|Nothing was written/);
    assert.deepEqual(realWrites(production), []);

    const allowed = { ...args, allowLive: true };
    const ok = await planSyncEnvironments(staged(), live(), allowed);
    assert.deepEqual(ok.blocked, []);
    assert.deepEqual(ok.pages[0]!.create, [{ key: 'text faq_title:0', value: 'Questions', live: true }]);
    await applySyncEnvironments(staged(), live(), ctx(), allowed, ok.planId);
  });

  it("saves on top of a waiting draft with a warning, and leaves a kind change, an image and an unmatched reference, saying why", async () => {
    const plan = await planSyncEnvironments(staged(), live(), { select: ['/sectors/vets'], allowLive: true });
    const skipped = Object.fromEntries(plan.pages[0]!.skipped.map((s) => [s.key, s.reason]));
    assert.equal(skipped['text strap:0'], undefined);
    assert.match(skipped['text badge:0']!, /another kind/);
    assert.match(skipped['reference more:0']!, /\/about .*Copy that page first/);
    assert.match(plan.forAPerson.join(' '), /reference more:0/);

    const args = { select: ['/sectors/vets#strap'] };
    const onTop = await planSyncEnvironments(staged(), live(), args);
    assert.deepEqual(onTop.pages[0]!.save, [{ key: 'text strap:0', value: 'Waiting copy', from: "Someone else's copy" }]);
    assert.match(onTop.warnings.join(' '), /strap:0 .*a draft is already waiting in production/);
    const strap = production.item(entityAt(production, '/sectors/vets')!.urn, 'text', 'strap')!;
    const liveBefore = production.liveValue(strap);
    await applySyncEnvironments(staged(), live(), ctx(), args, onTop.planId);
    assert.deepEqual(production.latestValue(strap), { value: 'Waiting copy' });
    assert.deepEqual(production.liveValue(strap), liveBefore, 'live until a publish');
    assert.deepEqual(strap.versions.at(-2)!.fields, { value: "Someone else's copy" }, 'the earlier draft stays in history');
  });

  it('points a reference at the same page in the target once it exists there', async () => {
    const first = await planSyncEnvironments(staged(), live(), { select: ['/about'] });
    await applySyncEnvironments(staged(), live(), ctx(), { select: ['/about'] }, first.planId);
    const args = { select: ['/sectors/vets#more'], allowLive: true };
    const plan = await planSyncEnvironments(staged(), live(), args);
    assert.deepEqual(plan.pages[0]!.create, [{ key: 'reference more:0', value: entityAt(production, '/about')!.urn, live: true }]);
    await applySyncEnvironments(staged(), live(), ctx(), args, plan.planId);
  });

  it('refuses to apply when either environment changed since the plan, writing nothing', async () => {
    const args = { select: ['/sectors/vets#hero_title'] };
    const plan = await planSyncEnvironments(staged(), live(), args);
    production.saveDraft(production.item(entityAt(production, '/sectors/vets')!.urn, 'text', 'hero_title')!, { value: 'Edited meanwhile' });
    const before = realWrites(production).length;
    await assert.rejects(applySyncEnvironments(staged(), live(), ctx(), args, plan.planId), /changed since that plan/);
    assert.equal(realWrites(production).length, before);
    await assert.rejects(applySyncEnvironments(staged(), live(), ctx(), args, undefined), /plan first/);
  });

  it('says when a selection matches no page', async () => {
    const plan = await planSyncEnvironments(staged(), live(), { select: ['/nowhere'] });
    assert.match(plan.blocked.join(' '), /\/nowhere matches no page in staging/);
  });

  it('plans and applies from the command, logging the writes without the tokens', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'baack-tools-sync-'));
    await writeFile(join(dir, 'staging.env'), 'BAACK_API_URL=https://staging.test\nBAACK_API_TOKEN=staging-token\n');
    await writeFile(join(dir, 'production.env'), 'BAACK_API_URL=https://production.test\nBAACK_API_TOKEN=production-token\n');
    const baack = async (argv: string[]) => {
      let out = '';
      const code = await run(argv, {
        out: (text) => {
          out += text;
        },
        env: { BAACK_CONFIG_FILE: join(dir, 'env'), BAACK_LOG_DIR: join(dir, 'log') },
        terminal: { input: new PassThrough() as unknown as NodeJS.ReadStream, output: new PassThrough() as unknown as NodeJS.WriteStream },
      });
      return { code, json: JSON.parse(out) };
    };
    const base = ['content', 'sync-environments', '--from', 'staging', '--to', 'production', '--select', '/sectors/dentists'];
    const plan = await baack(base);
    assert.equal(plan.code, 0, JSON.stringify(plan.json));
    const applied = await baack([...base, '--apply', plan.json.planId]);
    assert.equal(applied.code, 0, JSON.stringify(applied.json));
    assert.equal(applied.json.applied, true);
    const log = await readFile(applied.json.auditLog, 'utf8');
    assert.match(log, /create-entity/);
    assert.ok(!log.includes('staging-token') && !log.includes('production-token'));

    const again = await baack([...base, '--apply', plan.json.planId]);
    assert.equal(again.json.error.code, 'PLAN_CHANGED', 'the page exists now, so the old plan is refused');
  });
});

describe('sync-environments: lists', () => {
  const ctx = () => ({ client: production.client, apiUrl: production.apiUrl, audit: new MemoryAudit() });
  const staged = () => env(staging, 'staging');
  const live = () => env(production, 'production');
  const entityAt = (fake: FakeBaack, path: string) => fake.entities.find((e) => e.name.endsWith(`/content${path}`))!;

  beforeEach(() => {
    staging.addList('/staging/entitylist/sectors/', [entityAt(staging, '/sectors/vets').urn, entityAt(staging, '/sectors/dentists').urn]);
    staging.addList('/staging/entitylist/footer/', [entityAt(staging, '/sectors/dentists').urn]);
    production.addList('/production/entitylist/sectors/', [entityAt(production, '/sectors/vets').urn, entityAt(production, '/legacy').urn]);
  });

  it("reports a whole page's source lists without adding it unless asked", async () => {
    const plan = await planSyncEnvironments(staged(), live(), { select: ['/sectors/dentists'] });
    assert.deepEqual(
      plan.lists.map((l) => [l.list, l.action]),
      [['sectors', 'not asked'], ['footer', 'no such list in target']],
    );
    assert.match(plan.forAPerson.join(' '), /list footer in staging, which production doesn't have/);
    const vets = await planSyncEnvironments(staged(), live(), { select: ['/sectors/vets'], allowLive: true });
    assert.deepEqual(vets.lists.map((l) => [l.list, l.action]), [['sectors', 'already there']]);
  });

  it('adds a new page to the list of the same name, keeping every entry, after creating it', async () => {
    const args = { select: ['/sectors/dentists'], addToLists: true as const };
    const plan = await planSyncEnvironments(staged(), live(), args);
    assert.deepEqual(plan.lists.find((l) => l.list === 'sectors'), {
      list: 'sectors', path: '/sectors/dentists', language: 'en-GB', variant: '', action: 'add', position: 'top',
    });
    assert.match(plan.warnings.join(' '), /will name it before it's live/);
    const audit = new MemoryAudit();
    await applySyncEnvironments(staged(), live(), { ...ctx(), audit }, args, plan.planId);

    const list = [...production.lists.values()][0]!;
    const created = entityAt(production, '/sectors/dentists');
    const ordered = [...list.entities].sort((a, b) => a.sortOrder - b.sortOrder).map((e) => e.entity.urn);
    assert.deepEqual(ordered, [created.urn, entityAt(production, '/sectors/vets').urn, entityAt(production, '/legacy').urn]);
    const update = audit.entries.find((e) => e.endpoint === '/n/v1/entitylist/')!;
    assert.equal((update.before as { entities: unknown[] }).entities.length, 2, 'the list as it was is logged');
  });

  it('adds only to the lists named, at the bottom when asked', async () => {
    production.addList('/production/entitylist/footer/', []);
    const args = { select: ['/sectors/dentists'], addToLists: ['footer'], listPosition: 'bottom' as const };
    const plan = await planSyncEnvironments(staged(), live(), args);
    assert.deepEqual(plan.lists.map((l) => [l.list, l.action]), [['sectors', 'not asked'], ['footer', 'add']]);
    await applySyncEnvironments(staged(), live(), ctx(), args, plan.planId);
    const footer = [...production.lists.values()].find((l) => l.name.includes('footer'))!;
    assert.deepEqual(footer.entities.map((e) => e.entity.urn), [entityAt(production, '/sectors/dentists').urn]);
    assert.equal([...production.lists.values()][0]!.entities.length, 2, 'the sectors list is untouched');
  });

  it('refuses a list name no picked page is in, lists for single items, and two target lists of one name', async () => {
    const unknown = await planSyncEnvironments(staged(), live(), { select: ['/sectors/dentists'], addToLists: ['nav'] });
    assert.match(unknown.blocked.join(' '), /No page picked is in a list named nav/);
    const item = await planSyncEnvironments(staged(), live(), { select: ['/sectors/dentists#hero_title'], addToLists: true });
    assert.match(item.blocked.join(' '), /Lists hold whole pages/);
    production.addList('/production/entitylist/sectors/', []);
    const twice = await planSyncEnvironments(staged(), live(), { select: ['/sectors/dentists'], addToLists: true });
    assert.match(twice.blocked.join(' '), /2 lists named sectors/);
  });

  it('refuses to apply when a target list changed since the plan', async () => {
    const args = { select: ['/sectors/dentists'], addToLists: true as const };
    const plan = await planSyncEnvironments(staged(), live(), args);
    [...production.lists.values()][0]!.entities.pop();
    await assert.rejects(applySyncEnvironments(staged(), live(), ctx(), args, plan.planId), /changed since that plan/);
  });

  it('stops, with the list logged, if an update loses an entry', async () => {
    production.loseFirstListEntry = true;
    const args = { select: ['/sectors/dentists'], addToLists: true as const };
    const plan = await planSyncEnvironments(staged(), live(), args);
    await assert.rejects(applySyncEnvironments(staged(), live(), ctx(), args, plan.planId), /LIST_CHANGED|changed unexpectedly/);
  });
});
