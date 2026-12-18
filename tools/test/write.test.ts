import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryAudit } from '../src/core/audit.ts';
import { applyPublishedDate, planPublishedDate } from '../src/core/dates.ts';
import { BaackMcpError } from '../src/core/errors.ts';
import { applyPublish, planPublish, type WriteContext } from '../src/core/publish.ts';
import { applySync, planSync, type SyncArgs } from '../src/core/sync.ts';
import { FakeBaack } from './fake-baack.ts';

function setUp() {
  const baack = new FakeBaack();
  const audit = new MemoryAudit();
  const ctx: WriteContext = { client: baack.client, apiUrl: 'https://api.test.baack.co', audit };
  return { baack, audit, ctx };
}

const at = (path: string, language = 'en') => ({ path, language, variant: '' });

function refusal(code: string) {
  return (error: unknown) => error instanceof BaackMcpError && error.code === code;
}

describe('sync_entity_content', () => {
  it('plans a new entity only with createEntity, and writes nothing while planning', async () => {
    const { baack, ctx } = setUp();
    const args: SyncArgs = { entity: at('/about'), items: [{ kind: 'text', name: 'title', value: 'About us' }] };
    const without = await planSync(ctx, args);
    assert.match(without.blocked.join(' '), /pass createEntity/);
    const plan = await planSync(ctx, { ...args, createEntity: true });
    assert.deepEqual(plan.blocked, []);
    assert.deepEqual(plan.entity, { create: true, path: '/about', language: 'en', variant: '' });
    assert.deepEqual(plan.create, [{ key: 'text title:0', value: 'About us', source: 'given' }]);
    assert.equal(baack.writes().length, 0);
  });

  it('treats a fallback to another language as no entity', async () => {
    const { baack, ctx } = setUp();
    baack.addEntity('/about', 'de-DE');
    const plan = await planSync(ctx, { entity: at('/about'), items: [], createEntity: true });
    assert.equal('create' in plan.entity, true);
  });

  it('applies only with the planId of a plan with the same arguments', async () => {
    const { baack, audit, ctx } = setUp();
    const args: SyncArgs = { entity: at('/about'), createEntity: true, items: [{ kind: 'text', name: 'title', value: 'About us' }] };
    await assert.rejects(applySync(ctx, args, undefined), refusal('PLAN_REQUIRED'));
    const plan = await planSync(ctx, args);
    const other = { ...args, items: [{ kind: 'text' as const, name: 'title', value: 'Changed' }] };
    await assert.rejects(applySync(ctx, other, plan.planId), refusal('PLAN_CHANGED'));
    assert.equal(baack.writes().length, 0);

    const result = await applySync(ctx, args, plan.planId);
    assert.equal(result.entity.path, '/about');
    assert.equal(result.created.length, 1);
    const entity = baack.entities[0]!;
    assert.equal(entity.name, '/acme/content/about');
    assert.equal(entity.status, 'DRAFT_UNPUBLISHED');
    assert.deepEqual(baack.liveValue(baack.item(entity.urn, 'text', 'title')!), { value: 'About us' });
    assert.deepEqual(audit.entries.map((e) => e.action), ['create-entity', 'create']);
    assert.ok(audit.entries.every((e) => e.planId === plan.planId && e.tool === 'sync_entity_content'));
    assert.doesNotMatch(JSON.stringify(audit.entries), /secret-token/);

    const again = await planSync(ctx, args);
    assert.equal(again.create.length + again.update.length, 0);
    assert.equal(again.unchanged, 1);
  });

  it('refuses an apply when the content changed since the plan', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/about');
    const title = baack.addItem(entity, 'text', 'title', { value: 'Old' });
    const args: SyncArgs = { entity: at('/about'), overwrite: true, items: [{ kind: 'text', name: 'title', value: 'New' }] };
    const plan = await planSync(ctx, args);
    baack.saveDraft(title, { value: 'An editor was here' });
    const before = baack.writes().length;
    await assert.rejects(applySync(ctx, args, plan.planId), (error: unknown) => {
      assert.ok(error instanceof BaackMcpError && error.code === 'PLAN_CHANGED');
      return true;
    });
    assert.equal(baack.writes().length, before);
  });

  it('keeps the editors\' values unless overwrite, and saves overwrites as drafts', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/about');
    const title = baack.addItem(entity, 'text', 'title', { value: 'Edited by an editor' });
    baack.addItem(entity, 'markdown', 'body', { value: 'Not mentioned' });
    const args: SyncArgs = { entity: at('/about'), items: [{ kind: 'text', name: 'title', value: 'From the page' }] };

    const kept = await planSync(ctx, args);
    assert.equal(kept.kept.length, 1);
    assert.match(kept.kept[0]!.reason, /editors' content/);
    assert.deepEqual(kept.notInCall, ['markdown body:0']);

    const overwrite = { ...args, overwrite: true };
    const plan = await planSync(ctx, overwrite);
    assert.deepEqual(plan.update, [{ key: 'text title:0', value: 'From the page', from: 'Edited by an editor', source: 'given' }]);
    await applySync(ctx, overwrite, plan.planId);
    assert.deepEqual(baack.liveValue(title), { value: 'Edited by an editor' }, 'still live until a publish');
    assert.deepEqual(baack.latestValue(title), { value: 'From the page' });
    assert.equal(entity.status, 'PUBLISHED_WITH_DRAFTS');
  });

  it('leaves someone\'s waiting draft alone unless supersedeDrafts names it', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/about');
    const title = baack.addItem(entity, 'text', 'title', { value: 'Live' });
    baack.saveDraft(title, { value: 'Someone\'s draft' });
    const args: SyncArgs = { entity: at('/about'), overwrite: true, items: [{ kind: 'text', name: 'title', value: 'Mine' }] };
    const plan = await planSync(ctx, args);
    assert.match(plan.kept[0]!.reason, /draft is waiting/);
    assert.equal(plan.kept[0]!.current, 'Someone\'s draft');
    const named = await planSync(ctx, { ...args, supersedeDrafts: ['title:0'] });
    assert.equal(named.update.length, 1);
  });

  it('keeps a link\'s other fields when only its href is given', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/about');
    const link = baack.addItem(entity, 'link', 'cta', { href: '/old', text: 'Start', rel: 'nofollow' });
    const args: SyncArgs = { entity: at('/about'), overwrite: true, items: [{ kind: 'link', name: 'cta', href: '/new' }] };
    const plan = await planSync(ctx, args);
    await applySync(ctx, args, plan.planId);
    assert.deepEqual(baack.latestValue(link), { href: '/new', text: 'Start', rel: 'nofollow' });
  });

  it('compares date-times as instants and refuses ones with a zone', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/post');
    baack.addItem(entity, 'dateTime', 'event', { value: '2026-11-26T09:00:00.000' });
    const same = await planSync(ctx, { entity: at('/post'), items: [{ kind: 'dateTime', name: 'event', value: '2026-11-26T09:00' }] });
    assert.equal(same.unchanged, 1);
    const zoned = await planSync(ctx, { entity: at('/post'), items: [{ kind: 'dateTime', name: 'x', value: '2026-11-26T09:00:00+01:00' }] });
    assert.match(zoned.blocked.join(' '), /UTC with no zone/);
  });

  it('finds a reference\'s target by path, exactly', async () => {
    const { baack, ctx } = setUp();
    baack.addEntity('/pricing');
    const scale = baack.addEntity('/products/scale');
    const args: SyncArgs = { entity: at('/pricing'), items: [{ kind: 'reference', name: 'product', entityPath: '/products/scale' }] };
    const plan = await planSync(ctx, args);
    assert.deepEqual(plan.create[0]!.value, { urn: scale.urn });
    const missing = await planSync(ctx, { entity: at('/pricing'), items: [{ kind: 'reference', name: 'p', entityPath: '/products/none' }] });
    assert.match(missing.blocked.join(' '), /has no entity/);
  });

  describe('with publish', () => {
    it('publishes its own drafts, and refuses while others\' drafts are waiting', async () => {
      const { baack, audit, ctx } = setUp();
      const entity = baack.addEntity('/about');
      const title = baack.addItem(entity, 'text', 'title', { value: 'Old' });
      const intro = baack.addItem(entity, 'text', 'intro', { value: 'Intro' });
      baack.addItem(entity, 'dateTime', 'published', { value: '2026-11-01T09:00:00' });
      baack.saveDraft(intro, { value: 'Someone\'s unpublished intro' });
      const args: SyncArgs = {
        entity: at('/about'),
        overwrite: true,
        publish: true,
        items: [{ kind: 'text', name: 'title', value: 'New' }],
      };
      const plan = await planSync(ctx, args);
      assert.match(plan.blocked.join(' '), /didn't write: text intro:0/);
      assert.deepEqual(plan.publish!.drafts, [
        { key: 'text intro:0', live: { value: 'Intro' }, latest: { value: 'Someone\'s unpublished intro' }, covered: false },
      ]);
      await assert.rejects(applySync(ctx, args, plan.planId), refusal('PLAN_BLOCKED'));
      assert.equal(baack.latestValue(title)['value'], 'Old');

      const checked = { ...args, checkedDrafts: ['text intro:0'] };
      const ok = await planSync(ctx, checked);
      assert.deepEqual(ok.blocked, []);
      const result = await applySync(ctx, checked, ok.planId);
      assert.equal(result.publishStatus, 'PUBLISHED');
      assert.equal(baack.liveValue(title)['value'], 'New');
      assert.equal(baack.liveValue(intro)['value'], 'Someone\'s unpublished intro');
      assert.deepEqual(audit.entries.map((e) => e.action), ['update', 'publish']);
    });

    it('refuses when a history can\'t be read, unless allowUnverified', async () => {
      const { baack, ctx } = setUp();
      const entity = baack.addEntity('/about');
      const price = baack.addItem(entity, 'double', 'price', { value: 1 });
      baack.brokenHistory.add(price.versions[0]!.urn);
      const args: SyncArgs = { entity: at('/about'), publish: true, items: [] };
      assert.match((await planSync(ctx, args)).blocked.join(' '), /No history could be read for double price:0/);
      assert.deepEqual((await planSync(ctx, { ...args, allowUnverified: true })).blocked, []);
    });

    it('sets the published date from the first publish of a new entity', async () => {
      const { baack, ctx } = setUp();
      const args: SyncArgs = {
        entity: at('/blog/new-post'),
        createEntity: true,
        publish: true,
        published: true,
        items: [{ kind: 'text', name: 'title', value: 'A new post' }],
      };
      const plan = await planSync(ctx, args);
      assert.deepEqual(plan.publishedDate, { afterPublish: true });
      assert.equal(plan.warnings.some((w) => w.includes('no published date-time item')), false);
      const result = await applySync(ctx, args, plan.planId);
      const entity = baack.entities[0]!;
      assert.equal(entity.status, 'PUBLISHED');
      assert.equal(result.publishedDate?.value, entity.publishTimestamp);
      assert.equal(baack.liveValue(baack.item(entity.urn, 'dateTime', 'published')!)['value'], entity.publishTimestamp);
    });
  });
});

