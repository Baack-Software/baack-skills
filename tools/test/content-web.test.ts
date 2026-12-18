import { strict as assert } from 'node:assert';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import type { FakeEntity } from '../src/mock-api.ts';
import { setWebCheck, type WebAnswer } from '../src/tools/content/web.ts';
import { FakeBaack } from './fake-baack.ts';
import { realWrites, tool } from './tool-helpers.ts';

const realFetch = globalThis.fetch;
let fake: FakeBaack;
let vets: FakeEntity;
let requested: string[];
let image: string;

const code = (name: string) => (error: any) => error.code === name;

/** A fake web: each address's answer, or a thrown error for an unreachable one. */
function web(answers: Record<string, Partial<WebAnswer> | Error>) {
  requested = [];
  setWebCheck(async (url) => {
    requested.push(url);
    const answer = answers[url];
    if (answer instanceof Error) throw answer;
    return { status: 200, url, redirected: false, contentLength: null, contentType: null, ...answer };
  });
}

/** The real API takes files for a draft version; the fake only for the live one, so tests let it. */
function uploadsToDrafts(fake: FakeBaack) {
  fake.handlers.push((method, url, body, self) => {
    if (method !== 'POST' || url.pathname !== '/n/v1/imageitemfile') return undefined;
    const form = body as FormData;
    const urn = String(form.get('imageItemUrn'));
    const item = self.items.find((i) => i.kind === 'image' && i.versions.some((v) => v.urn === urn));
    if (!item) return undefined;
    const version = item.versions.find((v) => v.urn === urn)!;
    const size = String(form.get('imageItemSize'));
    const file = form.get('src') as File;
    version.fields[size === 'DEFAULT' ? 'src' : size === 'MEDIUM' ? 'mediumSrc' : 'largeSrc'] = `https://static.test/${file.name}`;
    self.uploads.push({ urn, size, bytes: file.size, type: file.type });
    return { imageItemUrn: urn, imageItemSize: size };
  });
}

beforeEach(async () => {
  fake = new FakeBaack();
  vets = fake.addEntity('/sectors/vets', 'en-GB');
  fake.addItem(vets, 'link', 'cta', { href: 'https://example.com/old', text: 'Read more' });
  fake.addItem(vets, 'markdown', 'intro', { value: 'See [prices](/pricing), [us](http://example.org/a) and <https://gone.example/x>. Mail [us](mailto:a@b.c).' });
  fake.addItem(vets, 'image', 'hero', { altText: 'A vet', src: 'https://static.test/hero.png', mediumSrc: 'https://static.test/hero-m.png' });
  const dentists = fake.addEntity('/sectors/dentists', 'en-GB', { published: false });
  fake.addItem(dentists, 'link', 'cta', { href: 'https://example.com/old', text: 'Read more' });
  fake.addEntity('/pricing', 'en-GB');
  const dir = await mkdtemp(join(tmpdir(), 'baack-image-'));
  image = join(dir, 'photo.png');
  await writeFile(image, await sharp({ create: { width: 1200, height: 600, channels: 3, background: '#336699' } }).png().toBuffer());
});

afterEach(() => {
  setWebCheck();
  globalThis.fetch = realFetch;
});

