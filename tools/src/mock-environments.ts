/**
 * The mock behind `--mock` for the environment tools: two made-up companies, `staging` and `production`, from
 * `mock/environments.json`, each a profile. Their content is kept in files (`<mock dir>/<profile>.json`) so a plan
 * in one command and its apply in the next see the same content, and an apply's writes are there afterwards.
 * `baack mock reset` puts them back as the fixture has them. Nothing leaves the machine.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Environment } from './compare.ts';
import { settingsFilePath } from './config.ts';
import { BaackMcpError } from './core/errors.ts';
import type { ItemKind } from './core/items.ts';
import { FakeBaack, type FakeEntity, type FakeSnapshot } from './mock-api.ts';

export const MOCK_ENVIRONMENTS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'mock', 'environments.json');

interface FixtureItem {
  kind: ItemKind;
  name: string;
  sortOrder?: number;
  /** The value's fields; a reference names its page as `{ "entityReference": { "page": "/path" } }`. */
  fields: Record<string, unknown>;
  /** A newer version saved after it: a draft on a published page. */
  draft?: Record<string, unknown>;
}

interface FixtureCompany {
  name: string;
  pages: { path: string; language: string; variant?: string; published?: boolean; items: FixtureItem[] }[];
  lists: { name: string; pages: string[] }[];
}

interface Fixture {
  companies: Record<string, FixtureCompany>;
}

/** Where the mock keeps its content and its write log: `BAACK_MOCK_DIR`, or `mock/` next to the settings file. */
export function mockDir(env: NodeJS.ProcessEnv): string {
  return env['BAACK_MOCK_DIR']?.trim() || resolve(dirname(settingsFilePath(env)), 'mock');
}

export class MockEnvironments {
  readonly dir: string;
  private readonly fixture: Fixture;
  private readonly open = new Map<string, FakeBaack>();

  constructor(env: NodeJS.ProcessEnv, fixturePath = MOCK_ENVIRONMENTS) {
    this.dir = mockDir(env);
    this.fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture;
  }

  profiles(): string[] {
    return Object.keys(this.fixture.companies);
  }

  has(profile: string): boolean {
    return Object.hasOwn(this.fixture.companies, profile);
  }

  /** A profile's made-up company, as it was left by the last command (or as the fixture has it). */
  environment(profile: string): Environment {
    return { label: profile, client: this.fake(profile).client, companyUrn: this.fake(profile).company, apiUrl: this.fake(profile).apiUrl };
  }

  fake(profile: string): FakeBaack {
    const open = this.open.get(profile);
    if (open) return open;
    const company = this.fixture.companies[profile];
    if (!company || !this.has(profile)) {
      throw new BaackMcpError('NO_MOCK_PROFILE', `The mock has the profiles ${this.profiles().join(' and ')}, not ${profile}.`);
    }
    const fake = new FakeBaack({ slug: profile, host: `${profile}.mock.baack.invalid`, name: company.name });
    const saved = this.file(profile);
    if (existsSync(saved)) fake.restore(JSON.parse(readFileSync(saved, 'utf8')) as FakeSnapshot);
    else seed(fake, profile, company);
    this.open.set(profile, fake);
    return fake;
  }

  /** Keeps what every company opened holds now, for the next command. */
  save(): void {
    mkdirSync(this.dir, { recursive: true });
    for (const [profile, fake] of this.open) writeFileSync(this.file(profile), JSON.stringify(fake.snapshot(), null, 1));
  }

  /** Forgets every change: the next command starts from the fixture. Answers the profiles reset. */
  reset(): string[] {
    if (!existsSync(this.dir)) return [];
    const reset: string[] = [];
    for (const name of readdirSync(this.dir)) {
      const profile = name.replace(/\.json$/, '');
      if (name.endsWith('.json') && this.has(profile)) {
        rmSync(join(this.dir, name));
        reset.push(profile);
      }
    }
    return reset;
  }

  private file(profile: string): string {
    return join(this.dir, `${profile}.json`);
  }
}

function seed(fake: FakeBaack, profile: string, company: FixtureCompany): void {
  const pages = new Map<string, FakeEntity>();
  for (const page of company.pages) {
    const options = { ...(page.variant ? { variant: page.variant } : {}), ...(page.published === false ? { published: false } : {}) };
    pages.set(`${page.path} ${page.language}`, fake.addEntity(page.path, page.language, options));
  }
  for (const page of company.pages) {
    const entity = pages.get(`${page.path} ${page.language}`)!;
    for (const item of page.items) {
      let fields = item.fields;
      const target = (fields['entityReference'] as { page?: string } | undefined)?.page;
      if (target) {
        const referenced = pages.get(`${target} ${page.language}`);
        if (!referenced) throw new Error(`mock/environments.json: ${profile} ${page.path} refers to ${target}, which isn't there.`);
        fields = { entityReference: { urn: referenced.urn } };
      }
      const added = fake.addItem(entity, item.kind, item.name, fields, item.sortOrder ?? 0);
      if (item.draft) fake.saveDraft(added, item.draft);
    }
  }
  for (const list of company.lists) {
    const urns = list.pages.map((path) => {
      const entity = [...pages.entries()].find(([key]) => key.startsWith(`${path} `))?.[1];
      if (!entity) throw new Error(`mock/environments.json: ${profile}'s list ${list.name} names ${path}, which isn't there.`);
      return entity.urn;
    });
    fake.addList(`/${profile}/entitylist/${list.name}/`, urns);
  }
}
