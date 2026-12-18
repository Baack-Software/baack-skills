/**
 * A stateful fake of the Baack API: the engine behind `--mock` for the content tools, and the tests' fake. It behaves as the local API was seen to (30 Nov 2026):
 *
 * - Entity names get the company prefix: `/acme/content<path>`.
 * - Every save of an item is a new version with its own URN. The entity view and the entity read show the live
 *   version; the history (by any version's URN) lists every version, newest first, the live one `isPublished`.
 * - A new item is live at once. A save on a published entity is a draft until a publish.
 * - The view answers a path with no exact match with another language's entity when there is one (a fallback).
 */

import { createHash } from 'node:crypto';
import { BaackApi } from './core/api.ts';
import { ITEM_KINDS, KINDS, type ItemKind } from './core/items.ts';


export interface Version {
  urn: string;
  fields: Record<string, unknown>;
  createdTimestamp: string;
}

export interface FakeItem {
  kind: ItemKind;
  entityUrn: string;
  name: string;
  sortOrder: number;
  versions: Version[]; // oldest first
  liveUrn: string;
}

export interface FakeEntity {
  urn: string;
  name: string;
  language: string;
  variant: string;
  status: string;
  publishTimestamp: string | null;
}

export interface FakeSnapshot {
  counter: number;
  minute: number;
  entities: FakeEntity[];
  items: FakeItem[];
  lists: { urn: string; name: string; entities: { urn: string; entity: { urn: string }; sortOrder: number }[] }[];
  /** Records other than content, by endpoint: tasks, leads, deals and so on. */
  records?: Record<string, Record<string, unknown>[]>;
}

/**
 * The record endpoints the fake keeps as plain records: a POST creates one with a new URN, a GET reads it, a PUT
 * replaces it (keeping its URN and owner). Deletes are refused: the tools never delete. With the search scope that
 * finds each.
 */
export const RECORD_ENDPOINTS: Record<string, string | null> = {
  '/n/v1/task/': 'TASK',
  '/n/v1/tasklog/': null,
  '/n/v1/project/': 'PROJECT',
  '/n/v1/workflow/': 'WORKFLOW',
  '/n/v1/lead/': 'LEAD',
  '/n/v1/deal/': 'DEAL',
  '/n/v1/identity/': 'IDENTITY',
  '/n/v1/company/': 'COMPANY',
  '/n/v1/person/': null,
  '/n/v1/personname/': null,
  '/n/v1/email/': null,
  '/n/v1/telephone/': null,
  '/n/v1/address/': null,
  '/n/v1/group/': 'GROUP',
  '/n/v1/groupmembership/': 'GROUP_MEMBERSHIP',
  '/n/v1/messagethread/': null,
  '/n/v1/threadpost/': null,
  '/n/v1/messagethreadnotification/': null,
  '/n/v1/paymentinvoice/': 'PAYMENT_INVOICE',
  '/n/v1/invoiceline/': null,
  '/n/v1/invoiceremittance/': null,
};

/** Answers a request before the fake's own routes; undefined to let them answer. */
export type FakeHandler = (method: string, url: URL, body: any, fake: FakeBaack) => unknown;

export class FakeBaack {
  entities: FakeEntity[] = [];
  items: FakeItem[] = [];
  requests: { method: string; path: string; body?: unknown }[] = [];
  uploads: { urn: string; size: string; bytes: number; type: string }[] = [];
  lists = new Map<string, { urn: string; name: string; entities: { urn: string; entity: { urn: string }; sortOrder: number }[] }>();
  /** Makes a list update lose its first entry, as a bad update might. */
  loseFirstListEntry = false;
  private counter = 0;
  /** A clock that moves a minute a call, so versions are ordered. */
  private minute = 0;
  /**
   * Saves comments without their task, so they're in no task's log, as the API was seen to (local and production,
   * December 2026).
   */
  unlinkComments = false;
  /** Items whose history answers 400, as doubles' were seen to. */
  brokenHistory = new Set<string>();
  /** Records by endpoint, then URN. */
  records = new Map<string, Map<string, Record<string, unknown>>>();
  /** Extra routes a test adds, asked first. */
  handlers: FakeHandler[] = [];
  /** The identity the token is, as the client context answers it. */
  readonly identityUrn: string;

