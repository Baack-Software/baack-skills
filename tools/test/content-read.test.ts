import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { FakeBaack } from './fake-baack.ts';
import { HttpError } from '../src/mock-api.ts';
import { realWrites, tool } from './tool-helpers.ts';

const realFetch = globalThis.fetch;
let fake: FakeBaack;

beforeEach(() => {
  fake = new FakeBaack();
  const vets = fake.addEntity('/sectors/vets', 'en-GB');
  const title = fake.addItem(vets, 'text', 'hero_title', { value: 'Care for every pet' });
  fake.addItem(vets, 'markdown', 'intro', { value: 'Independent **vets**.' });
  fake.addItem(vets, 'link', 'cta', { href: '/contact', text: 'Talk to us' });
  fake.saveDraft(title, { value: 'Care for every animal' });
  fake.addEntity('/sectors/vets', 'de-DE');
  const dentists = fake.addEntity('/sectors/dentists', 'en-GB', { published: false });
  fake.addItem(dentists, 'text', 'hero_title', { value: 'Smiles' });
  fake.addEntity('/sectors-old', 'en-GB');
  fake.addEntity('/about', 'en-GB');
  fake.addList('sectors', [vets.urn, dentists.urn]);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('list-pages', () => {
  it('filters by path prefix on whole segments, language and status', async () => {
    const all = await tool(fake, 'list-pages', { path: '/sectors' });
    assert.deepEqual(all.pages.map((p: any) => `${p.path} ${p.language}`), ['/sectors/dentists en-GB', '/sectors/vets de-DE', '/sectors/vets en-GB']);
    const english = await tool(fake, 'list-pages', { path: '/sectors', language: 'en-GB', status: 'unpublished' });
    assert.deepEqual(english.pages.map((p: any) => p.path), ['/sectors/dentists']);
    const limited = await tool(fake, 'list-pages', { limit: '2' });
    assert.equal(limited.pages.length, 2);
    assert.equal(limited.truncated, true);
    assert.equal(realWrites(fake).length, 0);
  });

  it('reads the raw entity when the search is thin, never the view, and reports a page it cannot read', async () => {
    const dentists = fake.entities.find((e) => e.name.endsWith('/sectors/dentists'))!;
    const vetsDe = fake.entities.find((e) => e.name.endsWith('/sectors/vets') && e.language === 'de-DE')!;
    fake.handlers.push((method, url, _body, self) => {
      // A search that names each page but gives no language or status.
      if (method === 'POST' && url.pathname === '/n/v1/search/') {
        return { urn: 'urn:search:thin', status: 'FULL_RESULT', items: self.entities.map((e) => ({ urn: e.urn, url: 'x', type: 'ENTITY', name: e.name, item: { name: e.name } })), pagination: { isMorePages: false } };
      }
      // An unpublished page has no rendered view; one page's record can't be read at all.
      if (method === 'GET' && url.pathname === `/v/v1/entityview/${dentists.urn}`) throw new HttpError(404, 'no view');
      if (method === 'GET' && url.pathname === `/n/v1/entity/${vetsDe.urn}`) throw new HttpError(404, 'gone');
      return undefined;
    });
    const result = await tool(fake, 'list-pages', { path: '/sectors' });
    assert.deepEqual(result.pages.map((p: any) => `${p.path} ${p.language} ${p.status}`), ['/sectors/dentists en-GB DRAFT_UNPUBLISHED', '/sectors/vets en-GB PUBLISHED_WITH_DRAFTS']);
    assert.deepEqual(result.unreadable.map((p: any) => p.path), ['/sectors/vets']);
    assert.match(result.unreadable[0].problem, new RegExp(`Not found: GET ENTITY ${vetsDe.urn}\\.`));
    assert.equal(fake.requests.some((r) => r.path.startsWith('/v/v1/entityview/')), false);
  });

  it('refuses a status it does not know', async () => {
    await assert.rejects(tool(fake, 'list-pages', { status: 'draft' }), /published, unpublished/);
  });
});

describe('get-page', () => {
  it('reads live values with markdown as source, and newest with --latest', async () => {
    const live = await tool(fake, 'get-page', { path: '/sectors/vets', language: 'en-GB' });
    assert.equal(live.found, true);
    const title = live.items.find((i: any) => i.name === 'hero_title');
    assert.equal(title.value, 'Care for every pet');
    assert.equal(title.draftWaiting, true);
    assert.equal(live.items.find((i: any) => i.name === 'intro').value, 'Independent **vets**.');

    const latest = await tool(fake, 'get-page', { path: '/sectors/vets', language: 'en-GB', latest: true });
    const newest = latest.items.find((i: any) => i.name === 'hero_title');
    assert.equal(newest.value, 'Care for every animal');
    assert.deepEqual(newest.live, { value: 'Care for every pet' });
  });

  it('reports a miss instead of another language', async () => {
    const miss = await tool(fake, 'get-page', { path: '/sectors/dentists', language: 'fr-FR' });
    assert.equal(miss.found, false);
    assert.equal(miss.siteWouldShow.language, 'en-GB');
    const none = await tool(fake, 'get-page', { path: '/nowhere', language: 'en-GB' });
    assert.equal(none.found, false);
  });

  it('needs a language with a path', async () => {
    await assert.rejects(tool(fake, 'get-page', { path: '/about' }), /--language/);
  });
});

describe('lists', () => {
  it('lists the lists, and reads one by name in order', async () => {
    const lists = await tool(fake, 'list-lists');
    assert.deepEqual(lists.lists.map((l: any) => [l.name, l.entries]), [['sectors', 2]]);
    const sectors = await tool(fake, 'get-list', { name: 'sectors' });
    assert.deepEqual(sectors.entries.map((e: any) => [e.path, e.status]), [
      ['/sectors/vets', 'PUBLISHED_WITH_DRAFTS'],
      ['/sectors/dentists', 'DRAFT_UNPUBLISHED'],
    ]);
    await assert.rejects(tool(fake, 'get-list', { name: 'products' }), /No entity list/);
  });
});

describe('get-history', () => {
  it('lists versions newest first, marking the live one and the waiting draft', async () => {
    const history = await tool(fake, 'get-history', { path: '/sectors/vets', language: 'en-GB', item: ['hero_title'] });
    const [item] = history.items;
    assert.equal(item.key, 'text hero_title:0');
    assert.equal(item.waitingDrafts, 1);
    assert.deepEqual(item.versions.map((v: any) => [v.value, v.live, v.waiting]), [
      ['Care for every animal', false, true],
      ['Care for every pet', true, false],
    ]);
    assert.equal(item.versions[0].savedBy, null);
    assert.match(history.note, /savedBy is null/);
  });

  it('refuses an item the page lacks', async () => {
    await assert.rejects(tool(fake, 'get-history', { path: '/sectors/vets', language: 'en-GB', item: ['nope'] }), /no item nope:0/);
  });
});

describe('list-drafts', () => {
  it('lists pages with drafts waiting, their age, and the unpublished pages', async () => {
    const drafts = await tool(fake, 'list-drafts', { path: '/sectors' });
    assert.equal(drafts.pagesWithDrafts, 1);
    const [page] = drafts.pages;
    assert.equal(page.path, '/sectors/vets');
    assert.deepEqual(page.items.map((i: any) => i.key), ['text hero_title:0']);
    assert.equal(page.ageDays, 12); // saved 26 November after 09:00, now 9 December 09:00
    assert.deepEqual(drafts.unpublished.map((p: any) => p.path), ['/sectors/dentists']);
    assert.equal(realWrites(fake).length, 0);
  });

  it('reads histories only for pages whose status says they have drafts', async () => {
    const before = fake.requests.length;
    const drafts = await tool(fake, 'list-drafts');
    assert.ok(drafts.pagesFound > 2);
    const views = fake.requests.slice(before).filter((r) => r.path.startsWith('/v/v1/entityview/'));
    assert.equal(views.length, 1);
  });

  it('still lists a page marked as having drafts when none can be found', async () => {
    const page = fake.entities.find((e) => e.status === 'PUBLISHED')!;
    page.status = 'PUBLISHED_WITH_DRAFTS';
    const drafts = await tool(fake, 'list-drafts');
    page.status = 'PUBLISHED';
    assert.equal(drafts.pagesWithDrafts, 2);
    const found = drafts.pages.find((p: any) => p.urn === page.urn);
    assert.deepEqual(found.items, []);
    assert.match(found.problem, /status says it has drafts/);
  });
});