describe('check-links', () => {
  it('checks each distinct address once and sorts them out', async () => {
    web({
      'https://example.com/old': { status: 200, url: 'https://example.com/new', redirected: true },
      'https://gone.example/x': new Error('getaddrinfo ENOTFOUND gone.example'),
      'http://example.org/a': { status: 404 },
    });
    const result = await tool(fake, 'check-links', { path: '/sectors' });
    assert.deepEqual(requested.sort(), ['http://example.org/a', 'https://example.com/old', 'https://gone.example/x']);
    assert.equal(result.redirected[0].finalUrl, 'https://example.com/new');
    assert.equal(result.redirected[0].where.length, 2);
    assert.deepEqual(result.broken.map((b: any) => [b.url, b.status ?? b.error]), [
      ['http://example.org/a', 404],
      ['https://gone.example/x', 'getaddrinfo ENOTFOUND gone.example'],
    ]);
    assert.deepEqual(result.insecure.map((i: any) => i.url), ['http://example.org/a']);
    assert.deepEqual(result.notChecked.map((n: any) => [n.url, n.baackPage]), [['/pricing', 'found']]);
    assert.equal(realWrites(fake).length, 0);
  });

  it('checks relative links against --site', async () => {
    web({});
    await tool(fake, 'check-links', { path: '/sectors/vets', site: 'https://www.example.com' });
    assert.ok(requested.includes('https://www.example.com/pricing'));
    await tool(fake, 'check-links', { path: '/sectors/vets', site: 'https://www.example.com/demo' });
    assert.ok(requested.includes('https://www.example.com/demo/pricing'), 'a root-relative link stays under the site\'s folder');
    await assert.rejects(tool(fake, 'check-links', { site: 'www.example.com' }), /--site/);
  });
});

describe('page-weight', () => {
  it('reports each image\'s files, heaviest first, and which aren\'t WebP', async () => {
    web({
      'https://static.test/hero.png': { contentLength: 900_000, contentType: 'image/png' },
      'https://static.test/hero-m.png': { contentLength: 2_400_000, contentType: 'image/png' },
    });
    const result = await tool(fake, 'page-weight', { path: '/sectors' });
    assert.equal(result.images, 1);
    assert.equal(result.totalBytes, 3_300_000);
    assert.equal(result.heaviest[0].largestBytes, 2_400_000);
    assert.equal(result.heaviest[0].webp, false);
    assert.deepEqual(result.heaviest[0].missing, ['largeSrc']);
    assert.equal(result.notWebp.length, 1);
  });
});

describe('upload-image', () => {
  it('saves a new draft version of an image on a published page, never publishing', async () => {
    uploadsToDrafts(fake);
    const values = { path: '/sectors/vets', language: 'en-GB', name: 'hero', file: image, 'alt-text': 'A vet with a dog' };
    const plan = await tool(fake, 'upload-image', values);
    assert.equal(realWrites(fake).length, 0);
    assert.equal(plan.action, 'new-version');
    assert.deepEqual(plan.sizes.map((s: any) => s.width), [960, 1200, 1200]);
    const applied = await tool(fake, 'upload-image', values, plan.planId);
    assert.equal(applied.draftWaiting, true);
    assert.match(String(applied.src), /photo-default\.webp$/);
    const hero = fake.item(vets.urn, 'image', 'hero')!;
    assert.equal(fake.liveValue(hero)['src'], 'https://static.test/hero.png');
    assert.equal(fake.uploads.length, 3);
    assert.ok(fake.uploads.every((upload) => upload.type === 'image/webp'));
    assert.ok(!fake.writes().some((w) => w.path.startsWith('/n/v1/entity/')), 'nothing published');
  });

  it('refuses a new image on a published page without --allow-live, and warns over a waiting draft', async () => {
    const values = { path: '/sectors/vets', language: 'en-GB', name: 'banner', file: image, 'alt-text': 'Banner' };
    const plan = await tool(fake, 'upload-image', values);
    assert.match(plan.warnings.join(' '), /LIVE AT ONCE/);
    await assert.rejects(tool(fake, 'upload-image', values, plan.planId), code('PLAN_BLOCKED'));
    fake.saveDraft(fake.item(vets.urn, 'image', 'hero')!, { altText: 'Someone else\'s' });
    const drafted = await tool(fake, 'upload-image', { ...values, name: 'hero' });
    assert.deepEqual(drafted.blocked, []);
    assert.match(drafted.warnings.join(' '), /hero:0: a draft is already waiting/);
    const noAlt = await tool(fake, 'upload-image', { ...values, 'alt-text': ' ' });
    assert.match(noAlt.blocked.join(' '), /--alt-text/);
  });
});
