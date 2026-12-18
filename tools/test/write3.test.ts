import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { MemoryAudit } from '../src/core/audit.ts';
import { BaackMcpError } from '../src/core/errors.ts';
import { applyImage, planImage } from '../src/core/images.ts';
import { applyListAdd, planListAdd } from '../src/core/lists.ts';
import type { WriteContext } from '../src/core/publish.ts';
import { applyRename, planRename } from '../src/core/rename.ts';
import { applyReplace, planReplace, replaced, type ReplaceArgs } from '../src/core/replace.ts';
import { applyRestore, planRestore } from '../src/core/restore.ts';
import { FakeBaack } from './fake-baack.ts';

function setUp() {
  const baack = new FakeBaack();
  const audit = new MemoryAudit();
  const ctx: WriteContext = { client: baack.client, apiUrl: 'https://api.test.baack.co', audit };
  return { baack, audit, ctx };
}
const at = (path: string, language = 'en') => ({ path, language, variant: '' });
const refusal = (code: string) => (error: unknown) => error instanceof BaackMcpError && error.code === code;

describe('replace', () => {
  it('replaces a phrase there exactly once, and an href only as a whole address', () => {
    assert.deepEqual(replaced('From £10 a month', 'value', '£10', '£12'), { value: 'From £12 a month' });
    assert.deepEqual(replaced('From £12 a month', 'value', '£10', '£12'), { done: true });
    assert.match((replaced('£10 or £10', 'value', '£10', '£12') as { stop: string }).stop, /2 times/);
    assert.match((replaced('Free', 'value', '£10', '£12') as { stop: string }).stop, /isn't there/);
    assert.deepEqual(replaced('/pricing#plans', 'href', '/pricing', '/plans'), { value: '/plans#plans' });
    assert.deepEqual(replaced('/plans?x=1', 'href', '/pricing', '/plans'), { done: true });
    assert.match((replaced('/en-US/pricing', 'href', '/pricing', '/plans') as { stop: string }).stop, /href is/);
    assert.match((replaced('/pricing-old', 'href', '/pricing', '/plans') as { stop: string }).stop, /href is/);
    assert.deepEqual(replaced('Cost: $5', 'value', '$5', '$$6'), { value: 'Cost: $$6' }, 'no $ patterns in the replacement');
  });

  it('saves changes as drafts across entities, from markdown source not rendered HTML', async () => {
    const { baack, ctx } = setUp();
    const home = baack.addEntity('/');
    const pricing = baack.addEntity('/pricing');
    const intro = baack.addItem(home, 'markdown', 'intro', { value: 'Plans from **£10**.' });
    const nav = baack.addItem(pricing, 'link', 'nav', { href: '/pricing#plans', text: 'Pricing', rel: 'me' });
    const args: ReplaceArgs = {
      entities: [
        { entity: at('/'), changes: [{ kind: 'markdown', name: 'intro', field: 'value', from: '£10', to: '£12' }] },
        { entity: at('/pricing'), changes: [{ kind: 'link', name: 'nav', field: 'href', from: '/pricing', to: '/plans' }] },
      ],
    };
    const plan = await planReplace(ctx, args);
    assert.deepEqual(plan.blocked, []);
    assert.deepEqual(plan.entities[0]!.changes[0]!.to, { value: 'Plans from **£12**.' });
    await applyReplace(ctx, args, plan.planId);
    assert.deepEqual(baack.latestValue(intro), { value: 'Plans from **£12**.' });
    assert.deepEqual(baack.liveValue(intro), { value: 'Plans from **£10**.' }, 'live until a publish');
    assert.deepEqual(baack.latestValue(nav), { href: '/plans#plans', text: 'Pricing', rel: 'me' });
    const again = await planReplace(ctx, args);
    assert.deepEqual(again.entities.map((e) => e.done), [['markdown intro:0'], ['link nav:0']], 'a second run finds its drafts done');
    assert.deepEqual(again.entities.map((e) => e.changes.length), [0, 0]);
  });

  it('stops on a phrase that is not there, and writes nothing', async () => {
    const { baack, ctx } = setUp();
    const home = baack.addEntity('/');
    baack.addItem(home, 'text', 'price', { value: 'Free' });
    const args: ReplaceArgs = { entities: [{ entity: at('/'), changes: [{ kind: 'text', name: 'price', field: 'value', from: '£10', to: '£12' }] }] };
    const plan = await planReplace(ctx, args);
    assert.match(plan.blocked.join(' '), /isn't there/);
    await assert.rejects(applyReplace(ctx, args, plan.planId), refusal('PLAN_BLOCKED'));
    assert.equal(baack.writes().length, 0);
  });

  it('changes a waiting draft with a warning, leaves it with overDraft: false, and creates text with set', async () => {
    const { baack, ctx } = setUp();
    const home = baack.addEntity('/');
    const price = baack.addItem(home, 'text', 'price', { value: '£10' });
    baack.saveDraft(price, { value: '£10 a month' });
    const change = { kind: 'text' as const, name: 'price', field: 'value' as const, from: '£10', to: '£12' };
    const left = await planReplace(ctx, { entities: [{ entity: at('/'), changes: [{ ...change, overDraft: false }] }] });
    assert.equal(left.entities[0]!.left[0]!.key, 'text price:0');
    const over = await planReplace(ctx, { entities: [{ entity: at('/'), changes: [change, { kind: 'text', name: 'note', field: 'value', set: 'New' }] }] });
    assert.deepEqual(over.entities[0]!.changes.map((c) => [c.key, c.action, c.to]), [
      ['text price:0', 'update', { value: '£12 a month' }],
      ['text note:0', 'create', { value: 'New' }],
    ]);
    assert.match(over.warnings.join(' '), /price:0: a draft is already waiting/);
  });

  it('publishes changed entities only when every waiting draft is covered', async () => {
    const { baack, ctx } = setUp();
    const home = baack.addEntity('/');
    baack.addItem(home, 'dateTime', 'published', { value: '2026-11-01T09:00:00' });
    const price = baack.addItem(home, 'text', 'price', { value: '£10' });
    const other = baack.addItem(home, 'text', 'other', { value: 'x' });
    baack.saveDraft(other, { value: 'y' });
    const args: ReplaceArgs = { publish: true, entities: [{ entity: at('/'), changes: [{ kind: 'text', name: 'price', field: 'value', from: '£10', to: '£12' }] }] };
    assert.match((await planReplace(ctx, args)).blocked.join(' '), /didn't write: text other:0/);
    const checked: ReplaceArgs = { ...args, entities: [{ ...args.entities[0]!, checkedDrafts: ['other:0'] }] };
    const plan = await planReplace(ctx, checked);
    const result = await applyReplace(ctx, checked, plan.planId);
    assert.equal(result.entities[0]!.publishStatus, 'PUBLISHED');
    assert.equal(baack.liveValue(price)['value'], '£12');
  });
});

describe('rename_entity', () => {
  it('renames an unpublished entity in place, keeping its URN', async () => {
    const { baack, ctx } = setUp();
    const post = baack.addEntity('/blog/old', 'en', { published: false });
    const args = { entity: at('/blog/old'), toPath: '/blog/new' };
    const plan = await planRename(ctx, args);
    assert.equal(plan.toName, '/acme/content/blog/new');
    const result = await applyRename(ctx, args, plan.planId);
    assert.equal(result.entity.urn, post.urn);
    assert.equal(post.name, '/acme/content/blog/new');
  });

  it('needs viaDraft for a published entity, refuses with drafts waiting or the path taken', async () => {
    const { baack, ctx } = setUp();
    const post = baack.addEntity('/blog/old');
    const title = baack.addItem(post, 'text', 'title', { value: 'T' });
    baack.addEntity('/blog/taken');
    assert.match((await planRename(ctx, { entity: at('/blog/old'), toPath: '/blog/new' })).blocked.join(' '), /viaDraft/);
    assert.match((await planRename(ctx, { entity: at('/blog/old'), toPath: '/blog/taken', viaDraft: true })).blocked.join(' '), /has a en entity already/);
    baack.saveDraft(title, { value: 'Draft' });
    assert.match((await planRename(ctx, { entity: at('/blog/old'), toPath: '/blog/new', viaDraft: true })).blocked.join(' '), /Drafts are waiting/);
  });

  it('renames a published entity via draft, and publishes it again', async () => {
    const { baack, ctx } = setUp();
    const post = baack.addEntity('/blog/old');
    const args = { entity: at('/blog/old'), toPath: '/blog/new', viaDraft: true };
    const plan = await planRename(ctx, args);
    assert.deepEqual(plan.blocked, []);
    const result = await applyRename(ctx, args, plan.planId);
    assert.equal(post.name, '/acme/content/blog/new');
    assert.equal(post.status, 'PUBLISHED');
    assert.match(result.undo, /from \/blog\/new to \/blog\/old/);
  });
});

describe('add_to_entity_list', () => {
  it('adds at the top, keeping every earlier entry, and logs the list as it was', async () => {
    const { baack, audit, ctx } = setUp();
    const a = baack.addEntity('/blog/a');
    const b = baack.addEntity('/blog/b');
    const post = baack.addEntity('/blog/new');
    const list = baack.addList('/acme/entitylist/blog/', [a.urn, b.urn]);
    const args = { listUrn: list.urn, entity: at('/blog/new') };
    const plan = await planListAdd(ctx, args);
    assert.deepEqual(plan.add, { sortOrder: -1, position: 'top' });
    await applyListAdd(ctx, args, plan.planId);
    assert.deepEqual(list.entities.map((e) => [e.entity.urn, e.sortOrder]), [[a.urn, 0], [b.urn, 1], [post.urn, -1]]);
    assert.deepEqual((audit.entries[0]!.before as { entities: unknown[] }).entities.length, 2);
    assert.equal((await planListAdd(ctx, args)).add, undefined, 'already there');
  });

  it('fails loudly when the save loses an entry', async () => {
    const { baack, ctx } = setUp();
    const a = baack.addEntity('/blog/a');
    baack.addEntity('/blog/new');
    const list = baack.addList('blog', [a.urn]);
    baack.loseFirstListEntry = true;
    const args = { listUrn: list.urn, entity: at('/blog/new') };
    await assert.rejects(applyListAdd(ctx, args, (await planListAdd(ctx, args)).planId), refusal('LIST_CHANGED'));
  });
});

describe('restore_item_version', () => {
  it('saves the version before the newest as a new draft, from source', async () => {
    const { baack, ctx } = setUp();
    const post = baack.addEntity('/blog/post');
    const body = baack.addItem(post, 'markdown', 'body', { value: '# Good' });
    baack.saveDraft(body, { value: '# Bad' });
    const args = { entity: at('/blog/post'), kind: 'markdown' as const, name: 'body' };
    const blocked = await planRestore(ctx, { ...args, overDraft: false });
    assert.match(blocked.blocked.join(' '), /overDraft/, 'the bad version is a waiting draft');
    const plan = await planRestore(ctx, { ...args, publish: true, checkedDrafts: ['body:0'] });
    assert.deepEqual(plan.restore.value, { value: '# Good' });
    assert.deepEqual(plan.newest.value, { value: '# Bad' });
    assert.match(plan.warnings.join(' '), /body:0 is already waiting/);
    const result = await applyRestore(ctx, { ...args, publish: true, checkedDrafts: ['body:0'] }, plan.planId);
    assert.equal(result.publishStatus, 'PUBLISHED');
    assert.equal(baack.liveValue(body)['value'], '# Good');
    assert.equal(body.versions.length, 3, 'the bad version stays in history');
  });

  it('restores a named version', async () => {
    const { baack, ctx } = setUp();
    const post = baack.addEntity('/p', 'en', { published: false });
    const title = baack.addItem(post, 'text', 'title', { value: 'One' });
    baack.saveDraft(title, { value: 'Two' });
    baack.saveDraft(title, { value: 'Three' });
    const args = { entity: at('/p'), kind: 'text' as const, name: 'title', versionUrn: title.versions[0]!.urn };
    const plan = await planRestore(ctx, args);
    await applyRestore(ctx, args, plan.planId);
    assert.equal(baack.latestValue(title)['value'], 'One');
    await assert.rejects(planRestore(ctx, { ...args, versionUrn: 'urn:nope' }), refusal('VERSION_NOT_FOUND'));
  });
});

describe('upload_image', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baack-tools-img-'));
  const png = join(dir, 'shot.png');
  const notImage = join(dir, 'notes.txt');
  writeFileSync(notImage, 'not an image');
  const made = sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#3366cc' } }).png().toFile(png);

  it('creates an image item with three WebP sizes, never enlarged', async () => {
    await made;
    const { baack, ctx } = setUp();
    const page = baack.addEntity('/solutions/crm');
    const args = { entity: at('/solutions/crm'), name: 'hero', file: png, altText: 'The CRM board' };
    const plan = await planImage(ctx, args);
    assert.equal(plan.action, 'create');
    assert.deepEqual(plan.sizes, [
      { size: 'DEFAULT', width: 960 },
      { size: 'MEDIUM', width: 1600 },
      { size: 'LARGE', width: 2000 },
    ]);
    const result = await applyImage(ctx, args, plan.planId);
    assert.deepEqual(baack.uploads.map((u) => [u.size, u.type]), [['DEFAULT', 'image/webp'], ['MEDIUM', 'image/webp'], ['LARGE', 'image/webp']]);
    assert.match(String(result.src), /^https:\/\/static\.baack\.co\//);
    assert.equal(baack.item(page.urn, 'image', 'hero')!.versions.length, 1);
  });

  it('leaves an image with files to the editors, and replaces it at new addresses via a publish', async () => {
    await made;
    const { baack, ctx } = setUp();
    const page = baack.addEntity('/solutions/crm');
    baack.addItem(page, 'dateTime', 'published', { value: '2026-11-01T09:00:00' });
    const hero = baack.addItem(page, 'image', 'hero', { altText: 'Old', src: 'https://static.baack.co/acme/old.webp' });
    const args = { entity: at('/solutions/crm'), name: 'hero', file: png, altText: 'New' };
    assert.match((await planImage(ctx, args)).blocked.join(' '), /pass replace/);
    const plan = await planImage(ctx, { ...args, replace: true });
    assert.deepEqual(plan.blocked, []);
    await applyImage(ctx, { ...args, replace: true }, plan.planId);
    assert.equal(hero.versions.length, 2, 'a new version');
    assert.equal(hero.liveUrn, hero.versions[1]!.urn);
    assert.notEqual(baack.liveValue(hero)['src'], 'https://static.baack.co/acme/old.webp');
    assert.ok(baack.uploads.every((u) => u.urn === hero.versions[1]!.urn), 'uploaded to the version now live');
  });

  it('refuses a replace while drafts are waiting, and a file that is not an image', async () => {
    await made;
    const { baack, ctx } = setUp();
    const page = baack.addEntity('/solutions/crm');
    baack.addItem(page, 'image', 'hero', { altText: 'Old', src: 'https://static.baack.co/acme/old.webp' });
    const title = baack.addItem(page, 'text', 'title', { value: 'T' });
    baack.saveDraft(title, { value: 'Draft' });
    const plan = await planImage(ctx, { entity: at('/solutions/crm'), name: 'hero', file: png, altText: 'New', replace: true });
    assert.match(plan.blocked.join(' '), /take its drafts live/);
    await assert.rejects(planImage(ctx, { entity: at('/solutions/crm'), name: 'hero', file: notImage, altText: 'x' }), refusal('NOT_AN_IMAGE'));
  });
});
