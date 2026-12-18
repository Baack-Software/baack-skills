/**
 * A fake Baack API for unit tests: a fetch that answers from a table of routes, and records each request.
 */

import { BaackApi } from '../src/core/api.ts';

export type Route = (url: URL, init: RequestInit) => { status?: number; body?: unknown } | undefined;

export interface FakeApi {
  client: BaackApi;
  requests: { method: string; url: URL; body?: unknown; headers: Record<string, string> }[];
}

export const FAKE_BASE = 'https://api.test.baack.co';

/** A client whose requests are answered by `routes`, tried in order; unmatched requests answer 404. */
export function fakeApi(routes: Route[], token = 'secret-token'): FakeApi {
  const requests: FakeApi['requests'] = [];
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ method: init.method ?? 'GET', url, body, headers: (init.headers ?? {}) as Record<string, string> });
    for (const route of routes) {
      const answer = route(url, init);
      if (answer) {
        return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
          status: answer.status ?? 200,
        });
      }
    }
    return new Response(JSON.stringify({ httpCode: 404, apiCode: 'NOT_FOUND' }), { status: 404 });
  };
  const client = new BaackApi({ baseUrl: FAKE_BASE, token, minIntervalMs: 0, retryDelaysMs: [] });
  // The client calls the global fetch; swap it for the duration of the test file.
  globalThis.fetch = fetchImpl as typeof fetch;
  return { client, requests };
}

/** A route for a GET of `path` (query ignored unless `query` is given), answering `body`. */
export function get(path: string, body: unknown, query?: Record<string, string>): Route {
  return (url, init) => {
    if ((init.method ?? 'GET') !== 'GET' || url.pathname !== path) return undefined;
    for (const [key, value] of Object.entries(query ?? {})) {
      if (url.searchParams.get(key) !== value) return undefined;
    }
    return { body };
  };
}

export function post(path: string, body: unknown): Route {
  return (url, init) => (init.method === 'POST' && url.pathname === path ? { body } : undefined);
}
