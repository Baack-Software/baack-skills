import { Endpoint, isBaackApiError } from '@baack-software/baack-ts-client';

/**
 * A failure the caller can act on, with a message meant for them (and the assistant) to read. Core functions throw
 * these for refusals of their own, such as an entity view answering with another language.
 */
export class BaackMcpError extends Error {
  override name = 'BaackMcpError';
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/** The answer to give for any failure: a code and a message, without request headers (so without the token). */
export function describeError(error: unknown): { code: string; message: string; details?: Record<string, unknown> } {
  if (error instanceof BaackMcpError) {
    return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  if (isBaackApiError(error)) {
    const detail = error.apiError?.detail ?? error.detail;
    const where = requestOf(error.method, error.url);
    if (error.status === 404) {
      return {
        code: 'NOT_FOUND',
        message:
          `Not found: ${where}. The API also answers 404 when the token lacks the permission it needs, ` +
          'or when there is no token and the content is not published.',
      };
    }
    if (error.status === 401 || error.status === 403) {
      return { code: 'NOT_AUTHORISED', message: `Not authorised: ${where}. Check BAACK_API_TOKEN.` };
    }
    const code = error.apiError?.apiCode ?? `HTTP_${error.status}`;
    const kind = error.isInvalidRequest ? 'invalid request' : error.isRetryable ? 'try again later' : 'refused';
    return {
      code,
      message: `The API answered ${error.status} (${kind}) to ${where}${detail ? `: ${detail}` : ''}.`,
      ...(error.heldUntil ? { details: { heldUntil: new Date(error.heldUntil).toISOString() } } : {}),
    };
  }
  if (error instanceof Error) {
    return { code: 'ERROR', message: error.message };
  }
  return { code: 'ERROR', message: String(error) };
}

/** The client's endpoints, longest path first, so a path finds its own endpoint before a shorter one it starts with. */
const ENDPOINTS = Object.entries(Endpoint as Record<string, string>).sort(([, a], [, b]) => b.length - a.length);

/**
 * A request as the client library names it: the method, the endpoint's name (ENTITY_VIEW), and what follows it, such
 * as a URN or a path, with any query. A path no endpoint matches is given as it is.
 */
export function requestOf(method: string, url: string): string {
  let path: string;
  let query = '';
  try {
    const parsed = new URL(url);
    path = parsed.pathname;
    query = parsed.search;
  } catch {
    return `${method} ${url}`;
  }
  const match = ENDPOINTS.find(([, prefix]) => path === prefix || path === prefix.replace(/\/$/, '') || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`));
  if (!match) return `${method} ${path}${query}`;
  const [name, prefix] = match;
  const rest = decodeURIComponent(path.slice(prefix.length).replace(/^\//, ''));
  return [method, name, rest, query].filter(Boolean).join(' ');
}
