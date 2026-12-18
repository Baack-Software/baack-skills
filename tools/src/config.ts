/**
 * Where the baack command's settings come from: the API's URL and an API client's token. Only these two settings are
 * read from any file.
 *
 * An environment is chosen with an env file: `--env <file>` (such as `.env.staging`), or `--profile <name>`, which is
 * the file `<config dir>/<name>.env` that `baack setup --profile <name>` writes. A chosen file is the only place its
 * settings come from: not the shell's environment, so a token set in the shell can never make two environments the
 * same company, or quietly replace the one the person picked.
 *
 * With neither, the settings come from the first place that has each: the environment (`BAACK_API_URL`,
 * `BAACK_API_TOKEN`), then the settings file `baack setup` writes: `$BAACK_CONFIG_FILE`, or `~/.config/baack/env`.
 *
 * The token is handed to the client's headers and nowhere else: it is never printed, logged or returned. What callers
 * see is whether one is set and where it came from.
 */

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export const DEFAULT_API_URL = 'https://api.baack.co';

/** The only settings a file may give; anything else in it is ignored. */
export const SETTINGS = ['BAACK_API_URL', 'BAACK_API_TOKEN'] as const;

export class ConfigError extends Error {
  override name = 'ConfigError';
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Where a setting came from. Never the value. */
export type Source = 'environment' | 'env file' | 'settings file' | 'profile file' | 'default' | 'none';

/** A profile's name: lower case letters, digits and hyphens, such as `staging` or `production`. */
export function checkProfile(name: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) {
    throw new ConfigError('BAD_PROFILE', `A profile name is lower case letters, digits and hyphens, such as staging: ${JSON.stringify(name)}`);
  }
  return name;
}

/** The file a profile's settings are in, next to the default settings file. */
export function profileFilePath(profile: string, env: NodeJS.ProcessEnv = process.env): string {
  return resolve(dirname(settingsFilePath(env)), `${checkProfile(profile)}.env`);
}

export interface Settings {
  apiUrl: string;
  /** The token, for the client only. Never print it. */
  token: string | undefined;
  apiUrlSource: Source;
  tokenSource: Source;
  /** The file given with `--env`, if any. */
  envFile?: string;
  /** The profile, if one was named. */
  profile?: string;
  /** The settings file `baack setup` writes, and whether it exists. */
  settingsFile: string;
  settingsFileExists: boolean;
}

/** The settings file `baack setup` writes and the command reads when nothing else gives a token. */
export function settingsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const named = env['BAACK_CONFIG_FILE']?.trim();
  return named ? resolve(named) : resolve(homedir(), '.config', 'baack', 'env');
}

/** Reads the settings. Throws a ConfigError naming the setting or file at fault, never a value. */
export function loadSettings(options: { env?: NodeJS.ProcessEnv; envFile?: string; profile?: string } = {}): Settings {
  const env = options.env ?? process.env;
  if (options.profile !== undefined) return loadProfile(options.profile, env, options.envFile);
  if (options.envFile) return loadEnvFile(options.envFile);
  const settingsFile = settingsFilePath(env);
  const fromSettingsFile = readSettingsFile(settingsFile, false);

  const pick = (key: (typeof SETTINGS)[number]): { value: string | undefined; source: Source } => {
    const inEnv = env[key]?.trim();
    if (inEnv) return { value: inEnv, source: 'environment' };
    if (fromSettingsFile[key]) return { value: fromSettingsFile[key], source: 'settings file' };
    return { value: undefined, source: 'none' };
  };

  const url = pick('BAACK_API_URL');
  const token = pick('BAACK_API_TOKEN');
  const apiUrl = checkApiUrl(url.value ?? DEFAULT_API_URL);

  return {
    apiUrl,
    token: token.value,
    apiUrlSource: url.value ? url.source : 'default',
    tokenSource: token.source,
    settingsFile,
    settingsFileExists: existsSync(settingsFile),
  };
}