describe('publish_entity', () => {
  it('lists waiting drafts, refuses until each is checked, and warns of a moving date', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/about');
    const title = baack.addItem(entity, 'text', 'title', { value: 'Live' });
    baack.saveDraft(title, { value: 'Draft' });
    const plan = await planPublish(ctx, { entity: at('/about') });
    assert.equal(plan.willPublish, true);
    assert.deepEqual(plan.drafts, [{ key: 'text title:0', live: { value: 'Live' }, latest: { value: 'Draft' }, covered: false }]);
    assert.match(plan.blocked.join(' '), /checkedDrafts/);
    assert.match(plan.warnings.join(' '), /set_published_date/);
    await assert.rejects(applyPublish(ctx, { entity: at('/about') }, plan.planId), refusal('PLAN_BLOCKED'));

    const args = { entity: at('/about'), checkedDrafts: ['title:0'] };
    const checked = await planPublish(ctx, args);
    const result = await applyPublish(ctx, args, checked.planId);
    assert.equal(result.applied, true);
    assert.equal(baack.liveValue(title)['value'], 'Draft');
    assert.equal(entity.status, 'PUBLISHED');
  });

  it('does nothing when there is nothing to publish', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/about');
    baack.addItem(entity, 'text', 'title', { value: 'Live' });
    const plan = await planPublish(ctx, { entity: at('/about') });
    assert.equal(plan.willPublish, false);
    const result = await applyPublish(ctx, { entity: at('/about') }, plan.planId);
    assert.equal(result.applied, false);
    assert.equal(baack.writes().length, 0);
  });
});

