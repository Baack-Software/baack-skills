import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalisePath, parseEntityName, pathOf, readEntity, summariseEntity } from '../src/core/entities.ts';
import { BaackMcpError, describeError } from '../src/core/errors.ts';
import { locateItem, readItemHistory } from '../src/core/history.ts';
import { findItems, listItems } from '../src/core/items.ts';
import { readEntityList } from '../src/core/lists.ts';
import { readAllPages, readSearchPage, runSearch } from '../src/core/search.ts';
import { fakeApi, get, post } from './fake-api.ts';
import { POST_URN, post as postEntity } from './fixtures.ts';

const VIEW = '/v/v1/entityview/';

describe('items', () => {
  it('lists every item by name and sortOrder, without links back', () => {
    const items = listItems(postEntity());
    assert.deepEqual(
      items.map((i) => `${i.kind}:${i.name}:${i.sortOrder}`),
      ['reference:author:0', 'markdown:body:0', 'text:caption:0', 'text:caption:1', 'text:title:0'],
    );
    const title = items.find((i) => i.name === 'title')!;
    assert.equal(title.value, 'Hello');
    assert.equal('entity' in title, false);
    const author = items.find((i) => i.name === 'author')!;
    assert.deepEqual(author.entityReference, { urn: 'urn:baack:entity:author-1' });
  });

  it('finds items by name, sortOrder and kind', () => {
    assert.equal(findItems(postEntity(), 'caption').length, 2);
    assert.equal(findItems(postEntity(), 'caption', 1)[0]!.value, 'Second');
    assert.equal(findItems(postEntity(), 'caption', 0, 'markdown').length, 0);
  });
});

describe('readEntity', () => {
  it('normalises paths', () => {
    assert.equal(normalisePath('blog/hello/'), '/blog/hello');
    assert.equal(normalisePath(''), '/');
    assert.equal(normalisePath('//x'), '/x');
  });

  it('reads the path from an entity name', () => {
    assert.equal(pathOf('/acme/content/blog/hello'), '/blog/hello');
    assert.equal(pathOf('/acme/content'), '/');
    assert.equal(pathOf('/acme/content/'), '/');
    assert.equal(pathOf('/acme/other/blog'), undefined);
    assert.equal(pathOf('/acme/contents/blog'), undefined);
  });

  it('tells the kinds of entity apart by name', () => {
    assert.deepEqual(parseEntityName('/acme/content/about'), { kind: 'content', company: 'acme', path: '/about' });
    assert.deepEqual(parseEntityName('/acme/company/urn:co:1'), { kind: 'company', company: 'acme', ownerUrn: 'urn:co:1' });
    assert.deepEqual(parseEntityName('/acme/group/urn:g:1/'), { kind: 'group', company: 'acme', ownerUrn: 'urn:g:1' });
    assert.deepEqual(parseEntityName('/acme/identity/urn:i:1'), { kind: 'identity', company: 'acme', ownerUrn: 'urn:i:1' });
    assert.deepEqual(parseEntityName('about'), { kind: 'other' });
  });

  it('refuses a path read answered by a company\'s own entity', async () => {
    const api = fakeApi([get(`${VIEW}about`, postEntity({ name: '/acme/company/urn:co:1' }))]);
    await assert.rejects(readEntity(api.client, { path: '/about', language: 'en-GB', variant: '' }), /There is no exact match/);
  });

  it('reads the home page exactly', async () => {
    const api = fakeApi([get(VIEW, postEntity({ name: '/acme/content' }))]);
    const entity = await readEntity(api.client, { path: '/', language: 'en-GB', variant: '' });
    assert.equal(summariseEntity(entity).path, '/');
  });

  it('reads an exact match by path, language and variant', async () => {
    const api = fakeApi([get(`${VIEW}blog/hello`, postEntity())]);
    const entity = await readEntity(api.client, { path: 'blog/hello', language: 'en-GB', variant: '' });
    assert.equal(entity.urn, POST_URN);
    const query = api.requests[0]!.url.searchParams;
    assert.equal(query.get('language'), 'en-GB');
    assert.equal(query.get('variant'), '');
    assert.equal(query.get('version'), null);
  });

  it('never asks the view for the latest version (a permission-dependent session concept)', async () => {
    const api = fakeApi([get(`${VIEW}blog/hello`, postEntity())]);
    await readEntity(api.client, { path: '/blog/hello', language: 'en-GB', variant: '' });
    assert.equal(api.requests[0]!.url.searchParams.get('version'), null);
  });

  for (const [what, entity] of [
    ['another language', postEntity({ language: 'de-DE' })],
    ['another variant', postEntity({ variant: 'us' })],
    ['another entity', postEntity({ name: '/acme/content/blog' })],
    ['a name that is not a content path', postEntity({ name: '/blog/hello' })],
  ] as const) {
    it(`refuses a fallback to ${what}`, async () => {
      const api = fakeApi([get(`${VIEW}blog/hello`, entity)]);
      await assert.rejects(
        readEntity(api.client, { path: '/blog/hello', language: 'en-GB', variant: '' }),
        (error: unknown) => error instanceof BaackMcpError && error.code === 'ENTITY_MISMATCH',
      );
    });
  }

  it('refuses another entity answering a URN', async () => {
    const api = fakeApi([get(`${VIEW}${POST_URN}`, postEntity({ urn: 'urn:baack:entity:de' }))]);
    await assert.rejects(readEntity(api.client, { urn: POST_URN }), /another entity/);
  });

  it('summarises without raw links', async () => {
    const summary = summariseEntity(postEntity({ alternativeLanguages: [{ urn: 'urn:de', language: 'de-DE' } as never] }));
    assert.equal(summary.variant, '');
    assert.deepEqual(summary.alternativeLanguages, [{ urn: 'urn:de', language: 'de-DE' }]);
  });
});