/** An env file's settings: from that file only, which must exist. */
function loadEnvFile(envFile: string): Settings {
  const file = resolve(envFile);
  const fromFile = readSettingsFile(file, true);
  return {
    apiUrl: checkApiUrl(fromFile.BAACK_API_URL ?? DEFAULT_API_URL),
    token: fromFile.BAACK_API_TOKEN,
    apiUrlSource: fromFile.BAACK_API_URL ? 'env file' : 'default',
    tokenSource: fromFile.BAACK_API_TOKEN ? 'env file' : 'none',
    settingsFile: file,
    settingsFileExists: true,
    envFile: file,
  };
}

/** What an env file holds, never a value: for listing the environments to choose from. */
export function describeEnvFile(path: string): { apiUrl: string | null; token: boolean } {
  const settings = readSettingsFile(path, false);
  return { apiUrl: settings.BAACK_API_URL ? settings.BAACK_API_URL.replace(/\/+$/, '') : null, token: Boolean(settings.BAACK_API_TOKEN) };
}

/** A profile's settings: from its file only. */
function loadProfile(profile: string, env: NodeJS.ProcessEnv, envFile: string | undefined): Settings {
  if (envFile) throw new ConfigError('PROFILE_AND_ENV', 'Give --profile or --env, not both: a profile has its own file.');
  const file = profileFilePath(profile, env);
  const fromFile = readSettingsFile(file, false);
  return {
    apiUrl: checkApiUrl(fromFile.BAACK_API_URL ?? DEFAULT_API_URL),
    token: fromFile.BAACK_API_TOKEN,
    apiUrlSource: fromFile.BAACK_API_URL ? 'profile file' : 'default',
    tokenSource: fromFile.BAACK_API_TOKEN ? 'profile file' : 'none',
    settingsFile: file,
    settingsFileExists: existsSync(file),
    profile,
  };
}

/** The API's URL without a trailing slash; https, except for a localhost API. */
export function checkApiUrl(value: string): string {
  const apiUrl = value.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(apiUrl);
  } catch {
    throw new ConfigError('BAD_API_URL', `BAACK_API_URL is not a URL: ${apiUrl}`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) {
    throw new ConfigError('BAD_API_URL', 'BAACK_API_URL must use https, except for a localhost API.');
  }
  return apiUrl;
}

export function isLocalHost(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname);
}

/** The two settings from a file. A file named with `--env` must exist; the settings file needn't. */
function readSettingsFile(path: string, required: boolean): Partial<Record<(typeof SETTINGS)[number], string>> {
  if (!existsSync(path)) {
    if (required) throw new ConfigError('ENV_FILE_MISSING', `--env names a file that doesn't exist: ${path}`);
    return {};
  }
  let parsed: Record<string, string>;
  try {
    parsed = parseEnv(readFileSync(path, 'utf8')) as Record<string, string>;
  } catch {
    // The parser's message could quote the file, and so the token: say only which file.
    throw new ConfigError('ENV_FILE_UNREADABLE', `Couldn't read the settings in ${path}.`);
  }
  const settings: Partial<Record<(typeof SETTINGS)[number], string>> = {};
  for (const key of SETTINGS) {
    const value = parsed[key]?.trim();
    if (value) settings[key] = value;
  }
  return settings;
}

/**
 * Writes the two settings to the settings file, readable only by its owner. Other lines in an existing file are
 * kept; the two settings are replaced.
 */
export async function writeSettingsFile(path: string, values: { apiUrl: string; token: string }): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lines = existsSync(path) ? (await readFile(path, 'utf8')).split('\n') : [];
  const kept = lines.filter((line) => !/^\s*(export\s+)?BAACK_API_(URL|TOKEN)\s*=/.test(line));
  while (kept.length && kept[kept.length - 1]!.trim() === '') kept.pop();
  kept.push(`BAACK_API_URL=${values.apiUrl}`, `BAACK_API_TOKEN=${values.token}`, '');
  // Make the file private before the token goes in.
  await writeFile(path, '', { mode: 0o600, flag: 'a' });
  await chmod(path, 0o600);
  await writeFile(path, kept.join('\n'), { mode: 0o600 });
}
