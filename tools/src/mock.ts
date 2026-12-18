/**
 * The mock API behind `--mock` (or `BAACK_MOCK=1`): a made-up company served from `mock/baack.json`, so the skills can
 * be tried, and evaluated, without a Baack account or a token. Nothing leaves the machine.
 *
 * It answers reads only, for now. Writes come with the write tools, which will keep the mock's state in a file so a
 * plan in one command and its apply in the next see the same content.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MOCK_API_URL = 'https://mock.baack.invalid';

/** The fixture shipped with the package (`mock/baack.json`, from `src/` or `dist/`). */
export const MOCK_FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'mock', 'baack.json');

interface MockData {
  clientContext: unknown;
}

export interface MockRequest {
  method: string;
  path: string;
}

/** Replaces `fetch` with the mock for the rest of the process, and returns the requests it answers. */
export function installMock(fixture = MOCK_FIXTURE): MockRequest[] {
  const data = JSON.parse(readFileSync(fixture, 'utf8')) as MockData;
  const requests: MockRequest[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    requests.push({ method, path: url.pathname });
    if (method === 'GET' && /^\/n\/v1\/clientcontext\/?$/.test(url.pathname)) return json(200, data.clientContext);
    if (method !== 'GET') {
      return json(501, { httpCode: 501, detail: 'The mock answers reads only for now.' });
    }
    return json(404, { httpCode: 404, apiCode: 'NOT_FOUND' });
  }) as typeof fetch;
  return requests;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