describe('history', () => {
  const versions = [
    { urn: 'v1', name: 'title', sortOrder: 0, value: 'One', isPublished: false, createdTimestamp: '2026-11-01T09:00:00' },
    { urn: 'v3', name: 'title', sortOrder: 0, value: 'Three', isPublished: false, createdTimestamp: '2026-11-03T09:00:00' },
    { urn: 'v2', name: 'title', sortOrder: 0, value: 'Two', isPublished: true, createdTimestamp: '2026-11-02T09:00:00' },
  ];

  it('orders versions newest first and finds the waiting drafts', async () => {
    const api = fakeApi([get('/n/v1/textitemhistory/urn:t', { history: versions, pagination: { after: 'p2', isMorePages: true } })]);
    const history = await readItemHistory(api.client, 'text', 'urn:t');
    assert.deepEqual(history.versions.map((v) => v.value), ['Three', 'Two', 'One']);
    assert.equal(history.latestPublished?.value, 'Two');
    assert.deepEqual(history.waitingDrafts.map((v) => v.value), ['Three']);
    assert.equal(history.after, 'p2');
    assert.equal(history.isMorePages, true);
  });

  it('treats every version as waiting when none is published', async () => {
    const api = fakeApi([get('/n/v1/markdownitemhistory/urn:m', { history: [versions[0]] })]);
    const history = await readItemHistory(api.client, 'markdown', 'urn:m');
    assert.equal(history.latestPublished, undefined);
    assert.equal(history.waitingDrafts.length, 1);
  });

  it('locates an item on an entity by name and sortOrder', async () => {
    const api = fakeApi([get(`${VIEW}blog/hello`, postEntity())]);
    const locator = { path: '/blog/hello', language: 'en-GB', variant: '' };
    assert.deepEqual(await locateItem(api.client, locator, 'caption', 1), { kind: 'text', urn: 'urn:baack:textitem:caption-1' });
    await assert.rejects(locateItem(api.client, locator, 'missing'), /no item missing:0/);
  });
});

