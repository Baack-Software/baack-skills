#!/usr/bin/env node
/**
 * The `baack` command: the tools the baack plugin's skills run. Results are JSON on stdout; a failure is JSON too,
 * with an `error`, and exit code 1. The token is never printed.
 *
 *   baack setup                 ask for the API's URL and a token, in your own terminal, and save them
 *   baack setup --check         say whether a token is set and where from (never the token)
 *   baack get-context           which API, company and API client the token is for
 *
 *   baack env list [--check]    the environments (env files) to choose from, and with --check their companies
 *
 * Options: --env <file> or --profile <name> picks an environment: BAACK_API_URL and BAACK_API_TOKEN come from that
 * file only. --mock (or BAACK_MOCK=1) answers from made-up companies, for developing and testing the command.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isBaackApiError } from '@baack-software/baack-ts-client';
import { BaackApi } from './core/api.ts';
import { readClientContext, type ClientContextSummary } from './core/context.ts';
import { ConfigError, checkApiUrl, loadSettings, profileFilePath, settingsFilePath, writeSettingsFile, DEFAULT_API_URL } from './config.ts';
import { compareEnvironments, isSameEnvironment, type Environment, type SourceValues } from './compare.ts';
import { checkEnvironmentChoices, isEnvFileRef, listEnvironmentChoices, pickEnvironmentChoices } from './environments.ts';
import { FileAudit } from './core/audit.ts';
import { BaackMcpError, describeError } from './core/errors.ts';
import { applySyncEnvironments, planSyncEnvironments, type SyncEnvironmentsArgs } from './sync-environments.ts';
import { installMock, MOCK_API_URL } from './mock.ts';
import { MockEnvironments } from './mock-environments.ts';
import { ask, askHidden, type Terminal } from './prompt.ts';
import { allTools, findTool, toolHelp, toolsHelp } from './tools/registry.ts';
import type { Tool, ToolContext, Values } from './tools/types.ts';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface Io {
  out: (text: string) => void;
  env: NodeJS.ProcessEnv;
  terminal: Terminal;
  /** For tests: the fixture the mock serves. */
  mockFixture?: string;
  /** For tests: the environments the mock serves. */
  mockEnvironments?: string;
}

class CliError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const HELP = `baack: the tools the baack plugin's skills run against Baack.

Usage:
  baack setup [--profile <name>]  Save the API's URL and an API client's token. Run it in your own
                                  terminal: it asks for the token and shows nothing as you type.
  baack setup --check             Whether a token is set, and where from. Never shows the token.
  baack env list [--check] [--env <file> | --profile <name>] [--dir <dir>]
                                  The environments to choose from: profiles, the default settings, and env
                                  files in the current directory (or --dir) that hold a Baack setting. Each
                                  with its API, whether it has a token, and the options that pick it. With
                                  --check, the company each token is for: it signs in with every token
                                  listed, so give --env or --profile to check only the one chosen. Never
                                  shows a token.
  baack content compare-environments --from <env> --to <env>
                                  What differs between two environments' content, matched by page path,
                                  language and variant, and item kind, name and sortOrder. Read only.
                                  First lists both environments' pages and reads items and histories only
                                  for pages published later in the source, only in the source, or with
                                  drafts waiting there; the rest count as unchanged. --full reads every page.
                                  Filters: --path, --language, --variant, --item (repeatable);
                                  --source-version match|live|latest; --include-same.
  baack content sync-environments --from <env> --to <env> --select <path>[#<item>] ...
                                  Plan copying the selection into the target as drafts, in order: the
                                  source's published value, then its newer draft on top. New pages are
                                  unpublished. --publish, once a publisher agrees, also publishes pages
                                  that are published in the source. Apply with --apply <planId>. Never
                                  unpublishes or deletes. Also --confirm <path#item>, --allow-live,
                                  --published-dates, --add-to-lists (or --list <name>, repeatable)
                                  with --list-position top|bottom, and the filters above. Writes are logged in
                                  ~/.config/baack/log (or BAACK_LOG_DIR).
  baack get-context               Which API, company and API client the token is for.
  baack <area> <tool> [options]   One of the tools below. baack <area> <tool> --help for its options.
                                  Write tools plan by default and write with --apply <planId>.

Tools:
%TOOLS%

Options:
  --env <file>   Use the environment in this env file, such as .env.staging: BAACK_API_URL and
                 BAACK_API_TOKEN come from it only, never the shell. Nothing else in it is read.
  --profile <n>  The same for a named environment saved by baack setup --profile <n>
                 (~/.config/baack/<n>.env).
  <env>          For --from and --to: a profile's name, or an env file's path (./.env.staging).
  --mock         For developing and testing the command: made-up companies (also BAACK_MOCK=1).
  --help, --version

With neither --env nor --profile, settings come from the shell's environment, then the file
setup writes (~/.config/baack/env, or BAACK_CONFIG_FILE). Output is JSON.`;

