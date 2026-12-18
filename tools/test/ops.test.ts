import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BaackMcpError } from '../src/core/errors.ts';
import { Endpoint } from '../src/tools/support.ts';
import { FakeBaack } from './fake-baack.ts';
import { realWrites, tool } from './tool-helpers.ts';

const refusal = (code: string) => (error: unknown) => error instanceof BaackMcpError && error.code === code;

/** The stat endpoints, which the fake doesn't keep: storage and CDN answer chart data, API usage 404s, seats has no dates. */
function setUp() {
  const fake = new FakeBaack();
  const answers: Record<string, unknown> = {
    [Endpoint.STAT_SIZE as string]: {
      chartConfig: [{ dataKey: 'bytes', label: 'Storage (bytes)' }],
      data: [
        { date: '2026-10-01', bytes: 1 },
        { date: '2026-11-10', bytes: 1000 },
        { date: '2026-12-01', bytes: 1500 },
      ],
    },
    [Endpoint.STAT_CDN_USAGE as string]: {
      data: [
        { name: '2026-11-20', egress: '200', storage: 50 },
        { name: '2026-12-05', egress: 100, storage: 50 },
      ],
    },
    [Endpoint.STAT_SEATS as string]: { data: [{ seats: 5 }] },
  };
  fake.handlers.push((method, url, _body, f) => {
    if (method !== 'GET') return undefined;
    const path = decodeURIComponent(url.pathname);
    for (const [endpoint, answer] of Object.entries(answers)) {
      if (path === `${endpoint}${f.company}`) return answer;
    }
    return undefined;
  });
  return fake;
}

describe('ops get-usage', () => {
  it('summarises each stat over the last 30 days, and says which could not be read', async () => {
    const fake = setUp();
    const got = await tool(fake, 'get-usage');
    assert.equal(got.days, 30);
    assert.equal(got.from, '2026-11-09');
    const storage = got.usage.storage.series[0];
    assert.equal(storage.label, 'Storage (bytes)');
    assert.deepEqual([storage.points, storage.first, storage.latest, storage.change, storage.changePercent, storage.trend], [2, 1000, 1500, 500, 50, 'up']);
    const cdn = Object.fromEntries(got.usage.cdn.series.map((s: any) => [s.series, s]));
    assert.equal(cdn.egress.total, 300, 'numbers given as strings count');
    assert.equal(cdn.egress.trend, 'down');
    assert.equal(cdn.storage.trend, 'flat');
    assert.match(got.usage.api.error, /Not available/);
    assert.equal(got.usage.seats.undated, 1);
    assert.deepEqual(got.usage.seats.series, []);
    assert.deepEqual(got.notes, ["api: couldn't be read.", 'seats: no data in the last 30 days.']);
    assert.equal(realWrites(fake).length, 0);
  });

  it('takes --days, and refuses a bad one', async () => {
    const fake = setUp();
    const week = await tool(fake, 'get-usage', { days: '7' });
    assert.deepEqual(week.usage.storage.series, []);
    assert.equal(week.usage.cdn.series.find((s: any) => s.series === 'egress').total, 100);
    await assert.rejects(tool(fake, 'get-usage', { days: '0' }), refusal('BAD_ARGUMENT'));
    await assert.rejects(tool(fake, 'get-usage', { days: 'week' }), refusal('BAD_ARGUMENT'));
  });
});
