/**
 * The Baack client the server uses: the API client from @baack-software/baack-ts-client, paced under the API's rate
 * limit (10 requests a second) and retrying what is safe to retry. Reads ride out a 429, a 5xx or a dropped
 * connection; writes only a 429, which the API refuses before doing anything, since a create retried after a 5xx could
 * be made twice. The client's own failure guard is off: it would fail these retries at once.
 */

import { BaackClient, isBaackApiError, type QueryParams } from '@baack-software/baack-ts-client';

export interface BaackApiOptions {
  baseUrl: string;
  token?: string | undefined;
  /** The least time between two requests starting. Default 110ms, under 10 a second. */
  minIntervalMs?: number;
  /** The waits before each retry. Default 0.5, 2 and 5 seconds. */
  retryDelaysMs?: number[];
}

export class BaackApi extends BaackClient {
  private readonly minIntervalMs: number;
  private readonly retryDelaysMs: number[];
  private nextStart = 0;

  constructor(options: BaackApiOptions) {
    super({
      baseUrl: options.baseUrl,
      headers: options.token ? { Authorization: `Bearer ${options.token}` } : {},
      failureGuard: false,
    });
    this.minIntervalMs = options.minIntervalMs ?? 110;
    this.retryDelaysMs = options.retryDelaysMs ?? [500, 2_000, 5_000];
  }

  override read<T>(endpoint: string, urn: string, params?: QueryParams, headers?: Record<string, string>): Promise<T> {
    return this.paced(false, () => super.read<T>(endpoint, urn, params, headers));
  }

  override create<T>(endpoint: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return this.paced(true, () => super.create<T>(endpoint, body, headers));
  }

  override update<T>(endpoint: string, urn: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return this.paced(true, () => super.update<T>(endpoint, urn, body, headers));
  }

  override upload<T>(endpoint: string, form: FormData): Promise<T> {
    return this.paced(true, () => super.upload<T>(endpoint, form));
  }

  /** This server makes no deletes (safety rule 11). */
  override delete<T = undefined>(): Promise<T> {
    return Promise.reject(new Error('The Baack tools make no deletes.'));
  }

  private async paced<T>(write: boolean, request: () => Promise<T>): Promise<T> {
    for (const delay of this.retryDelaysMs) {
      await this.slot();
      try {
        return await request();
      } catch (error) {
        if (!retryable(error, write)) throw error;
        const retryAfter = isBaackApiError(error) ? (error.retryAfterMs ?? 0) : 0;
        await sleep(Math.max(delay, retryAfter));
      }
    }
    await this.slot();
    return request();
  }

  /** Waits for this request's turn, so requests start at least `minIntervalMs` apart. */
  private async slot(): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const now = Date.now();
    const start = Math.max(now, this.nextStart);
    this.nextStart = start + this.minIntervalMs;
    if (start > now) await sleep(start - now);
  }
}

function retryable(error: unknown, write: boolean): boolean {
  if (isBaackApiError(error)) return error.status === 429 || (!write && error.status >= 500);
  return !write && error instanceof TypeError; // fetch's network failure
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs `task` over `items`, at most `limit` at once, keeping their order. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