/** The options the built-in commands take. A tool may share one only with the same type. */
const STATIC_OPTIONS = {
  input: { type: 'string' },
  env: { type: 'string' },
  profile: { type: 'string' },
  mock: { type: 'boolean' },
  check: { type: 'boolean' },
  file: { type: 'string' },
  dir: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  path: { type: 'string' },
  language: { type: 'string' },
  variant: { type: 'string' },
  item: { type: 'string', multiple: true },
  'source-version': { type: 'string' },
  'include-same': { type: 'boolean' },
  full: { type: 'boolean' },
  select: { type: 'string', multiple: true },
  confirm: { type: 'string', multiple: true },
  'allow-live': { type: 'boolean' },
  'published-dates': { type: 'boolean' },
  publish: { type: 'boolean' },
  'add-to-lists': { type: 'boolean' },
  list: { type: 'string', multiple: true },
  'list-position': { type: 'string' },
  apply: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
} as const;

export async function run(argv: string[], io: Io): Promise<number> {
  const print = (value: unknown) => io.out(JSON.stringify(value, null, 2) + '\n');
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: { ...toolOptions(), ...STATIC_OPTIONS },
    });
    const [first, ...remaining] = positionals;
    // `baack content compare-environments` and `baack compare-environments` are the same tool.
    const areaWords = new Set(['content', 'work', 'crm', 'community', 'billing', 'ops']);
    const [command, ...rest] = first && areaWords.has(first) && remaining.length ? remaining : [first, ...remaining];
    if (values.version) {
      print({ version: version() });
      return 0;
    }
    const tool = command ? findTool(command) : undefined;
    if (values.help && tool) {
      io.out(toolHelp(tool) + '\n');
      return 0;
    }
    if (values.help || !command || command === 'help') {
      io.out(HELP.replace('%TOOLS%', toolsHelp() || '  (none yet)') + '\n');
      return 0;
    }
    if (tool) {
      if (rest.length) throw new CliError('UNEXPECTED_ARGUMENT', `Unexpected argument: ${rest[0]}`);
      if (first !== 'content' && remaining.length && first !== tool.area && first !== tool.name) {
        throw new CliError('UNKNOWN_COMMAND', `${tool.name} is a ${tool.area} tool: baack ${tool.area} ${tool.name}.`);
      }
      print(await runTool(io, tool, values as Values));
      return 0;
    }
    if (command === 'mock' && rest.length === 1 && rest[0] === 'reset') {
      const reset = new MockEnvironments(io.env, io.mockEnvironments).reset();
      print({ mock: true, reset, note: 'The mock environments start again from their fixture.' });
      return 0;
    }
    if (command === 'env' && rest.length === 1 && rest[0] === 'list') {
      const directory = values.dir ?? process.cwd();
      // --env or --profile limit the list, and so which tokens --check sends: never every file in the folder.
      const choices = pickEnvironmentChoices(listEnvironmentChoices(io.env, directory), { envFile: values.env, profile: values.profile }, directory);
      if (!choices.length && (values.env !== undefined || values.profile !== undefined)) {
        throw new CliError('UNKNOWN_ENVIRONMENT', `No environment ${values.env ?? values.profile} here: run baack env list to see them.`);
      }
      const listed = values.check ? await checkEnvironmentChoices(choices, io.env) : choices;
      print({
        environments: listed,
        next: listed.length
          ? 'Ask the person which environment to use, then pass its `use` options on every command (its `ref` for --from and --to).'
          : 'No environments yet. Ask the person to run `baack setup --profile <name>` in their own terminal for each one, such as staging and production.',
      });
      return 0;
    }
    if (rest.length) throw new CliError('UNEXPECTED_ARGUMENT', `Unexpected argument: ${rest[0]}`);
    const mock = values.mock === true || ['1', 'true'].includes(io.env['BAACK_MOCK']?.trim().toLowerCase() ?? '');
    const mocks = mock ? new MockEnvironments(io.env, io.mockEnvironments) : undefined;

    switch (command) {
      case 'setup':
        if (values.check) {
          print(mocks && values.profile !== undefined ? mockCheck(mocks, values.profile) : check(io, values.env, values.profile));
          return 0;
        }
        return await setup(io, values.file, values.profile);
      case 'get-context':
        print(
          mocks && values.profile !== undefined
            ? await mockContext(mocks, values.profile)
            : await getContext(io, { envFile: values.env, profile: values.profile, mock }),
        );
        return 0;
      case 'compare-environments':
        try {
          print(withMock(mocks, await compare(io, values, mocks)));
        } finally {
          mocks?.save();
        }
        return 0;
      case 'sync-environments':
        try {
          print(withMock(mocks, await sync(io, values, mocks)));
        } finally {
          mocks?.save();
        }
        return 0;
      default:
        throw new CliError('UNKNOWN_COMMAND', `Unknown command: ${command}. Run baack --help.`);
    }
  } catch (error) {
    print({ error: describe(error) });
    return 1;
  }
}

