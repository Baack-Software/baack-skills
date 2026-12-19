import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run } from '../src/cli.ts';

const realFetch = globalThis.fetch;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'baack-tools-mock-'));
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Runs a command against the mock, as a separate invocation would: nothing shared but the mock's files. */
async function baack(argv: string[]) {
  let out = '';
  const code = await run([...argv, '--mock'], {
    out: (text) => {
      out += text;
    },
    env: { BAACK_CONFIG_FILE: join(dir, 'env'), BAACK_MOCK_DIR: join(dir, 'mock') },
    terminal: { input: new PassThrough() as unknown as NodeJS.ReadStream, output: new PassThrough() as unknown as NodeJS.WriteStream },
  });
  return { code, json: JSON.parse(out) };
}

const compare = (...more: string[]) => baack(['content', 'compare-environments', '--from', 'staging', '--to', 'production', ...more]);
const sync = (...more: string[]) => baack(['content', 'sync-environments', '--from', 'staging', '--to', 'production', ...more]);

describe('the environments mock', () => {
  it('needs no token, and says each answer is made up', async () => {
    const check = await baack(['setup', '--check', '--profile', 'production']);
    assert.deepEqual(check.json, { mock: true, profile: 'production', token: 'set', tokenFrom: 'mock' });
    const context = await baack(['get-context', '--profile', 'staging']);
    assert.equal(context.json.company.name, 'Example Company staging (mock)');
    const { code, json } = await compare();
    assert.equal(code, 0, JSON.stringify(json));
    assert.equal(json.mock, true);
    assert.match(json.note, /Made-up companies/);
  });

  it('shows every case the comparison reports', async () => {
    const { json } = await compare('--include-same');
    const states = new Set(json.pages.flatMap((p: { items: { state: string }[] }) => p.items.map((i) => i.state)));
    for (const state of ['new', 'changed', 'changed, draft waiting', 'same', 'only in target', 'kind differs']) {
      assert.ok(states.has(state), `the mock shows ${state}`);
    }
    assert.deepEqual(json.summary.pages, { new: 2, changed: 1, same: 0, 'only in target': 1, unchanged: 0, unreadable: 0 });
    const items = json.pages.flatMap((p: { items: { check?: boolean; blocked?: boolean }[] }) => p.items);
    assert.ok(items.some((i: { check?: boolean }) => i.check), 'a value naming staging');
    assert.ok(items.some((i: { blocked?: boolean }) => i.blocked), 'something that cannot be copied as it is');
  });

  it('keeps an apply between commands, refuses the same plan twice, and starts again on reset', async () => {
    const select = ['--select', '/sectors/dentists', '--list', 'sectors'];
    const plan = await sync(...select);
    assert.deepEqual(plan.json.blocked, []);
    const applied = await sync(...select, '--apply', plan.json.planId);
    assert.equal(applied.json.applied, true, JSON.stringify(applied.json));
    assert.ok(existsSync(applied.json.auditLog), 'the mock logs its writes too');

    const after = await compare('--path', '/sectors/dentists');
    assert.deepEqual(after.json.summary.pages, { new: 0, changed: 0, same: 1, 'only in target': 0, unchanged: 0, unreadable: 0 });
    const again = await sync(...select, '--apply', plan.json.planId);
    assert.equal(again.json.error.code, 'PLAN_CHANGED');

    const reset = await baack(['mock', 'reset']);
    assert.deepEqual(reset.json.reset.sort(), ['production', 'staging']);
    const fresh = await compare('--path', '/sectors/dentists');
    assert.equal(fresh.json.summary.pages.new, 1);
  });

  it('has only its own profiles, and reaches no network', async () => {
    let reached = false;
    globalThis.fetch = (async () => {
      reached = true;
      return new Response('{}');
    }) as typeof fetch;
    const { code, json } = await baack(['content', 'compare-environments', '--from', 'staging', '--to', 'live']);
    assert.equal(code, 1);
    assert.equal(json.error.code, 'NO_MOCK_PROFILE');
    await compare();
    assert.equal(reached, false);
  });
});
