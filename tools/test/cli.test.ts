import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run, type Io } from '../src/cli.ts';
import { ConfigError, loadSettings, writeSettingsFile } from '../src/config.ts';
import { mkdir } from 'node:fs/promises';

const TOKEN = 'tok_TestSecret.123-abc';
const realFetch = globalThis.fetch;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'baack-tools-'));
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Runs the command, returning its exit code and what it printed to stdout and to the terminal. */
async function baack(argv: string[], options: { env?: NodeJS.ProcessEnv; terminal?: Io['terminal'] } = {}) {
  let out = '';
  const terminal = options.terminal ?? notATerminal();
  const code = await run(argv, {
    out: (text) => {
      out += text;
    },
    env: { BAACK_CONFIG_FILE: join(dir, 'env'), ...options.env },
    terminal,
  });
  return { code, out, json: out.trim().startsWith('{') ? JSON.parse(out) : undefined };
}

function notATerminal(): Io['terminal'] {
  return { input: new PassThrough() as unknown as NodeJS.ReadStream, output: new PassThrough() as unknown as NodeJS.WriteStream };
}

/** A fake API answering the client context, recording each request's Authorization header. */
function fakeContextApi(accepts: boolean) {
  const seen: { path: string; auth: string | undefined }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ path: url.pathname, auth: headers['Authorization'] ?? headers['authorization'] });
    return new Response(
      JSON.stringify({
        hasBearer: accepts,
        company: { urn: 'urn:baack:company:test', name: 'Test Company' },
        client: { urn: 'urn:baack:apiclient:test', clientID: 'skills-test' },
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  return seen;
}

describe('get-context', () => {
  it('answers from the mock without reaching any API', async () => {
    let reachedNetwork = false;
    globalThis.fetch = (async () => {
      reachedNetwork = true;
      return new Response('{}');
    }) as typeof fetch;
    const { code, json } = await baack(['get-context', '--mock']);
    assert.equal(code, 0);
    assert.equal(json.mock, true);
    assert.equal(json.company.name, 'Example Company (mock)');
    assert.equal(reachedNetwork, false);
  });

  it('BAACK_MOCK=1 is the same as --mock', async () => {
    const { json } = await baack(['get-context'], { env: { BAACK_MOCK: '1' } });
    assert.equal(json.mock, true);
  });

  it('sends the token to the API and never prints it', async () => {
    const seen = fakeContextApi(true);
    const { code, out, json } = await baack(['get-context'], { env: { BAACK_API_TOKEN: TOKEN } });
    assert.equal(code, 0);
    assert.equal(json.company.name, 'Test Company');
    assert.equal(json.token, 'set (from environment)');
    assert.equal(seen[0]?.auth, `Bearer ${TOKEN}`);
    assert.ok(!out.includes(TOKEN));
  });

  it('says so when the API does not accept the token', async () => {
    fakeContextApi(false);
    const { json } = await baack(['get-context'], { env: { BAACK_API_TOKEN: TOKEN } });
    assert.match(json.note, /didn't accept the token/);
  });

  it('says how to set one up when there is no token', async () => {
    const seen = fakeContextApi(false);
    const { json } = await baack(['get-context']);
    assert.equal(json.token, 'not set');
    assert.match(json.note, /baack setup/);
    assert.equal(seen[0]?.auth, undefined);
  });
});

describe('settings', () => {
  it('without --env takes the environment first, then the settings file', async () => {
    const settingsFile = join(dir, 'env');
    await writeFile(settingsFile, 'BAACK_API_TOKEN=from-settings\nBAACK_API_URL=https://settings.example\n');
    const base = { BAACK_CONFIG_FILE: settingsFile };
    assert.equal(loadSettings({ env: base }).token, 'from-settings');
    assert.equal(loadSettings({ env: base }).apiUrl, 'https://settings.example');
    const fromEnv = loadSettings({ env: { ...base, BAACK_API_TOKEN: 'from-environment' } });
    assert.equal(fromEnv.token, 'from-environment');
    assert.equal(fromEnv.tokenSource, 'environment');
  });

  it('with --env reads that file only: the shell and the settings file never replace the chosen environment', async () => {
    await writeFile(join(dir, 'env'), 'BAACK_API_TOKEN=from-settings\nBAACK_API_URL=https://settings.example\n');
    const envFile = join(dir, '.env.staging');
    await writeFile(envFile, 'BAACK_API_TOKEN=from-env-file\nOTHER_SECRET=ignored\n');
    const shell = { BAACK_CONFIG_FILE: join(dir, 'env'), BAACK_API_TOKEN: 'from-environment', BAACK_API_URL: 'https://shell.example' };
    const settings = loadSettings({ env: shell, envFile });
    assert.equal(settings.token, 'from-env-file');
    assert.equal(settings.tokenSource, 'env file');
    assert.equal(settings.apiUrl, 'https://api.baack.co', 'the default API, not the shell\'s');
    const empty = join(dir, '.env.empty');
    await writeFile(empty, 'OTHER=1\n');
    assert.equal(loadSettings({ env: shell, envFile: empty }).token, undefined);
  });

  it('reads only the two Baack settings from a file', async () => {
    const envFile = join(dir, 'site.env');
    await writeFile(envFile, 'BAACK_API_TOKEN=t\nDATABASE_URL=postgres://secret\n');
    const settings = loadSettings({ env: { BAACK_CONFIG_FILE: join(dir, 'env') }, envFile });
    assert.ok(!JSON.stringify(settings).includes('postgres'));
  });

  it('refuses http for anything but localhost', () => {
    assert.throws(() => loadSettings({ env: { BAACK_API_URL: 'http://api.baack.co', BAACK_CONFIG_FILE: join(dir, 'env') } }), ConfigError);
    assert.equal(
      loadSettings({ env: { BAACK_API_URL: 'http://localhost:8080/', BAACK_CONFIG_FILE: join(dir, 'env') } }).apiUrl,
      'http://localhost:8080',
    );
  });

  it('a missing --env file is an error naming the file, not a value', async () => {
    const { code, json } = await baack(['get-context', '--env', join(dir, 'nope.env')]);
    assert.equal(code, 1);
    assert.equal(json.error.code, 'ENV_FILE_MISSING');
  });

  it('writes the settings file readable only by its owner, keeping other lines', async () => {
    const file = join(dir, 'nested', 'env');
    await writeSettingsFile(file, { apiUrl: 'https://api.baack.co', token: 'first' });
    await writeFile(file, (await readFile(file, 'utf8')) + 'EXTRA=kept\n');
    await writeSettingsFile(file, { apiUrl: 'https://api.baack.co', token: 'second' });
    const text = await readFile(file, 'utf8');
    assert.match(text, /EXTRA=kept/);
    assert.match(text, /BAACK_API_TOKEN=second/);
    assert.doesNotMatch(text, /first/);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  });
});

describe('setup', () => {
  it('--check says what is set and where from, never the token', async () => {
    const { code, out, json } = await baack(['setup', '--check'], { env: { BAACK_API_TOKEN: TOKEN } });
    assert.equal(code, 0);
    assert.equal(json.token, 'set');
    assert.equal(json.tokenFrom, 'environment');
    assert.ok(!out.includes(TOKEN));
  });

  it('refuses to run outside a terminal, so an agent or a pipe cannot hand it a token', async () => {
    const { code, json } = await baack(['setup']);
    assert.equal(code, 1);
    assert.equal(json.error.code, 'NOT_A_TERMINAL');
  });

  it('asks in the terminal, saves the token privately, and checks it, echoing nothing', async () => {
    const seen = fakeContextApi(true);
    const { terminal, shown } = fakeTerminal([
      { after: 'Baack API URL', type: '\r' },
      { after: 'token', type: `${TOKEN}\r` },
    ]);
    const { code, out } = await baack(['setup'], { terminal });

    assert.equal(code, 0, shown());
    const file = join(dir, 'env');
    assert.match(await readFile(file, 'utf8'), new RegExp(`BAACK_API_TOKEN=${TOKEN.replace(/\./g, '\\.')}`));
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.match(shown(), /Signed in to Test Company/);
    assert.ok(!shown().includes(TOKEN), 'the terminal never shows the token');
    assert.ok(!out.includes(TOKEN));
    assert.equal(seen[0]?.auth, `Bearer ${TOKEN}`);
  });

  it('saves nothing when no token is entered', async () => {
    const { terminal } = fakeTerminal([
      { after: 'Baack API URL', type: '\r' },
      { after: 'token', type: '\r' },
    ]);
    const { code, json } = await baack(['setup'], { terminal });
    assert.equal(code, 1);
    assert.equal(json.error.code, 'NO_TOKEN');
    await assert.rejects(stat(join(dir, 'env')));
  });
});

/** A terminal that types each answer once its prompt has been shown. */
function fakeTerminal(script: { after: string; type: string }[]) {
  const input = new PassThrough() as unknown as NodeJS.ReadStream & PassThrough;
  Object.assign(input, { isTTY: true, isRaw: false, setRawMode(mode: boolean) { (input as { isRaw: boolean }).isRaw = mode; return input; } });
  let text = '';
  const steps = [...script];
  const output = new Writable({
    write(chunk, _encoding, done) {
      text += String(chunk);
      const next = steps[0];
      if (next && text.includes(next.after)) {
        steps.shift();
        setImmediate(() => input.write(next.type));
      }
      done();
    },
  }) as unknown as NodeJS.WriteStream;
  Object.assign(output, { isTTY: true, columns: 80 });
  return { terminal: { input, output }, shown: () => text };
}

describe('profiles', () => {
  it('reads a profile from its own file only, never the environment or --env', async () => {
    await writeFile(join(dir, 'staging.env'), 'BAACK_API_TOKEN=staging-token\nBAACK_API_URL=https://staging.example\n');
    const env = { BAACK_CONFIG_FILE: join(dir, 'env'), BAACK_API_TOKEN: 'shell-token', BAACK_API_URL: 'https://shell.example' };
    const staging = loadSettings({ env, profile: 'staging' });
    assert.equal(staging.token, 'staging-token');
    assert.equal(staging.apiUrl, 'https://staging.example');
    assert.equal(staging.tokenSource, 'profile file');
    const production = loadSettings({ env, profile: 'production' });
    assert.equal(production.token, undefined, 'a profile with no file has no token, even with one in the shell');
    assert.throws(() => loadSettings({ env, profile: 'staging', envFile: join(dir, 'x.env') }), /not both/);
  });

  it('refuses profile names that could reach outside the settings directory', () => {
    for (const name of ['../x', 'Staging', 'a/b', '']) {
      assert.throws(() => loadSettings({ env: { BAACK_CONFIG_FILE: join(dir, 'env') }, profile: name }), ConfigError);
    }
  });

  it('setup --profile saves to the profile file, and --check reports it', async () => {
    fakeContextApi(true);
    const { terminal } = fakeTerminal([
      { after: 'Baack API URL', type: '\r' },
      { after: 'token', type: `${TOKEN}\r` },
    ]);
    const saved = await baack(['setup', '--profile', 'staging'], { terminal });
    assert.equal(saved.code, 0);
    assert.match(await readFile(join(dir, 'staging.env'), 'utf8'), /BAACK_API_TOKEN=/);
    await assert.rejects(stat(join(dir, 'env')), 'the default settings file is untouched');

    const { json, out } = await baack(['setup', '--check', '--profile', 'staging'], { env: { BAACK_API_TOKEN: 'shell-token' } });
    assert.equal(json.profile, 'staging');
    assert.equal(json.tokenFrom, 'profile file');
    assert.ok(!out.includes(TOKEN));
  });
});

describe('env list', () => {
  it('lists profiles, the default settings and local env files holding a Baack setting, never a value', async () => {
    await writeFile(join(dir, 'env'), `BAACK_API_TOKEN=${TOKEN}\n`);
    await writeFile(join(dir, 'staging.env'), `BAACK_API_URL=https://staging.example\nBAACK_API_TOKEN=${TOKEN}\n`);
    await writeFile(join(dir, 'production.env'), 'BAACK_API_URL=https://api.baack.co\n');
    await writeFile(join(dir, 'Not A Profile.env'), `BAACK_API_TOKEN=${TOKEN}\n`);
    const site = join(dir, 'site');
    await mkdir(site);
    await writeFile(join(site, '.env.preview'), `BAACK_API_TOKEN=${TOKEN}\n`);
    await writeFile(join(site, '.env'), 'DATABASE_URL=postgres://secret\n');
    const { code, out, json } = await baack(['env', 'list', '--dir', site]);
    assert.equal(code, 0);
    assert.ok(!out.includes(TOKEN) && !out.includes('postgres'));
    const byName = Object.fromEntries(json.environments.map((e: { name: string }) => [e.name, e]));
    assert.deepEqual(Object.keys(byName).sort(), ['.env.preview', 'default', 'production', 'staging']);
    assert.deepEqual(byName.staging.use, ['--profile', 'staging']);
    assert.equal(byName.staging.apiUrl, 'https://staging.example');
    assert.equal(byName.production.token, 'not set');
    assert.deepEqual(byName['.env.preview'].use, ['--env', join(site, '.env.preview')]);
    assert.equal(byName['.env.preview'].ref, join(site, '.env.preview'));
  });

  it('with --check names each token\'s company, sending each token only to its own API', async () => {
    await writeFile(join(dir, 'staging.env'), `BAACK_API_URL=https://staging.example\nBAACK_API_TOKEN=${TOKEN}\n`);
    const seen = fakeContextApi(true);
    const { json } = await baack(['env', 'list', '--check', '--dir', join(dir, 'none')]);
    const staging = json.environments.find((e: { name: string }) => e.name === 'staging');
    assert.equal(staging.company.name, 'Test Company');
    assert.equal(staging.signedIn, true);
    assert.equal(seen.length, 1);
  });

  it('with --env or --profile, lists and checks only that one', async () => {
    await writeFile(join(dir, 'staging.env'), `BAACK_API_URL=https://staging.example\nBAACK_API_TOKEN=${TOKEN}\n`);
    const site = join(dir, 'site');
    await mkdir(site, { recursive: true });
    await writeFile(join(site, '.env.production'), `BAACK_API_URL=https://api.example\nBAACK_API_TOKEN=${TOKEN}\n`);
    const seen = fakeContextApi(true);
    const { json } = await baack(['env', 'list', '--check', '--profile', 'staging', '--dir', site]);
    assert.deepEqual(json.environments.map((e: { name: string }) => e.name), ['staging']);
    assert.equal(seen.length, 1, 'the production file in the folder is not signed in with');
    const byFile = await baack(['env', 'list', '--check', '--env', '.env.production', '--dir', site]);
    assert.deepEqual(byFile.json.environments.map((e: { name: string }) => e.name), ['.env.production']);
    const none = await baack(['env', 'list', '--check', '--profile', 'nope', '--dir', site]);
    assert.equal(none.code, 1);
  });

  it('says how to start when there are none', async () => {
    const { json } = await baack(['env', 'list', '--dir', join(dir, 'none')]);
    assert.deepEqual(json.environments, []);
    assert.match(json.next, /baack setup --profile/);
  });
});