/** The options every registry tool may take, besides its own. */
const COMMON = new Set(['env', 'profile', 'input', 'apply', 'help', 'version']);

/** Every registry tool's options, for parsing; one name has one type across tools. */
function toolOptions(): Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> {
  const options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> = { ...STATIC_OPTIONS };
  for (const tool of allTools()) {
    for (const [name, option] of Object.entries(tool.options)) {
      const known = options[name];
      if (known && (known.type !== option.type || Boolean(known.multiple) !== Boolean(option.multiple))) {
        throw new Error(`The option --${name} has two types: ${tool.name} declares it differently.`);
      }
      options[name] = { type: option.type, ...(option.multiple ? { multiple: true } : {}) };
    }
  }
  return options;
}

/** Runs a registry tool in the chosen environment. */
async function runTool(io: Io, tool: Tool, values: Values): Promise<unknown> {
  for (const name of Object.keys(values)) {
    if (values[name] !== undefined && !COMMON.has(name) && !(name in tool.options)) {
      throw new CliError('UNKNOWN_OPTION', `${tool.name} doesn't take --${name}. Run baack ${tool.area} ${tool.name} --help.`);
    }
  }
  if (values['apply'] !== undefined && !tool.write) throw new CliError('UNKNOWN_OPTION', `${tool.name} only reads: it has no --apply.`);
  const settings = loadSettings(settingsOptions(io, values['env'] as string | undefined, values['profile'] as string | undefined));
  const client = new BaackApi({ baseUrl: settings.apiUrl, token: settings.token });
  const logDir = io.env['BAACK_LOG_DIR']?.trim() || resolve(dirname(settingsFilePath(io.env)), 'log');
  const ctx = toolContext(client, settings.apiUrl, new FileAudit(logDir, settings.apiUrl), readInput(values['input'] as string | undefined));
  if (!settings.token) {
    throw new CliError('NO_TOKEN', 'No token for this environment. Run baack env list, and ask the person to set one up (baack setup --profile <name>, in their own terminal).');
  }
  const result = await tool.run(ctx, values, values['apply'] as string | undefined);
  return { environment: settings.profile ?? (settings.envFile ? basename(settings.envFile) : 'default'), ...(result as object) };
}

/** A ToolContext over a client: tests build one over a fake. */
export function toolContext(client: BaackApi, apiUrl: string, audit: ToolContext['audit'], input: Record<string, unknown> = {}, now = () => new Date()): ToolContext {
  let context: Promise<ClientContextSummary> | undefined;
  const read = () => (context ??= readClientContext(client, apiUrl));
  return {
    client,
    apiUrl,
    audit,
    input,
    now,
    company: async () => {
      const urn = (await read()).company?.urn;
      if (!urn) throw new CliError('NO_COMPANY', "The API didn't name the token's company: check the token with baack get-context.");
      return urn;
    },
    identity: async () => (await read()).identity?.urn,
  };
}

