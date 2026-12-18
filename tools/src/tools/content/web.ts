/**
 * The plain web requests check-links and page-weight make: a HEAD to an address (a GET when the server refuses HEAD),
 * following redirects, with a timeout and a plain user agent that names no company, one at a time with a pause
 * between. Tests replace the request with `setWebCheck`, so they never touch the network.
 */

export interface WebAnswer {
  /** The final status, after redirects. */
  status: number;
  /** The final address, after redirects. */
  url: string;
  redirected: boolean;
  contentLength: number | null;
  contentType: string | null;
}

export type WebCheck = (url: string) => Promise<WebAnswer>;

const TIMEOUT_MS = 10_000;
const USER_AGENT = 'baack-tools link check';

async function request(url: string, method: 'HEAD' | 'GET'): Promise<Response> {
  return fetch(url, { method, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': USER_AGENT } });
}

/** The real check: HEAD, then GET when HEAD is refused (405, 501, or a 403 some servers give HEAD alone). */
export const fetchCheck: WebCheck = async (url) => {
  let response = await request(url, 'HEAD');
  if ([403, 405, 501].includes(response.status)) {
    response = await request(url, 'GET');
    await response.body?.cancel().catch(() => undefined);
  }
  const length = response.headers.get('content-length');
  return {
    status: response.status,
    url: response.url || url,
    redirected: response.redirected,
    contentLength: length !== null && /^\d+$/.test(length) ? Number(length) : null,
    contentType: response.headers.get('content-type'),
  };
};

let check: WebCheck = fetchCheck;
let paceMs = 500;

/** Tests give a fake check and no pause; called with nothing, puts back the real one. */
export function setWebCheck(fake?: WebCheck, pause = 0): void {
  check = fake ?? fetchCheck;
  paceMs = fake ? pause : 500;
}

/** Checks each address once, in turn, with a pause between: an answer, or why it couldn't be reached. */
export async function checkAll(urls: string[]): Promise<Map<string, WebAnswer | { error: string }>> {
  const answers = new Map<string, WebAnswer | { error: string }>();
  for (const [index, url] of urls.entries()) {
    if (index > 0 && paceMs > 0) await new Promise((resolve) => setTimeout(resolve, paceMs));
    try {
      answers.set(url, await check(url));
    } catch (error) {
      const cause = error instanceof Error ? (error.name === 'TimeoutError' ? 'timed out' : ((error.cause as Error | undefined)?.message ?? error.message)) : String(error);
      answers.set(url, { error: cause });
    }
  }
  return answers;
}
