import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FakeEntity } from '../src/mock-api.ts';
import { FakeBaack } from './fake-baack.ts';
import { planAndApply, realWrites, tool } from './tool-helpers.ts';

const realFetch = globalThis.fetch;
let fake: FakeBaack;
let vets: FakeEntity;
let dentists: FakeEntity;

const vetsPage = { path: '/sectors/vets', language: 'en-GB' };
const code = (name: string) => (error: any) => error.code === name;

beforeEach(() => {
  fake = new FakeBaack();
  vets = fake.addEntity('/sectors/vets', 'en-GB');
  fake.addItem(vets, 'text', 'hero_title', { value: 'Care for every pet' });
  fake.addItem(vets, 'markdown', 'intro', { value: 'Call us on 01234 567890 today.' });
  fake.addItem(vets, 'link', 'cta', { href: '/pricing', text: 'See prices' });
  const strap = fake.addItem(vets, 'text', 'strap', { value: 'Old strap' });
  fake.saveDraft(strap, { value: 'Someone else\'s strap' });
  dentists = fake.addEntity('/sectors/dentists', 'en-GB', { published: false });
  fake.addItem(dentists, 'text', 'hero_title', { value: 'Smiles' });
  fake.addItem(dentists, 'link', 'cta', { href: '/pricing#teams', text: 'See prices' });
  fake.addEntity('/about', 'en-GB');
  fake.addList('sectors', [vets.urn]);
  fake.addRecord('/n/v1/identity/', { urn: 'urn:identity:sam', label: 'Sam Publisher' });
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('create-page', () => {
  const input = {
    path: '/sectors/farms',
    language: 'en-GB',
    items: [
      { kind: 'text', name: 'hero_title', value: 'For farms' },
      { kind: 'reference', name: 'more', entityPath: '/about' },
    ],
  };

  it('plans without writing, then creates an unpublished page', async () => {
    const plan = await tool(fake, 'create-page', {}, undefined, input);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(plan.create.map((c: any) => c.key), ['text hero_title:0', 'reference more:0']);
    const applied = await tool(fake, 'create-page', {}, plan.planId, input);
    assert.equal(applied.page.status, 'DRAFT_UNPUBLISHED');
    assert.equal(applied.created.length, 2);
    // Run again: nothing left to create, and the plan says it's resuming.
    const again = await tool(fake, 'create-page', {}, undefined, input);
    assert.equal(again.create.length, 0);
    assert.match(again.resuming, /exists, unpublished/);
  });

  it('refuses a path that has a published page, and an image item', async () => {
    const plan = await tool(fake, 'create-page', {}, undefined, { ...input, path: '/sectors/vets' });
    assert.match(plan.blocked.join(' '), /published/);
    await assert.rejects(tool(fake, 'create-page', {}, plan.planId, { ...input, path: '/sectors/vets' }), code('PLAN_BLOCKED'));
    const image = await tool(fake, 'create-page', {}, undefined, { ...input, items: [{ kind: 'image', name: 'hero' }] });
    assert.match(image.blocked.join(' '), /upload-image/);
  });

  it('refuses an apply with another plan\'s id', async () => {
    await assert.rejects(tool(fake, 'create-page', {}, 'not-the-plan', input), code('PLAN_CHANGED'));
    assert.equal(realWrites(fake).length, 0);
  });
});

describe('save-drafts', () => {
  it('saves a draft on a published page, with before and after', async () => {
    const values = { ...vetsPage, item: ['hero_title'], value: 'Care for every animal' };
    const plan = await tool(fake, 'save-drafts', values);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(plan.save[0].before.live, { value: 'Care for every pet' });
    assert.deepEqual(plan.save[0].after, { value: 'Care for every animal' });
    const applied = await tool(fake, 'save-drafts', values, plan.planId);
    assert.equal(applied.saved[0].draftWaiting, true);
    const item = fake.item(vets.urn, 'text', 'hero_title')!;
    assert.equal(fake.liveValue(item)['value'], 'Care for every pet');
    assert.equal(fake.latestValue(item)['value'], 'Care for every animal');
    const again = await tool(fake, 'save-drafts', values);
    assert.equal(again.save.length, 0);
    assert.equal(again.unchanged.length, 1);
  });

  it('saves on top of a waiting draft, saying so, and changes several from --input', async () => {
    const input = {
      changes: [
        { page: '/sectors/vets', language: 'en-GB', item: 'strap', value: 'New strap' },
        { page: '/sectors/vets', language: 'en-GB', item: 'cta', value: { href: '/prices' } },
      ],
    };
    const plan = await tool(fake, 'save-drafts', {}, undefined, input);
    const strap = fake.item(vets.urn, 'text', 'strap')!;
    const draft = fake.latestValue(strap);
    const versions = strap.versions.length;
    assert.deepEqual(plan.overDrafts.map((o: any) => [o.key, o.draft]), [['text strap:0', draft]]);
    assert.match(plan.warnings.join(' '), /strap:0: a draft is already waiting/);
    assert.deepEqual(plan.save.map((s: any) => [s.key, s.overDraft]), [['text strap:0', true], ['link cta:0', false]]);
    assert.deepEqual(plan.save[1].after, { href: '/prices', text: 'See prices' });
    await tool(fake, 'save-drafts', {}, plan.planId, input);
    assert.equal(fake.latestValue(strap)['value'], 'New strap');
    assert.equal(fake.liveValue(strap)['value'], 'Old strap', 'live until a publish');
    assert.equal(strap.versions.length, versions + 1);
    assert.deepEqual(strap.versions.at(-2)!.fields, draft, 'the earlier draft stays in history');
  });

  it('refuses a missing item, and an apply after the content changed', async () => {
    const missing = await tool(fake, 'save-drafts', { ...vetsPage, item: ['nope'], value: 'x' });
    assert.match(missing.blocked.join(' '), /add-item/);
    const values = { ...vetsPage, item: ['hero_title'], value: 'New' };
    const plan = await tool(fake, 'save-drafts', values);
    fake.saveDraft(fake.item(vets.urn, 'text', 'hero_title')!, { value: 'An editor got there first' });
    await assert.rejects(tool(fake, 'save-drafts', values, plan.planId), code('PLAN_CHANGED'));
  });
});

describe('add-to-list', () => {
  it('adds a page at the top, and reports one that is there already', async () => {
    const values = { list: ['sectors'], path: '/sectors/dentists', language: 'en-GB' };
    const { plan, applied } = await planAndApply(fake, 'add-to-list', values);
    assert.equal(plan.add.position, 'top');
    assert.match(plan.warnings.join(' '), /unpublished/);
    assert.equal(applied.applied, true);
    const list = await tool(fake, 'get-list', { name: 'sectors' });
    assert.deepEqual(list.entries.map((e: any) => e.path), ['/sectors/dentists', '/sectors/vets']);
    const again = await tool(fake, 'add-to-list', values);
    assert.equal(again.add, null);
  });

  it('refuses a position it does not know, and needs one list', async () => {
    await assert.rejects(tool(fake, 'add-to-list', { list: ['sectors'], ...vetsPage, position: 'middle' }), /top, bottom/);
    await assert.rejects(tool(fake, 'add-to-list', { ...vetsPage }), /one --list/);
  });
});

describe('request-approval', () => {
  const values = { path: '/sectors/dentists', language: 'en-GB', assignee: 'urn:identity:sam', due: '2026-12-15', description: 'A new sector page.' };

  it('creates one task linked to the page, and none on a rerun', async () => {
    const plan = await tool(fake, 'request-approval', values);
    assert.equal(realWrites(fake).length, 0);
    assert.equal(plan.task.assignee.label, 'Sam Publisher');
    assert.match(plan.task.description, /unpublished, with 2 items/);
    const applied = await tool(fake, 'request-approval', values, plan.planId);
    const task = fake.recordsAt('/n/v1/task/')[0]!;
    assert.equal(task.title, 'Review and publish: /sectors/dentists (en-GB)');
    assert.equal(task.dueTimestamp, '2026-12-15T17:00:00');
    assert.deepEqual(task.associatedEntities, [{ urn: dentists.urn }]);
    assert.deepEqual(task.blockedBy, []);
    assert.equal(applied.task.urn, task.urn);
    const again = await tool(fake, 'request-approval', values);
    assert.equal(again.task, null);
    assert.equal(again.existing.urn, task.urn);
  });

  it('refuses without a due date or with an unknown assignee', async () => {
    const noDue = await tool(fake, 'request-approval', { ...values, due: undefined });
    assert.match(noDue.blocked.join(' '), /--due/);
    const nobody = await tool(fake, 'request-approval', { ...values, assignee: 'urn:identity:nobody' });
    assert.match(nobody.blocked.join(' '), /couldn't be read/);
    await assert.rejects(tool(fake, 'request-approval', { ...values, assignee: 'urn:identity:nobody' }, nobody.planId), code('PLAN_BLOCKED'));
  });
});

describe('add-item', () => {
  it('adds to an unpublished page', async () => {
    const values = { path: '/sectors/dentists', language: 'en-GB', kind: 'long', name: 'practices', value: '120' };
    const { plan, applied } = await planAndApply(fake, 'add-item', values);
    assert.equal(plan.live, false);
    assert.equal(applied.applied, true);
    assert.equal(fake.latestValue(fake.item(dentists.urn, 'long', 'practices')!)['value'], 120);
  });

  it('refuses a published page without --allow-live, saying it goes live at once', async () => {
    const values = { ...vetsPage, kind: 'text', name: 'faq', value: 'Q?' };
    const plan = await tool(fake, 'add-item', values);
    assert.match(plan.warnings.join(' '), /GOES LIVE AT ONCE/);
    await assert.rejects(tool(fake, 'add-item', values, plan.planId), code('PLAN_BLOCKED'));
    const allowed = await planAndApply(fake, 'add-item', { ...values, 'allow-live': true });
    assert.equal(allowed.applied.applied, true);
  });

  it('refuses an item that exists', async () => {
    const plan = await tool(fake, 'add-item', { ...vetsPage, kind: 'text', name: 'hero_title', value: 'x', 'allow-live': true });
    assert.match(plan.blocked.join(' '), /save-drafts/);
  });
});

describe('restore-version', () => {
  it('saves the version before the newest as a new draft', async () => {
    const title = fake.item(vets.urn, 'text', 'hero_title')!;
    fake.saveDraft(title, { value: 'A mistake' });
    const values = { ...vetsPage, item: ['hero_title'] };
    const { plan, applied } = await planAndApply(fake, 'restore-version', values);
    assert.equal(plan.restore.value.value, 'Care for every pet');
    assert.equal(applied.applied, true);
    assert.equal(fake.latestValue(title)['value'], 'Care for every pet');
    assert.equal(title.versions.length, 3);
  });

  it('warns when it saves on top of a waiting draft', async () => {
    const plan = await tool(fake, 'restore-version', { ...vetsPage, item: ['strap'] });
    assert.deepEqual(plan.blocked, []);
    assert.match(plan.warnings.join(' '), /strap:0 is already waiting/);
  });
});

describe('create-translation', () => {
  it('copies the structure, flagging untranslated items, and refuses an existing translation', async () => {
    const input = { items: [{ kind: 'text', name: 'hero_title', value: 'Pflege für jedes Haustier' }] };
    const values = { ...vetsPage, 'target-language': 'de-DE' };
    const plan = await tool(fake, 'create-translation', values, undefined, input);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(plan.untranslated, ['link cta:0', 'markdown intro:0', 'text strap:0']);
    const applied = await tool(fake, 'create-translation', values, plan.planId, input);
    assert.equal(applied.page.language, 'de-DE');
    assert.equal(applied.page.status, 'DRAFT_UNPUBLISHED');
    const german = await tool(fake, 'get-page', { path: '/sectors/vets', language: 'de-DE' });
    assert.equal(german.items.find((i: any) => i.name === 'hero_title').value, 'Pflege für jedes Haustier');
    assert.equal(german.items.find((i: any) => i.name === 'strap').value, 'Old strap');

    fake.saveDraft(fake.item(fake.entities.at(-1)!.urn, 'text', 'hero_title')!, { value: 'Edited' });
    const again = await tool(fake, 'create-translation', values, undefined, input);
    assert.match(again.blocked.join(' '), /exists already/);
  });

  it('lists the prices it copies, with their currency, and warns', async () => {
    fake.addItem(vets, 'money', 'price', { currencyCode: 'GBP', unitValue: 4900 });
    const plan = await tool(fake, 'create-translation', { ...vetsPage, 'target-language': 'de-DE' });
    assert.deepEqual(plan.pricesCopied, [{ key: 'money price:0', currency: 'GBP', value: 49 }]);
    assert.match(plan.warnings.join(' '), /1 prices are copied as they are, in GBP, from the en-GB page/);
    const given = await tool(fake, 'create-translation', { ...vetsPage, 'target-language': 'de-DE' }, undefined, {
      items: [{ kind: 'money', name: 'price', currencyCode: 'EUR', unitValue: 5500 }],
    });
    assert.deepEqual(given.pricesCopied, [], 'a price given for the new language is not copied');
  });
});

describe('replace-in-content', () => {
  it('finds an address across pages and saves drafts, skipping nothing it can change', async () => {
    const values = { find: '/pricing', 'replace-with': '/prices', path: '/sectors' };
    const plan = await tool(fake, 'replace-in-content', values);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(plan.pages.map((p: any) => [p.page, p.changes.map((c: any) => c.to.href)]), [
      ['/sectors/dentists', ['/prices#teams']],
      ['/sectors/vets', ['/prices']],
    ]);
    await tool(fake, 'replace-in-content', values, plan.planId);
    assert.equal(fake.latestValue(fake.item(vets.urn, 'link', 'cta')!)['href'], '/prices');
    assert.equal(fake.liveValue(fake.item(vets.urn, 'link', 'cta')!)['href'], '/pricing');
    const again = await tool(fake, 'replace-in-content', values);
    assert.equal(again.pages.length, 0);
  });

  it('changes a waiting draft with a warning, skips repeated phrases, and refuses a changed plan', async () => {
    fake.saveDraft(fake.item(vets.urn, 'markdown', 'intro')!, { value: 'Call 01234 567890 or 01234 567890.' });
    const plan = await tool(fake, 'replace-in-content', { find: '01234 567890', 'replace-with': '01234 000000' });
    assert.equal(plan.skipped.length, 1);
    const strap = await tool(fake, 'replace-in-content', { find: 'Someone', 'replace-with': 'Anyone' });
    assert.deepEqual(strap.pages[0].changes.map((c: any) => c.key), ['text strap:0']);
    assert.match(strap.warnings.join(' '), /strap:0: a draft is already waiting/);
    fake.saveDraft(fake.item(vets.urn, 'text', 'hero_title')!, { value: 'Care for every pet, Someone' });
    await assert.rejects(tool(fake, 'replace-in-content', { find: 'Someone', 'replace-with': 'Anyone' }, strap.planId), code('PLAN_CHANGED'));
  });

  it('reports live text a waiting draft has taken the phrase out of', async () => {
    const plan = await tool(fake, 'replace-in-content', { find: 'Old strap', 'replace-with': 'New strap' });
    assert.equal(plan.pages.length, 0);
    assert.deepEqual(plan.skipped.map((s: any) => [s.page, s.key]), [['/sectors/vets', 'text strap:0']]);
    assert.match(plan.skipped[0].reason, /in the live value, but not in the draft/);
  });
});

describe('set-published-date', () => {
  it('sets the date from the publish time, and keeps one already there', async () => {
    const { plan, applied } = await planAndApply(fake, 'set-published-date', vetsPage);
    assert.equal(plan.create.value, '2026-11-01T09:00:00');
    assert.equal(applied.created.value, '2026-11-01T09:00:00');
    const again = await tool(fake, 'set-published-date', vetsPage);
    assert.equal(again.create, null);
  });

  it('refuses an unpublished page with no date given', async () => {
    const plan = await tool(fake, 'set-published-date', { path: '/sectors/dentists', language: 'en-GB' });
    assert.match(plan.blocked.join(' '), /--date|--source first-item-created/);
  });
});

describe('rename-page', () => {
  it('renames an unpublished page and refuses a published one', async () => {
    const { applied } = await planAndApply(fake, 'rename-page', { path: '/sectors/dentists', language: 'en-GB', 'to-path': '/sectors/dental' });
    assert.equal(applied.to, '/sectors/dental');
    assert.equal(dentists.name, '/acme/content/sectors/dental');
    const plan = await tool(fake, 'rename-page', { ...vetsPage, 'to-path': '/sectors/veterinary' });
    assert.match(plan.blocked.join(' '), /only an unpublished page/);
    await assert.rejects(tool(fake, 'rename-page', { ...vetsPage, 'to-path': '/sectors/veterinary' }, plan.planId), code('PLAN_BLOCKED'));
  });
});