describe('set_published_date', () => {
  it('takes the publish time by default, or the first item\'s creation time, or a given date', async () => {
    const { baack, ctx } = setUp();
    const entity = baack.addEntity('/blog/post');
    const first = baack.addItem(entity, 'text', 'title', { value: 'Post' });
    const fromPublish = await planPublishedDate(ctx, { entity: at('/blog/post') });
    assert.deepEqual(fromPublish.create, { value: '2026-11-01T09:00:00', source: "the entity's publish time" });
    const fromItems = await planPublishedDate(ctx, { entity: at('/blog/post'), from: 'firstItemCreated' });
    assert.equal(fromItems.create?.value, first.versions[0]!.createdTimestamp);
    const bad = await planPublishedDate(ctx, { entity: at('/blog/post'), date: '26 Nov 2026' });
    assert.match(bad.blocked.join(' '), /UTC/);

    const args = { entity: at('/blog/post'), date: '2026-10-05T08:00:00' };
    const plan = await planPublishedDate(ctx, args);
    const result = await applyPublishedDate(ctx, args, plan.planId);
    assert.equal(result.applied, true);
    assert.equal(baack.liveValue(baack.item(entity.urn, 'dateTime', 'published')!)['value'], '2026-10-05T08:00:00');

    const again = await planPublishedDate(ctx, args);
    assert.equal(again.create, undefined);
    assert.match(again.warnings.join(' '), /kept as it is/);
  });
});