describe('search', () => {
  it('follows a search to its full result', async () => {
    let reads = 0;
    const api = fakeApi([
      post('/n/v1/search/', { urn: 'urn:s', status: 'PENDING', includeScopes: ['ENTITY'] }),
      (url) => {
        if (url.pathname !== '/n/v1/search/urn:s') return undefined;
        reads += 1;
        return reads < 2
          ? { body: { urn: 'urn:s', status: 'PARTIAL_RESULT', includeScopes: ['ENTITY'] } }
          : {
              body: {
                urn: 'urn:s',
                status: 'FULL_RESULT',
                includeScopes: ['ENTITY'],
                items: [
                  { urn: POST_URN, url: 'x', type: 'ENTITY', item: { name: '/acme/content/blog/hello', language: 'en-GB', status: 'PUBLISHED' } },
                ],
                pagination: { isMorePages: false },
              },
            };
      },
    ]);
    const page = await runSearch(api.client, { ownerUrn: 'urn:co', includeScopes: ['ENTITY'], order: 'NAME' }, { pollMs: 1 });
    assert.equal(page.status, 'FULL_RESULT');
    assert.deepEqual(page.items, [
      {
        urn: POST_URN,
        type: 'ENTITY',
        name: '/acme/content/blog/hello',
        kind: 'content',
        path: '/blog/hello',
        language: 'en-GB',
        variant: '',
        status: 'PUBLISHED',
      },
    ]);
    assert.deepEqual(api.requests[0]!.body, { owner: { urn: 'urn:co' }, includeScopes: ['ENTITY'], order: 'NAME' });
  });
});

describe('search pages', () => {
  const result = (n: number) => ({ urn: `urn:e${n}`, url: 'x', type: 'ENTITY', name: `/acme/content/p${n}` });

  it('reads every page, taking an after as a next page whatever isMorePages says', async () => {
    const api = fakeApi([
      (url) => {
        if (url.pathname !== '/n/v1/search/urn:s') return undefined;
        const after = url.searchParams.get('after');
        return after === 'p2'
          ? { body: { urn: 'urn:s', status: 'FULL_RESULT', includeScopes: ['ENTITY'], items: [result(3)] } }
          : {
              body: {
                urn: 'urn:s',
                status: 'FULL_RESULT',
                includeScopes: ['ENTITY'],
                items: [result(1), result(2)],
                pagination: { after: 'p2', isMorePages: false },
              },
            };
      },
    ]);
    const first = await readSearchPage(api.client, 'urn:s');
    assert.equal(first.isMorePages, true);
    const all = await readAllPages(api.client, first);
    assert.deepEqual(all.items.map((i) => i.urn), ['urn:e1', 'urn:e2', 'urn:e3']);
    assert.equal(all.isMorePages, false);
    assert.equal(all.items[2]!.path, '/p3');
  });
});

describe('entity lists', () => {
  it('lists entries in sort order, and hydrates them', async () => {
    const api = fakeApi([
      get('/n/v1/entitylist/urn:l', {
        urn: 'urn:l',
        name: 'Blog posts',
        entities: [
          { urn: 'e2', sortOrder: 2, entity: { urn: 'urn:gone' } },
          { urn: 'e1', sortOrder: 1, entity: { urn: POST_URN } },
        ],
      }),
      get(`${VIEW}${POST_URN}`, postEntity()),
    ]);
    const list = await readEntityList(api.client, 'urn:l', { hydrate: true });
    assert.deepEqual(list.entries.map((e) => e.entityUrn), [POST_URN, 'urn:gone']);
    assert.equal(list.entries[0]!.name, '/acme/content/blog/hello');
    assert.match(list.entries[1]!.error!, /Not found/);
  });
});

describe('errors', () => {
  it('describes API failures without the token', async () => {
    const api = fakeApi([(url) => (url.pathname.startsWith('/n/v1/entitylist/') ? { status: 400, body: { apiCode: 'BAD_REQUEST', detail: 'bad urn' } } : undefined)]);
    const error = await readEntityList(api.client, 'nope').catch((e: unknown) => e);
    const described = describeError(error);
    assert.equal(described.code, 'BAD_REQUEST');
    assert.match(described.message, /400.*invalid request.*bad urn/);
    assert.doesNotMatch(JSON.stringify(described), /secret-token/);
  });
});
