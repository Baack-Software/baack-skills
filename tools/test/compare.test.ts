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

describe('compare-environments: the publish-time first pass', () => {
  /** Requests that read a page or any of its items' versions. */
  const readsOf = (fake: FakeBaack, entityUrn: string) => {
    const urns = [entityUrn, ...fake.items.filter((i) => i.entityUrn === entityUrn).flatMap((i) => i.versions.map((v) => v.urn))];
    return fake.requests.filter((r) => r.method === 'GET' && urns.some((urn) => r.path.includes(urn)));
  };

  beforeEach(() => {
    // Published at the same time in both, values differ: only the full comparison sees it.
    const pricing = staging.addEntity('/pricing', 'en-GB');
    staging.addItem(pricing, 'text', 'title', { value: 'Pricing for teams' });
    production.addItem(production.addEntity('/pricing', 'en-GB'), 'text', 'title', { value: 'Pricing' });
    // Published again in the source since.
    const team = staging.addEntity('/team', 'en-GB');
    team.publishTimestamp = '2026-11-20T10:00:00';
    staging.addItem(team, 'text', 'title', { value: 'Our team of ten' });
    production.addItem(production.addEntity('/team', 'en-GB'), 'text', 'title', { value: 'Our team' });
    // Published in the source, not yet in the target.
    staging.addItem(staging.addEntity('/careers', 'en-GB'), 'text', 'title', { value: 'Careers' });
    production.addItem(production.addEntity('/careers', 'en-GB', { published: false }), 'text', 'title', { value: 'Careers' });
  });

  it('reads only pages published later in the source, only in it, or with drafts waiting, and counts the rest', async () => {
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    assert.equal(result.selection, 'publish time');
    assert.deepEqual(result.summary.firstPass, {
      'only in source': 2,
      'newer in source': 2,
      'drafts waiting': 1,
      'unpublished in source': 0,
      'no publish time': 0,
      unchanged: 1,
      'only in target': 1,
    });
    assert.equal(result.summary.pages.unchanged, 1);
    assert.equal(result.summary.read, 5, 'vets, dentists, about, team and careers');

    assert.equal(page(result, '/pricing'), undefined, 'unchanged pages are only counted');
    const pricing = staging.entities.find((e) => e.name.endsWith('/content/pricing'))!;
    const pricingThere = production.entities.find((e) => e.name.endsWith('/content/pricing'))!;
    assert.deepEqual([...readsOf(staging, pricing.urn), ...readsOf(production, pricingThere.urn)], [], 'neither side read');

    assert.equal(page(result, '/team')?.firstPass, 'newer in source');
    assert.equal(page(result, '/team')?.sourcePublished, '2026-11-20T10:00:00');
    assert.equal(page(result, '/team')?.targetPublished, '2026-11-01T09:00:00');
    assert.equal(item(result, '/team', 'text title:0')?.state, 'changed');
    assert.equal(page(result, '/careers')?.firstPass, 'newer in source');
    assert.equal(page(result, '/careers')?.state, 'changed');
    assert.equal(page(result, '/sectors/vets')?.firstPass, 'drafts waiting');
    assert.equal(page(result, '/sectors/dentists')?.firstPass, 'only in source');
  });

  it('lists unchanged pages with --include-same, and reads every page with the full selection', async () => {
    const listed = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { includeSame: true });
    assert.equal(page(listed, '/pricing')?.state, 'unchanged');
    assert.deepEqual(page(listed, '/pricing')?.items, []);
    assert.match(page(listed, '/pricing')!.notes!.join(' '), /--full/);

    const full = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { selection: 'full' });
    assert.equal(full.selection, 'full');
    assert.equal(full.summary.pages.unchanged, 0);
    assert.equal(page(full, '/pricing')?.state, 'changed', 'what the first pass leaves, the full comparison still finds');
    assert.equal(page(full, '/pricing')?.firstPass, 'unchanged');
    assert.equal(full.summary.read, 6);
  });

  it('leaves a page published in the target after the source unread, whatever changed before', async () => {
    const team = production.entities.find((e) => e.name.endsWith('/content/team'))!;
    team.publishTimestamp = '2026-12-02T08:00:00';
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { path: '/team' });
    assert.equal(result.summary.firstPass.unchanged, 1);
    assert.equal(result.pages.length, 0);
  });

  it('reads the entity for a page the search gives without a status or publish time', async () => {
    production.handlers.push((method, url, _body, self) => {
      if (method !== 'POST' || url.pathname !== '/n/v1/search/') return undefined;
      const items = self.entities.map((e) => ({ urn: e.urn, url: 'x', type: 'ENTITY', name: e.name, item: { name: e.name, language: e.language, variant: e.variant } }));
      return { urn: 'stripped-search', status: 'FULL_RESULT', items, pagination: { isMorePages: false } };
    });
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    const pricingThere = production.entities.find((e) => e.name.endsWith('/content/pricing'))!;
    assert.ok(production.requests.some((r) => r.path === `/n/v1/entity/${pricingThere.urn}`), 'the raw entity, not the view');
    assert.equal(result.summary.firstPass.unchanged, 1);
    assert.equal(result.summary.firstPass['newer in source'], 2);
  });

  it("reports a page whose entity view answers with another entity, and compares the rest", async () => {
    const about = staging.entities.find((e) => e.name.endsWith('/content/about'))!;
    staging.handlers.push((method, url) =>
      method === 'GET' && url.pathname === `/v/v1/entityview/${about.urn}` ? { urn: 'fba37fbf-0000-4000-8000-000000000001', name: 'other' } : undefined,
    );
    const result = await compareEnvironments(env(staging, 'staging'), env(production, 'production'));
    const unreadable = page(result, '/about');
    assert.equal(unreadable?.state, 'unreadable');
    assert.equal(unreadable?.error?.code, 'ENTITY_MISMATCH');
    assert.match(unreadable!.error!.message, /fba37fbf/);
    assert.equal(result.summary.pages.unreadable, 1);
    assert.equal(page(result, '/sectors/vets')?.state, 'changed', 'the other pages are still compared');
    assert.equal(item(result, '/team', 'text title:0')?.state, 'changed');

    // Sync's plan needs every page it writes, so there it stops.
    await assert.rejects(planSyncEnvironments(env(staging, 'staging'), env(production, 'production'), { select: ['/about'] }), /ENTITY_MISMATCH|another entity/);
  });

  it('counts a page synced and published in the target as unchanged afterwards', async () => {
    const args = { select: ['/team'], publish: true };
    const plan = await planSyncEnvironments(env(staging, 'staging'), env(production, 'production'), args);
    assert.deepEqual(plan.blocked, []);
    const ctx = { client: production.client, apiUrl: production.apiUrl, audit: new MemoryAudit() };
    await applySyncEnvironments(env(staging, 'staging'), env(production, 'production'), ctx, args, plan.planId);
    const after = await compareEnvironments(env(staging, 'staging'), env(production, 'production'), { path: '/team', includeSame: true });
    assert.equal(page(after, '/team')?.firstPass, 'unchanged');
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

  it('reads only what the first pass picks unless --full is given', async () => {
    const first = await baack(['content', 'compare-environments', '--from', 'staging', '--to', 'production']);
    assert.equal(first.code, 0, JSON.stringify(first.json));
    assert.equal(first.json.selection, 'publish time');
    assert.equal(typeof first.json.summary.firstPass.unchanged, 'number');
    const full = await baack(['content', 'compare-environments', '--from', 'staging', '--to', 'production', '--full']);
    assert.equal(full.code, 0, JSON.stringify(full.json));
    assert.equal(full.json.selection, 'full');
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
    assert.match(plan.forAPerson.join(' '), /Review and publish the 1 item/);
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

describe('sync-environments: both versions, and publishing when asked', () => {
  const ctx = () => ({ client: production.client, apiUrl: production.apiUrl, audit: new MemoryAudit() });
  const staged = () => env(staging, 'staging');
  const live = () => env(production, 'production');
  const entityAt = (fake: FakeBaack, path: string) => fake.entities.find((e) => e.name.endsWith(`/content${path}`))!;
  const sync = async (args: Parameters<typeof planSyncEnvironments>[2], audit = new MemoryAudit()) => {
    const plan = await planSyncEnvironments(staged(), live(), args);
    const result = await applySyncEnvironments(staged(), live(), { ...ctx(), audit }, args, plan.planId);
    return { plan, result, audit };
  };
  const writes = (fake: FakeBaack) => fake.writes().filter((w) => !w.path.startsWith('/n/v1/search/'));

  it('publishes a page published in the source, then saves its waiting draft as a draft', async () => {
    const offer = staging.addEntity('/offer', 'en-GB');
    const title = staging.addItem(offer, 'text', 'title', { value: 'Approved' });
    staging.saveDraft(title, { value: 'Still being written' });
    const { plan, result, audit } = await sync({ select: ['/offer'], publish: true });
    assert.equal(plan.mode, 'publish');
    assert.equal(plan.pages[0]!.publish, true);
    assert.deepEqual(plan.pages[0]!.drafts, [{ key: 'text title:0', value: 'Still being written', from: 'Approved' }]);
    const made = entityAt(production, '/offer');
    const item = production.item(made.urn, 'text', 'title')!;
    assert.deepEqual(production.liveValue(item), { value: 'Approved' });
    assert.deepEqual(production.latestValue(item), { value: 'Still being written' });
    assert.equal(made.status, 'PUBLISHED_WITH_DRAFTS');
    assert.equal(result.pages[0]!.published, true);
    assert.deepEqual(audit.entries.map((e) => e.action), ['create-entity', 'create', 'publish', 'update']);
    assert.deepEqual(writes(staging), []);

    const again = await planSyncEnvironments(staged(), live(), { select: ['/offer'], publish: true });
    assert.equal(again.pages[0]!.action, 'nothing', 'a second sync has nothing to do');
  });

  it('publishes a change to a page live in both', async () => {
    const before = staging.addEntity('/prices', 'en-GB');
    staging.addItem(before, 'text', 'title', { value: 'New price' });
    const there = production.addEntity('/prices', 'en-GB');
    const item = production.addItem(there, 'text', 'title', { value: 'Old price' });
    const { plan } = await sync({ select: ['/prices'], publish: true });
    assert.match(plan.warnings.join(' '), /no published date item/);
    assert.deepEqual(production.liveValue(item), { value: 'New price' });
    assert.equal(there.status, 'PUBLISHED');
  });

  it('copies only a draft as a draft, without publishing', async () => {
    const { plan } = await sync({ select: ['/sectors/vets#cta'] });
    assert.equal(plan.pages[0]!.publish, false);
    const item = production.item(entityAt(production, '/sectors/vets').urn, 'text', 'cta')!;
    assert.deepEqual(production.liveValue(item), { value: 'Book a demo' });
    assert.deepEqual(production.latestValue(item), { value: 'Book a call' });
  });

  it('publishes a page that is ready in the target but was never published there', async () => {
    const source = staging.addEntity('/ready', 'en-GB');
    staging.addItem(source, 'text', 'title', { value: 'Ready' });
    const there = production.addEntity('/ready', 'en-GB', { published: false });
    production.addItem(there, 'text', 'title', { value: 'Ready' });
    const { plan } = await sync({ select: ['/ready'], publish: true });
    assert.equal(plan.pages[0]!.action, 'publish');
    assert.equal(there.status, 'PUBLISHED');
  });

  it("takes an unpublished page's newest values, and leaves it unpublished", async () => {
    staging.saveDraft(staging.item(entityAt(staging, '/sectors/dentists').urn, 'text', 'hero_title')!, { value: 'Brighter smiles' });
    await sync({ select: ['/sectors/dentists'] });
    const made = entityAt(production, '/sectors/dentists');
    assert.equal(made.status, 'DRAFT_UNPUBLISHED');
    assert.deepEqual(production.latestValue(production.item(made.urn, 'text', 'hero_title')!), { value: 'Brighter smiles' });
  });

  it('never unpublishes: a page live only in the target stays live, with changes as drafts', async () => {
    const there = production.addEntity('/sectors/dentists', 'en-GB');
    const item = production.addItem(there, 'text', 'hero_title', { value: 'Teeth' });
    const { plan } = await sync({ select: ['/sectors/dentists'] });
    assert.match(plan.warnings.join(' '), /unpublished in staging but published in production/);
    assert.deepEqual(production.liveValue(item), { value: 'Teeth' });
    assert.deepEqual(production.latestValue(item), { value: 'Smiles' });
  });

  it("refuses a publish that would take someone else's draft live", async () => {
    const plan = await planSyncEnvironments(staged(), live(), { select: ['/sectors/vets#hero_title'], publish: true });
    assert.match(plan.blocked.join(' '), /would also take these waiting drafts live: text strap:0/);
    await assert.rejects(applySyncEnvironments(staged(), live(), ctx(), { select: ['/sectors/vets#hero_title'], publish: true }, plan.planId), /Nothing was written/);
    assert.deepEqual(writes(production), []);
  });

  it("keeps a new page unpublished while something on it can't be copied, or only part of it is picked", async () => {
    const offer = staging.addEntity('/offer', 'en-GB');
    staging.addItem(offer, 'text', 'title', { value: 'Offer' });
    staging.addItem(offer, 'reference', 'more', { entityReference: { urn: entityAt(staging, '/about').urn } });
    const { plan } = await sync({ select: ['/offer'], publish: true });
    assert.match(plan.pages[0]!.notPublished!, /reference more:0/);
    assert.equal(entityAt(production, '/offer').status, 'DRAFT_UNPUBLISHED');
    const part = await planSyncEnvironments(staged(), live(), { select: ['/offer#title'], publish: true });
    assert.equal(part.pages[0]!.publish, false);
    assert.match(part.pages[0]!.notPublished!, /pick the whole page/);
  });

  it("copies a new page's published date, so it keeps the date it shows", async () => {
    const post = staging.addEntity('/post', 'en-GB');
    staging.addItem(post, 'dateTime', 'published', { value: '2026-12-01T10:00:00' });
    const { plan } = await sync({ select: ['/post'], publish: true });
    assert.deepEqual(plan.pages[0]!.skipped, []);
    assert.equal(entityAt(production, '/post').status, 'PUBLISHED');
  });

  it('says so when the target refuses the publish, and leaves the work as it was saved', async () => {
    const offer = staging.addEntity('/offer', 'en-GB');
    const title = staging.addItem(offer, 'text', 'title', { value: 'Approved' });
    staging.saveDraft(title, { value: 'Still being written' });
    const args = { select: ['/offer'], publish: true };
    const plan = await planSyncEnvironments(staged(), live(), args);
    const client = production.client;
    const update = client.update.bind(client);
    client.update = (async (endpoint: never, urn: never, body: { status?: string }) => {
      if (body.status === 'PUBLISH') throw new Error('Access denied');
      return update(endpoint, urn, body as never);
    }) as typeof client.update;
    const result = await applySyncEnvironments(env(staging, 'staging'), { ...live(), client }, { ...ctx(), client }, args, plan.planId);
    assert.equal(result.pages[0]!.published, false);
    assert.match(result.pages[0]!.notPublished!, /refused the publish.*Access denied.*weren't saved: text title:0/);
    assert.equal(entityAt(production, '/offer').status, 'DRAFT_UNPUBLISHED');
  });

  it('takes one company on two APIs as two environments, and refuses it on one', async () => {
    const copy = { ...live(), companyUrn: staging.company };
    await compareEnvironments(staged(), copy);
    await assert.rejects(planSyncEnvironments(staged(), { ...copy, apiUrl: staging.apiUrl }, { select: ['/about'] }), /same company .* on the same API/);
  });

  it('refuses a source version with publish', async () => {
    await assert.rejects(planSyncEnvironments(staged(), live(), { select: ['/about'], sourceVersion: 'latest', publish: true }), /can't be used with --source-version/);
  });

  it("saves the source's published value as the next draft, and its newer draft on top, publishing nothing", async () => {
    const source = staging.addEntity('/prices', 'en-GB');
    const title = staging.addItem(source, 'text', 'title', { value: 'Approved' });
    staging.saveDraft(title, { value: 'An earlier draft, left behind' });
    staging.saveDraft(title, { value: 'Still being written' });
    const there = production.addEntity('/prices', 'en-GB');
    const item = production.addItem(there, 'text', 'title', { value: 'Old' });
    const { plan, audit } = await sync({ select: ['/prices'] });
    assert.equal(plan.mode, 'drafts');
    assert.deepEqual(item.versions.map((v) => v.fields), [{ value: 'Old' }, { value: 'Approved' }, { value: 'Still being written' }]);
    assert.deepEqual(production.liveValue(item), { value: 'Old' });
    assert.ok(!audit.entries.some((e) => e.action === 'publish'));
    assert.match(plan.warnings.join(' '), /newest version will be staging's unpublished draft.*restore-version/);
    const again = await planSyncEnvironments(staged(), live(), { select: ['/prices'] });
    assert.equal(again.pages[0]!.action, 'nothing', 'a second sync adds no more versions');

    staging.saveDraft(staging.item(source.urn, 'text', 'title')!, { value: 'Edited again' });
    await sync({ select: ['/prices'] });
    assert.deepEqual(production.latestValue(item), { value: 'Edited again' });
  });

  it('keeps both versions on a new page too, and leaves it unpublished', async () => {
    const source = staging.addEntity('/offer', 'en-GB');
    staging.saveDraft(staging.addItem(source, 'text', 'title', { value: 'Approved' }), { value: 'Next' });
    const { plan } = await sync({ select: ['/offer'] });
    const made = entityAt(production, '/offer');
    assert.equal(made.status, 'DRAFT_UNPUBLISHED');
    assert.deepEqual(production.item(made.urn, 'text', 'title')!.versions.map((v) => v.fields), [{ value: 'Approved' }, { value: 'Next' }]);
    assert.match(plan.forAPerson.join(' '), /Publish \/offer/);
  });

  it("asks before copying a source draft that names the source environment, though its published value doesn't", async () => {
    const source = staging.addEntity('/offer', 'en-GB');
    const link = staging.addItem(source, 'link', 'cta', { href: '/book', text: 'Book' });
    staging.saveDraft(link, { href: `${staging.apiUrl}/book`, text: 'Book' });
    const there = production.addEntity('/offer', 'en-GB');
    const item = production.addItem(there, 'link', 'cta', { href: '/book', text: 'Book' });
    const plan = await planSyncEnvironments(staged(), live(), { select: ['/offer'] });
    assert.deepEqual(plan.pages[0]!.drafts, []);
    assert.match(plan.pages[0]!.skipped[0]!.reason, /draft.*--confirm '\/offer#link cta:0'/);
    await sync({ select: ['/offer'], confirm: ['/offer#cta'] });
    assert.equal((production.latestValue(item) as { href: string }).href, `${staging.apiUrl}/book`);
    const again = await planSyncEnvironments(staged(), live(), { select: ['/offer'] });
    assert.deepEqual(again.pages[0]!.skipped, [], 'already there: nothing to confirm');
  });

  it("leaves a source draft of a published date behind unless dates are asked for", async () => {
    const source = staging.addEntity('/post', 'en-GB');
    staging.saveDraft(staging.addItem(source, 'dateTime', 'published', { value: '2026-12-01T10:00:00' }), { value: '2026-12-09T10:00:00' });
    production.addItem(production.addEntity('/post', 'en-GB'), 'dateTime', 'published', { value: '2026-12-01T10:00:00' });
    const plan = await planSyncEnvironments(staged(), live(), { select: ['/post'] });
    assert.deepEqual(plan.pages[0]!.drafts, []);
    assert.match(plan.pages[0]!.skipped[0]!.reason, /--published-dates/);
    const asked = await planSyncEnvironments(staged(), live(), { select: ['/post'], publishedDates: true });
    assert.equal(asked.pages[0]!.drafts.length, 1);
  });

  it('copies one version only when asked', async () => {
    const source = staging.addEntity('/offer', 'en-GB');
    staging.saveDraft(staging.addItem(source, 'text', 'title', { value: 'Approved' }), { value: 'Next' });
    await sync({ select: ['/offer'], sourceVersion: 'live' });
    assert.equal(production.item(entityAt(production, '/offer').urn, 'text', 'title')!.versions.length, 1);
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