  readonly client: BaackApi;
  readonly company: string;
  readonly apiUrl: string;
  private readonly prefix: string;
  /** What new URNs start with: the same eight digits for a company, so two fakes never share one. */
  private readonly urnBase: string;
  /** The fakes answering at once, by host, so one test can have two environments. */
  private static readonly byHost = new Map<string, FakeBaack>();

  /** The company's name, as the client context answers it. */
  readonly companyName: string;

  constructor(options: { slug?: string; host?: string; name?: string } = {}) {
    const slug = options.slug ?? 'acme';
    this.companyName = options.name ?? `urn:company:${slug}`;
    const host = options.host ?? 'api.test.baack.co';
    this.company = `urn:company:${slug}`;
    this.prefix = `/${slug}/content`;
    this.urnBase = createHash('sha256').update(slug).digest('hex').slice(0, 8);
    this.apiUrl = `https://${host}`;
    this.identityUrn = this.urn(0);
    this.client = new BaackApi({ baseUrl: this.apiUrl, token: 'secret-token', minIntervalMs: 0, retryDelaysMs: [] });
    if (!options.host) FakeBaack.byHost.clear();
    FakeBaack.byHost.set(host, this);
    globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const fake = FakeBaack.byHost.get(url.host);
      if (!fake) return json(404, { httpCode: 404, apiCode: 'NOT_FOUND' });
      return fake.answer(url, init);
    }) as typeof fetch;
  }

  private async answer(url: URL, init: RequestInit): Promise<Response> {
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body instanceof FormData ? init.body : undefined;
      this.requests.push({ method, path: url.pathname, body });
      try {
        const answer = this.route(method, url, body);
        if (answer === undefined) return json(404, { httpCode: 404, apiCode: 'NOT_FOUND' });
        return json(200, answer);
      } catch (error) {
        if (error instanceof HttpError) return json(error.status, { httpCode: error.status, detail: error.message });
        throw error;
      }
  }

  /** A URN shaped as the real API's are: a bare UUID, with no `urn:` prefix. The same on every run. */
  private urn(count: number): string {
    return `${this.urnBase}-0000-4000-8000-${count.toString(16).padStart(12, '0')}`;
  }

  private newUrn(): string {
    return this.urn(++this.counter);
  }

  /** Writes made so far (not reads). */
  writes() {
    return this.requests.filter((request) => request.method !== 'GET');
  }

  now(): string {
    this.minute += 1;
    const minutes = String(this.minute % 60).padStart(2, '0');
    const hours = String(9 + Math.floor(this.minute / 60)).padStart(2, '0');
    return `2026-11-26T${hours}:${minutes}:00`;
  }

  /** Everything the fake holds, to save between commands. */
  snapshot(): FakeSnapshot {
    return {
      counter: this.counter,
      minute: this.minute,
      entities: this.entities,
      items: this.items,
      lists: [...this.lists.values()],
      records: Object.fromEntries([...this.records.entries()].map(([endpoint, records]) => [endpoint, [...records.values()]])),
    };
  }

  /** Puts back what `snapshot` saved. */
  restore(snapshot: FakeSnapshot): void {
    this.counter = snapshot.counter;
    this.minute = snapshot.minute;
    this.entities = snapshot.entities;
    this.items = snapshot.items;
    this.lists = new Map(snapshot.lists.map((list) => [list.urn, list]));
    this.records = new Map(
      Object.entries(snapshot.records ?? {}).map(([endpoint, records]) => [endpoint, new Map(records.map((record) => [String(record['urn']), record]))]),
    );
  }

  // --- set-up helpers ------------------------------------------------------------------------------------------------

  addEntity(path: string, language = 'en', options: { variant?: string; published?: boolean } = {}): FakeEntity {
    const entity: FakeEntity = {
      urn: this.newUrn(),
      name: `${this.prefix}${path === '/' ? '' : path}`,
      language,
      variant: options.variant ?? '',
      status: options.published === false ? 'DRAFT_UNPUBLISHED' : 'PUBLISHED',
      publishTimestamp: options.published === false ? null : '2026-11-01T09:00:00',
    };
    this.entities.push(entity);
    return entity;
  }

  addItem(entity: FakeEntity, kind: ItemKind, name: string, fields: Record<string, unknown>, sortOrder = 0): FakeItem {
    const version: Version = { urn: this.newUrn(), fields, createdTimestamp: this.now() };
    const item: FakeItem = { kind, entityUrn: entity.urn, name, sortOrder, versions: [version], liveUrn: version.urn };
    this.items.push(item);
    return item;
  }

  /** An editor's save: a new version, a draft on a published entity. */
  saveDraft(item: FakeItem, fields: Record<string, unknown>): Version {
    const version: Version = {
      urn: this.newUrn(),
      fields: { ...item.versions.at(-1)!.fields, ...fields },
      createdTimestamp: this.now(),
    };
    item.versions.push(version);
    const entity = this.entity(item.entityUrn)!;
    if (entity.status === 'DRAFT_UNPUBLISHED') item.liveUrn = version.urn;
    else entity.status = 'PUBLISHED_WITH_DRAFTS';
    return version;
  }

  item(entityUrn: string, kind: ItemKind, name: string, sortOrder = 0): FakeItem | undefined {
    return this.items.find((i) => i.entityUrn === entityUrn && i.kind === kind && i.name === name && i.sortOrder === sortOrder);
  }

  liveValue(item: FakeItem): Record<string, unknown> {
    return item.versions.find((v) => v.urn === item.liveUrn)!.fields;
  }

  latestValue(item: FakeItem): Record<string, unknown> {
    return item.versions.at(-1)!.fields;
  }

  addList(name: string, entityUrns: string[]) {
    const list = {
      urn: this.newUrn(),
      name,
      entities: entityUrns.map((urn, index) => ({ urn: this.newUrn(), entity: { urn }, sortOrder: index })),
    };
    this.lists.set(list.urn, list);
    return list;
  }

  /** Adds a record at an endpoint, with a new URN unless it has one, owned by the company. Answers it. */
  addRecord<T extends Record<string, unknown>>(endpoint: string, record: T): T & { urn: string } {
    if (!(endpoint in RECORD_ENDPOINTS)) throw new Error(`The fake keeps no records at ${endpoint}.`);
    const urn = typeof record['urn'] === 'string' ? record['urn'] : this.newUrn();
    const stored = { ...record, urn, url: `${this.apiUrl}${endpoint}${urn}`, owner: record['owner'] ?? { urn: this.company } } as T & { urn: string };
    if (!this.records.has(endpoint)) this.records.set(endpoint, new Map());
    this.records.get(endpoint)!.set(urn, stored);
    return stored;
  }

  /** The records at an endpoint. */
  recordsAt<T = Record<string, any>>(endpoint: string): T[] {
    return [...(this.records.get(endpoint)?.values() ?? [])] as T[];
  }

  record<T = Record<string, any>>(endpoint: string, urn: string): T | undefined {
    return this.records.get(endpoint)?.get(urn) as T | undefined;
  }

  /** Every entity or list, by the scopes asked for (kept in the search's URN), at once, as a full search result. */
  private searchResult(scopes: string[]) {
    const items = [
      ...(scopes.includes('ENTITY') ? this.entities.map((e) => ({ urn: e.urn, url: 'x', type: 'ENTITY', name: e.name, item: { ...e } })) : []),
      ...(scopes.includes('ENTITY_LIST') ? [...this.lists.values()].map((l) => ({ urn: l.urn, url: 'x', type: 'ENTITY_LIST', name: l.name })) : []),
      ...Object.entries(RECORD_ENDPOINTS)
        .filter(([, scope]) => scope && scopes.includes(scope))
        .flatMap(([endpoint, scope]) =>
          this.recordsAt(endpoint).map((record) => ({
            urn: record['urn'],
            url: record['url'],
            type: scope,
            name: record['name'] ?? record['title'] ?? record['label'] ?? null,
            item: structuredClone(record),
          })),
        ),
    ];
    return {
      urn: `${this.urnBase}search:${scopes.join(',')}`,
      status: 'FULL_RESULT',
      includeScopes: scopes,
      items,
      pagination: { isMorePages: false },
    };
  }

  // --- the API -------------------------------------------------------------------------------------------------------

  private entity(urn: string): FakeEntity | undefined {
    return this.entities.find((e) => e.urn === urn);
  }

  private view(entity: FakeEntity): Record<string, unknown> {
    const view: Record<string, unknown> = { ...entity, owner: { urn: this.company } };
    for (const kind of ITEM_KINDS) {
      const items = this.items.filter((i) => i.entityUrn === entity.urn && i.kind === kind);
      if (items.length) {
        view[KINDS[kind].collection] = items.map((i) => {
          const body = this.versionBody(i, i.versions.find((v) => v.urn === i.liveUrn)!);
          // The view renders markdown to HTML; histories hold the source.
          return kind === 'markdown' ? { ...body, value: `<p>${String(body['value'])}</p>` } : body;
        });
      }
    }
    return view;
  }

  private versionBody(item: FakeItem, version: Version): Record<string, unknown> {
    return {
      urn: version.urn,
      name: item.name,
      sortOrder: item.sortOrder,
      ...version.fields,
      isPublished: version.urn === item.liveUrn,
      createdTimestamp: version.createdTimestamp,
    };
  }

  private route(method: string, url: URL, body: any): unknown {
    const path = url.pathname;
    for (const handler of this.handlers) {
      const answer = handler(method, url, body, this);
      if (answer !== undefined) return answer;
    }
    if (method === 'GET' && path === '/n/v1/clientcontext') {
      return {
        hasBearer: true,
        company: { urn: this.company, url: 'x', name: this.companyName },
        identity: { urn: this.identityUrn, url: 'x', label: 'Agent' },
      };
    }
    if (method === 'GET' && path.startsWith('/n/v1/tasklogs/')) {
      const task = decodeURIComponent(path.slice('/n/v1/tasklogs/'.length));
      return { taskLogs: this.recordsAt('/n/v1/tasklog/').filter((log) => log['task']?.urn === task) };
    }
    if (method === 'GET' && path.startsWith('/n/v1/identitynotificationinbox/')) {
      const identity = decodeURIComponent(path.slice('/n/v1/identitynotificationinbox/'.length));
      return { notifications: this.recordsAt('/n/v1/messagethreadnotification/').filter((n) => n['identity']?.urn === identity) };
    }
    for (const endpoint of Object.keys(RECORD_ENDPOINTS)) {
      if (!path.startsWith(endpoint)) continue;
      const urn = decodeURIComponent(path.slice(endpoint.length));
      if (method === 'POST' && endpoint === '/n/v1/task/') {
        for (const field of ['priority', 'status']) if (!body[field]) throw new HttpError(400, field);
      }
      if (method === 'POST' && endpoint === '/n/v1/tasklog/' && this.unlinkComments) body = { ...body, task: { urn: '' } };
      if (method === 'POST' && !urn) return this.addRecord(endpoint, { ...body, urn: undefined, createdTimestamp: this.now() });
      const record = this.record<Record<string, unknown>>(endpoint, urn);
      if (!record) return undefined;
      if (method === 'GET') return structuredClone(record);
      if (method === 'PUT') {
        const updated = { ...body, urn: record['urn'], url: record['url'], owner: record['owner'], updatedTimestamp: this.now() };
        // The API clears a task's stage on an update that sends the stage it's already in.
        const stage = (task: Record<string, any>) => task['workflowStage']?.urn;
        if (endpoint === '/n/v1/task/' && stage(updated) && stage(updated) === stage(record)) updated.workflowStage = null;
        this.records.get(endpoint)!.set(urn, updated);
        return structuredClone(updated);
      }
      if (method === 'DELETE') throw new HttpError(405, 'the tools never delete');
    }
    if (path === '/n/v1/search/' && method === 'POST') return this.searchResult(body.includeScopes ?? []);
    if (path.startsWith('/n/v1/search/') && method === 'GET') {
      return this.searchResult(decodeURIComponent(path).split('search:').at(-1)!.split(','));
    }
    if (path.startsWith('/v/v1/entityview/')) {
      const target = decodeURIComponent(path.slice('/v/v1/entityview/'.length));
      const byUrn = this.entity(target);
      if (byUrn) return this.view(byUrn);
      const name = `${this.prefix}${target ? `/${target}` : ''}`;
      const language = url.searchParams.get('language');
      const variant = url.searchParams.get('variant') ?? '';
      const exact = this.entities.find((e) => e.name === name && e.language === language && e.variant === variant);
      const fallback = this.entities.find((e) => e.name === name);
      const found = exact ?? fallback;
      return found ? this.view(found) : undefined;
    }
    if (path === '/n/v1/entity/' && method === 'POST') {
      const entity: FakeEntity = {
        urn: this.newUrn(),
        name: `${this.prefix}${body.name === '/' ? '' : body.name}`,
        language: body.language,
        variant: body.variant ?? '',
        status: body.status,
        publishTimestamp: null,
      };
      this.entities.push(entity);
      return { ...entity, owner: body.owner };
    }
    if (path.startsWith('/n/v1/entity/')) {
      const entity = this.entity(path.slice('/n/v1/entity/'.length));
      if (!entity) return undefined;
      if (method === 'GET') return this.view(entity);
      if (method === 'PUT') {
        if (body.name !== entity.name) {
          if (entity.status !== 'DRAFT_UNPUBLISHED' || body.status !== 'DRAFT_UNPUBLISHED') throw new HttpError(400, 'a published entity can\'t be renamed');
          entity.name = body.name;
          return this.view(entity);
        }
        if (body.status === 'DRAFT_UNPUBLISHED') {
          entity.status = 'DRAFT_UNPUBLISHED';
          return this.view(entity);
        }
        if (body.status !== 'PUBLISH') throw new HttpError(400, 'only publish, unpublish and rename are faked');
        for (const item of this.items.filter((i) => i.entityUrn === entity.urn)) item.liveUrn = item.versions.at(-1)!.urn;
        entity.status = 'PUBLISHED';
        entity.publishTimestamp = this.now();
        return { ...entity, status: 'PUBLISH' };
      }
    }
    if (path.startsWith('/n/v1/entitylist/')) {
      const list = this.lists.get(path.slice('/n/v1/entitylist/'.length));
      if (!list) return undefined;
      if (method === 'GET') return structuredClone(list);
      if (method === 'PUT') {
        list.entities = body.entities.map((entry: { urn?: string; entity: { urn: string }; sortOrder: number }) => ({
          urn: entry.urn ?? this.newUrn(),
          entity: { urn: entry.entity.urn },
          sortOrder: entry.sortOrder,
        }));
        if (this.loseFirstListEntry) list.entities.shift();
        return structuredClone(list);
      }
    }
    if (path === '/n/v1/imageitemfile' && method === 'POST') {
      const form = body as FormData;
      const urn = String(form.get('imageItemUrn'));
      const size = String(form.get('imageItemSize'));
      const item = this.items.find((i) => i.kind === 'image' && i.versions.some((v) => v.urn === urn));
      if (!item) throw new HttpError(400, 'no image item');
      if (item.liveUrn !== urn) throw new HttpError(400, 'an API client can\'t upload to an unpublished version');
      const version = item.versions.find((v) => v.urn === urn)!;
      const field = size === 'DEFAULT' ? 'src' : size === 'MEDIUM' ? 'mediumSrc' : 'largeSrc';
      const file = form.get('src') as File;
      version.fields[field] = `https://static.baack.co/acme/${++this.counter}-${file.name}`;
      this.uploads.push({ urn, size, bytes: file.size, type: file.type });
      return { imageItemUrn: urn, imageItemSize: size };
    }
    for (const kind of ITEM_KINDS) {
      const endpoint = KINDS[kind].endpoint;
      const history = KINDS[kind].history;
      if (path.startsWith(history) && method === 'GET') {
        const urn = path.slice(history.length);
        const item = this.items.find((i) => i.kind === kind && i.versions.some((v) => v.urn === urn));
        if (!item) return undefined;
        if (this.brokenHistory.has(urn) || this.brokenHistory.has(item.versions[0]!.urn)) throw new HttpError(400, 'history unavailable');
        return { item: { urn }, history: [...item.versions].reverse().map((v) => this.versionBody(item, v)) };
      }
      if (path === endpoint && method === 'POST') {
        const entity = this.entity(body.entity?.urn);
        if (!entity) throw new HttpError(400, 'no entity');
        const { name, sortOrder, entity: _e, ...fields } = body;
        if (this.item(entity.urn, kind, name, sortOrder)) throw new HttpError(400, 'exists');
        const item = this.addItem(entity, kind, name, fields, sortOrder);
        return this.versionBody(item, item.versions[0]!);
      }
      if (path.startsWith(endpoint) && method === 'PUT') {
        const urn = path.slice(endpoint.length);
        const item = this.items.find((i) => i.kind === kind && i.versions.some((v) => v.urn === urn));
        if (!item) return undefined;
        const { name: _n, sortOrder: _s, entity: _e, urn: _u, ...fields } = body;
        const version = this.saveDraft(item, fields);
        return this.versionBody(item, version);
      }
    }
    return undefined;
  }
}

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}