function readInput(path: string | undefined): Record<string, unknown> {
  if (!path) return {};
  let text: string;
  try {
    text = readFileSync(path === '-' ? 0 : path, 'utf8');
  } catch {
    throw new CliError('INPUT_UNREADABLE', `Couldn't read --input ${path}.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliError('INPUT_NOT_JSON', `--input ${path} isn't JSON.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CliError('INPUT_NOT_JSON', `--input ${path} is a JSON object of arguments.`);
  return parsed as Record<string, unknown>;
}

/** `baack setup --check`: what's set and where from, never the token itself. */
function check(io: Io, envFile: string | undefined, profile: string | undefined) {
  const settings = loadSettings(settingsOptions(io, envFile, profile));
  return {
    command: 'baack',
    version: version(),
    profile: settings.profile ?? null,
    apiUrl: settings.apiUrl,
    apiUrlFrom: settings.apiUrlSource,
    token: settings.token ? 'set' : 'not set',
    tokenFrom: settings.tokenSource,
    settingsFile: settings.settingsFile,
    settingsFileExists: settings.settingsFileExists,
    next: settings.token
      ? 'Run baack get-context to check which company the token is for.'
      : `Ask the person to run \`baack setup${settings.profile ? ` --profile ${settings.profile}` : ''}\` in their own terminal, with a token for an API client made for this work.`,
  };
}

function settingsOptions(io: Io, envFile: string | undefined, profile: string | undefined) {
  const options: { env: NodeJS.ProcessEnv; envFile?: string; profile?: string } = { env: io.env };
  if (envFile) options.envFile = envFile;
  if (profile !== undefined) options.profile = profile;
  return options;
}

/** `baack get-context`: who the token is, on which API. */
async function getContext(io: Io, options: { envFile: string | undefined; profile: string | undefined; mock: boolean }) {
  if (options.mock) {
    installMock(io.mockFixture);
    const context = await readClientContext(new BaackApi({ baseUrl: MOCK_API_URL, token: 'mock' }), MOCK_API_URL);
    return {
      mock: true,
      profile: options.profile ?? null,
      ...summarise(context, 'set (mock)'),
      note: 'A made-up company. Nothing is read from or written to Baack.',
    };
  }
  const settings = loadSettings(settingsOptions(io, options.envFile, options.profile));
  const client = new BaackApi({ baseUrl: settings.apiUrl, token: settings.token });
  const context = await readClientContext(client, settings.apiUrl);
  const result: Record<string, unknown> = {
    mock: false,
    profile: settings.profile ?? null,
    ...summarise(context, settings.token ? `set (from ${settings.tokenSource})` : 'not set'),
  };
  if (!settings.token) {
    result['note'] =
      'No token: Baack sees an anonymous caller, which can read published content only. Ask the person to run ' +
      '`baack setup` in their own terminal.';
  } else if (!context.hasBearer) {
    result['note'] = "The API didn't accept the token. It may be revoked, mistyped or for another API: run `baack setup` again.";
  }
  return result;
}

/** `baack content compare-environments`: what differs between two profiles' companies. Read only. */
async function compare(
  io: Io,
  values: {
    from?: string; to?: string; env?: string; path?: string; language?: string; variant?: string; item?: string[];
    'source-version'?: string; 'include-same'?: boolean; full?: boolean;
  },
  mocks: MockEnvironments | undefined,
) {
  const { source, target, sourceVersion } = await environments(io, values, mocks);
  return compareEnvironments(source, target, {
    ...(values.path ? { path: values.path } : {}),
    ...(values.language ? { language: values.language } : {}),
    ...(values.variant !== undefined ? { variant: values.variant } : {}),
    ...(values.item?.length ? { items: values.item } : {}),
    sourceVersion,
    includeSame: values['include-same'] === true,
    selection: values.full ? 'full' : 'publish time',
  });
}

/** Both profiles, checked: two different profiles, each with an accepted token, for two companies or two APIs. */
async function environments(io: Io, values: { from?: string; to?: string; env?: string; 'source-version'?: string }, mocks: MockEnvironments | undefined) {
  if (!values.from || !values.to) throw new CliError('PROFILES_NEEDED', 'Name both environments: --from <env> --to <env>, each a profile or an env file.');
  if (values.env) throw new CliError('PROFILE_AND_ENV', 'Name both environments with --from and --to, not --env.');
  if (values.from === values.to || (!mocks && settingsFileOf(io, values.from) === settingsFileOf(io, values.to))) {
    throw new CliError('SAME_PROFILE', 'The source and the target are the same environment.');
  }
  const sourceVersion = values['source-version'] ?? 'match';
  if (sourceVersion !== 'match' && sourceVersion !== 'live' && sourceVersion !== 'latest') {
    throw new CliError('BAD_ARGUMENT', "--source-version is match (the default: each page's own state), live or latest.");
  }
  const [source, target] = mocks
    ? [mocks.environment(values.from), mocks.environment(values.to)]
    : await Promise.all([environment(io, values.from), environment(io, values.to)]);
  if (isSameEnvironment(source, target)) {
    throw new CliError(
      'SAME_COMPANY',
      `Both profiles are for the same company (${source.companyUrn}) on the same API: there's nothing to compare, and syncing would write to the source.`,
    );
  }
  return { source, target, sourceVersion: sourceVersion as SourceValues };
}

/** `baack content sync-environments`: plan, or with --apply <planId>, copy the selection into the target. */
async function sync(
  io: Io,
  values: {
    from?: string; to?: string; env?: string; language?: string; variant?: string; 'source-version'?: string;
    select?: string[]; confirm?: string[]; 'allow-live'?: boolean; 'published-dates'?: boolean; publish?: boolean; apply?: string;
    'add-to-lists'?: boolean; list?: string[]; 'list-position'?: string;
  },
  mocks: MockEnvironments | undefined,
) {
  if (!values.select?.length) throw new CliError('NOTHING_SELECTED', 'Pick what to copy: --select <path>[#<item>], repeatable.');
  const { source, target, sourceVersion } = await environments(io, values, mocks);
  const args: SyncEnvironmentsArgs = {
    select: values.select,
    ...(values.publish ? { publish: true } : {}),
    ...(sourceVersion === 'match' ? {} : { sourceVersion }),
    ...(values.language ? { language: values.language } : {}),
    ...(values.variant !== undefined ? { variant: values.variant } : {}),
    ...(values.confirm?.length ? { confirm: values.confirm } : {}),
    ...(values['allow-live'] ? { allowLive: true } : {}),
    ...(values['published-dates'] ? { publishedDates: true } : {}),
    ...(values.list?.length ? { addToLists: values.list } : values['add-to-lists'] ? { addToLists: true as const } : {}),
  };
  const position = values['list-position'];
  if (position !== undefined) {
    if (position !== 'top' && position !== 'bottom') throw new CliError('BAD_ARGUMENT', '--list-position is top (the default) or bottom.');
    args.listPosition = position;
  }
  if (values.apply === undefined) return planSyncEnvironments(source, target, args);
  const logDir = mocks ? join(mocks.dir, 'log') : io.env['BAACK_LOG_DIR']?.trim() || resolve(dirname(settingsFilePath(io.env)), 'log');
  const ctx = { client: target.client, apiUrl: target.apiUrl, audit: new FileAudit(logDir, target.apiUrl) };
  return applySyncEnvironments(source, target, ctx, args, values.apply);
}

/** The settings for --from or --to: a profile's name, or an env file's path. */
function settingsFor(io: Io, ref: string) {
  return isEnvFileRef(ref) ? loadSettings({ env: io.env, envFile: ref }) : loadSettings({ env: io.env, profile: ref });
}

function settingsFileOf(io: Io, ref: string): string {
  return isEnvFileRef(ref) ? resolve(ref) : profileFilePath(ref, io.env);
}

/** An environment's client and company, refusing one with no token or one the API didn't accept. */
async function environment(io: Io, ref: string): Promise<Environment> {
  const settings = settingsFor(io, ref);
  const named = isEnvFileRef(ref) ? `env file ${ref}` : `${ref} profile`;
  const fix = isEnvFileRef(ref)
    ? `Ask the person to put a token for an API client made for this work in ${ref} themselves, or to use a profile.`
    : `Ask the person to run \`baack setup --profile ${ref}\` in their own terminal.`;
  if (!settings.token) throw new CliError('NO_TOKEN', `The ${named} has no token. ${fix}`);
  const client = new BaackApi({ baseUrl: settings.apiUrl, token: settings.token });
  const context = await readClientContext(client, settings.apiUrl);
  if (!context.hasBearer || !context.company?.urn) {
    throw new CliError('TOKEN_NOT_ACCEPTED', `The API didn't accept the ${named}'s token. ${fix}`);
  }
  return { label: isEnvFileRef(ref) ? basename(ref) : ref, client, companyUrn: context.company.urn, apiUrl: settings.apiUrl };
}

/** Marks a result from the mock, so it's never mistaken for Baack's. */
function withMock(mocks: MockEnvironments | undefined, result: object) {
  return mocks ? { mock: true, ...result, note: 'Made-up companies. Nothing is read from or written to Baack.' } : result;
}

/** `setup --check --mock --profile <name>`: a mock profile always has its made-up token. */
function mockCheck(mocks: MockEnvironments, profile: string) {
  return mocks.has(profile)
    ? { mock: true, profile, token: 'set', tokenFrom: 'mock' }
    : { mock: true, profile, token: 'not set', next: `The mock has the profiles ${mocks.profiles().join(' and ')}.` };
}

async function mockContext(mocks: MockEnvironments, profile: string) {
  const environment = mocks.environment(profile);
  const context = await readClientContext(environment.client, environment.apiUrl);
  return { mock: true, profile, ...summarise(context, 'set (mock)'), note: 'A made-up company. Nothing is read from or written to Baack.' };
}

function summarise(context: ClientContextSummary, token: string) {
  return {
    api: context.apiUrl,
    token,
    signedIn: context.hasBearer,
    company: context.company ?? null,
    client: context.client ?? null,
    identity: context.identity ?? null,
  };
}

/** `baack setup`: asks in the person's own terminal, saves, then checks the token works. */
async function setup(io: Io, file: string | undefined, profile: string | undefined): Promise<number> {
  const { terminal } = io;
  if (!terminal.input.isTTY || !terminal.output.isTTY) {
    throw new CliError(
      'NOT_A_TERMINAL',
      'baack setup asks for your token, so it runs only in your own terminal, not through an agent or a pipe. ' +
        'Run `baack setup --check` to see what is set.',
    );
  }
  if (file && profile !== undefined) throw new CliError('PROFILE_AND_FILE', 'Give --profile or --file, not both.');
  const path = file ? resolve(file) : profile !== undefined ? profileFilePath(profile, io.env) : settingsFilePath(io.env);
  const current = profile !== undefined ? loadSettings({ env: io.env, profile }) : loadSettings({ env: { ...io.env, BAACK_CONFIG_FILE: path } });
  const say = (text: string) => terminal.output.write(text + '\n');

  say(profile ? `Set up the baack command's "${profile}" profile.` : 'Set up the baack command.');
  say(`Your settings go in ${path}, readable only by you.`);
  say('Use a token for an API client made for this work, not the company token. Without CONTENT_PUBLISH is best.\n');

  const apiUrl = checkApiUrl(await ask(terminal, 'Baack API URL', current.apiUrl || DEFAULT_API_URL));
  const token = (await askHidden(terminal, 'API client token (nothing shows as you type): ')).trim();
  if (!token) throw new CliError('NO_TOKEN', 'No token entered; nothing was saved.');
  if (!/^[A-Za-z0-9._~+/=-]+$/.test(token)) {
    throw new CliError('BAD_TOKEN', 'That token has characters a Baack token never has (spaces or quotes); nothing was saved.');
  }

  await writeSettingsFile(path, { apiUrl, token });
  say(`\nSaved to ${path}.`);
  if (!profile && io.env['BAACK_API_TOKEN']?.trim()) {
    say('Note: BAACK_API_TOKEN is also set in this shell, and the environment wins over the file.');
  }

  try {
    const context = await readClientContext(new BaackApi({ baseUrl: apiUrl, token }), apiUrl);
    if (!context.hasBearer) {
      say("The API didn't accept the token. Check it in Baack's console and run baack setup again.");
      return 1;
    }
    say(`Signed in to ${context.company?.name ?? 'an unnamed company'} on ${apiUrl}, as ${context.client?.clientID ?? 'an API client'}.`);
    say('Check that is the company you mean before letting an agent write to it.');
    return 0;
  } catch (error) {
    say(`Saved, but couldn't check the token: ${describe(error).message}`);
    return 1;
  }
}

/** An error as JSON, with nothing from the settings' values in it. */
function describe(error: unknown): { code: string; message: string; status?: number; details?: Record<string, unknown> } {
  if (error instanceof CliError || error instanceof ConfigError) return { code: error.code, message: error.message };
  // The core's errors carry what an agent needs next, such as the plan made at apply time. Never a setting's value.
  if (error instanceof BaackMcpError) {
    return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  if (isBaackApiError(error)) {
    // The method and path say which request failed; the token is in a header, never the URL.
    return { code: 'API_ERROR', status: error.status, message: describeError(error).message };
  }
  if (error instanceof TypeError && /fetch/i.test(error.message)) {
    return { code: 'NETWORK', message: "Couldn't reach the API." };
  }
  if (error instanceof Error && error.name === 'TypeError' && /option|argument/i.test(error.message)) {
    return { code: 'BAD_ARGUMENTS', message: error.message };
  }
  return { code: 'FAILED', message: error instanceof Error ? error.message : String(error) };
}

function version(): string {
  return (JSON.parse(readFileSync(resolve(PACKAGE_DIR, 'package.json'), 'utf8')) as { version: string }).version;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    env: process.env,
    terminal: { input: process.stdin, output: process.stderr },
  }).then((code) => {
    process.exitCode = code;
  });
}
