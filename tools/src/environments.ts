/**
 * The environments a person can choose between: each is an env file holding an API's URL and an API client's token.
 * `baack env list` shows them, so an agent can ask which to use and then pass `--env <file>` or `--profile <name>`
 * on every command. Values are never shown: an env file says which API it points at and whether it has a token.
 *
 * Looked for in, and listed in this order:
 * - the current directory, or the directory given: `.env`, `.env.<name>` and `<name>.env` files that hold a Baack
 *   setting. Other env files, such as a site's own, are left out. This is where they usually are: the directory the
 *   skills are started in.
 * - the settings directory (`~/.config/baack/`, or next to `BAACK_CONFIG_FILE`): profiles (`<name>.env`, written by
 *   `baack setup --profile <name>`) and the default settings file (`env`, written by `baack setup`);
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { BaackApi, mapWithConcurrency } from './core/api.ts';
import { readClientContext } from './core/context.ts';
import { checkApiUrl, DEFAULT_API_URL, describeEnvFile, loadSettings, settingsFilePath } from './config.ts';

export interface EnvironmentChoice {
  /** What to call it when asking: the profile's name, or the file's name. */
  name: string;
  kind: 'profile' | 'env file' | 'default';
  file: string;
  /** The options that pick it on any command. For --from and --to, the value alone. */
  use: string[];
  /** The value for --from and --to. */
  ref: string;
  apiUrl: string;
  token: 'set' | 'not set';
  /** With --check: the company the token is for, as the API answered. */
  company?: { urn: string; name?: string } | null;
  signedIn?: boolean;
  problem?: string;
}

const PROFILE_FILE = /^([a-z0-9][a-z0-9-]{0,31})\.env$/;
const LOCAL_ENV_FILE = /^(\.env(\..+)?|.+\.env)$/;

/** `--from staging` is a profile; `--from .env.staging` or `--from ./staging.env` is a file. */
export function isEnvFileRef(ref: string): boolean {
  return /[./\\]/.test(ref);
}

export function listEnvironmentChoices(env: NodeJS.ProcessEnv, directory: string): EnvironmentChoice[] {
  const choices: EnvironmentChoice[] = [];
  const settingsFile = settingsFilePath(env);
  const settingsDir = dirname(settingsFile);

  const local = resolve(directory);
  // The working directory's env files first: that's where the person keeps them.
  if (local !== settingsDir) {
    for (const name of listFiles(local).sort()) {
      if (!LOCAL_ENV_FILE.test(name)) continue;
      const file = join(local, name);
      const held = safeDescribe(file);
      if (!held || (!held.token && !held.apiUrl)) continue;
      choices.push(choice(name, 'env file', file, ['--env', file], file));
    }
  }

  const defaults = loadSettings({ env });
  if (defaults.token || existsSync(settingsFile)) {
    choices.push({
      name: 'default',
      kind: 'default',
      file: defaults.tokenSource === 'environment' ? '(the shell environment)' : settingsFile,
      use: [],
      ref: '',
      apiUrl: defaults.apiUrl,
      token: defaults.token ? 'set' : 'not set',
    });
  }

  for (const name of listFiles(settingsDir).sort()) {
    const match = PROFILE_FILE.exec(name);
    if (!match) continue;
    const file = join(settingsDir, name);
    const profile = match[1]!;
    choices.push(choice(profile, 'profile', file, ['--profile', profile], profile));
  }

  return choices;
}

/**
 * The environments `--env <file>` or `--profile <name>` pick out of the list (`--check` then signs in with only those),
 * or all of them when neither is given.
 */
export function pickEnvironmentChoices(
  choices: EnvironmentChoice[],
  picked: { envFile?: string | undefined; profile?: string | undefined },
  directory: string,
): EnvironmentChoice[] {
  if (picked.envFile === undefined && picked.profile === undefined) return choices;
  const file = picked.envFile === undefined ? undefined : resolve(directory, picked.envFile);
  return choices.filter(
    (entry) =>
      (file !== undefined && entry.kind !== 'profile' && resolve(directory, entry.file) === file) ||
      (picked.profile !== undefined && entry.kind === 'profile' && entry.ref === picked.profile),
  );
}

/** Asks the API which company each environment's token is for. Never sends a token to another environment's API. */
export async function checkEnvironmentChoices(choices: EnvironmentChoice[], env: NodeJS.ProcessEnv): Promise<EnvironmentChoice[]> {
  return mapWithConcurrency(choices, 4, async (entry) => {
    if (entry.token !== 'set') return { ...entry, signedIn: false, company: null };
    try {
      const settings =
        entry.kind === 'profile'
          ? loadSettings({ env, profile: entry.ref })
          : entry.kind === 'env file'
            ? loadSettings({ env, envFile: entry.file })
            : loadSettings({ env });
      const context = await readClientContext(new BaackApi({ baseUrl: settings.apiUrl, token: settings.token }), settings.apiUrl);
      const company = context.company?.urn ? { urn: context.company.urn, ...(context.company.name ? { name: context.company.name } : {}) } : null;
      const result: EnvironmentChoice = { ...entry, signedIn: context.hasBearer, company };
      if (!context.hasBearer) result.problem = "The API didn't accept the token.";
      return result;
    } catch {
      return { ...entry, signedIn: false, company: null, problem: "Couldn't check: the API couldn't be reached, or answered with an error." };
    }
  });
}

function safeDescribe(file: string): { apiUrl: string | null; token: boolean } | undefined {
  try {
    return describeEnvFile(file);
  } catch {
    return undefined;
  }
}

function choice(name: string, kind: 'profile' | 'env file', file: string, use: string[], ref: string): EnvironmentChoice {
  const held = safeDescribe(file);
  if (!held) return { name, kind, file, use, ref, apiUrl: DEFAULT_API_URL, token: 'not set', problem: "Couldn't read the settings in this file." };
  let apiUrl = DEFAULT_API_URL;
  try {
    apiUrl = checkApiUrl(held.apiUrl ?? DEFAULT_API_URL);
  } catch {
    return { name, kind, file, use, ref, apiUrl: held.apiUrl ?? DEFAULT_API_URL, token: held.token ? 'set' : 'not set', problem: 'BAACK_API_URL is not an https URL.' };
  }
  return { name, kind, file, use, ref, apiUrl, token: held.token ? 'set' : 'not set' };
}

function listFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => {
    try {
      return statSync(join(directory, name)).isFile();
    } catch {
      return false;
    }
  });
}
