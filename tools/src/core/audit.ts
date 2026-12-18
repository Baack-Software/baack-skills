/**
 * The write log (safety rule 10): every write is appended to `<logDir>/baack-<date>.jsonl`, with the tool, its
 * planId, the endpoint and URN, and the content before and after, so a run can be reviewed or undone. Failed writes are
 * logged too. The token is never written: it isn't in anything this log is given.
 */

import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export interface AuditEntry {
  tool: string;
  planId: string;
  action: 'create-entity' | 'create' | 'update' | 'publish' | 'upload';
  endpoint: string;
  /** The record written: the item or entity URN (for a create, the URN it got). */
  urn?: string | undefined;
  /** `kind name:sortOrder`, for an item. */
  key?: string | undefined;
  before?: unknown;
  after?: unknown;
  error?: string;
}

export interface Audit {
  write(entry: AuditEntry): Promise<void>;
}

export class FileAudit implements Audit {
  private readonly dir: string;
  private readonly apiUrl: string;
  private readonly now: () => Date;

  constructor(dir: string, apiUrl: string, now: () => Date = () => new Date()) {
    this.dir = dir;
    this.apiUrl = apiUrl;
    this.now = now;
  }

  /** The file today's writes go to. */
  path(): string {
    return join(this.dir, `baack-${this.now().toISOString().slice(0, 10)}.jsonl`);
  }

  async write(entry: AuditEntry): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const line = JSON.stringify({ time: this.now().toISOString(), apiUrl: this.apiUrl, ...entry });
    await appendFile(this.path(), line + '\n', 'utf8');
  }
}

/** An audit that keeps entries in memory, for tests. */
export class MemoryAudit implements Audit {
  readonly entries: AuditEntry[] = [];
  async write(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

/** Makes a write and logs it, with what it answered or why it failed. */
export async function recorded<T>(
  audit: Audit,
  entry: Omit<AuditEntry, 'after' | 'error'>,
  write: () => Promise<T>,
  urnOf: (result: T) => string | undefined = (result) => (result as { urn?: string } | undefined)?.urn,
): Promise<T> {
  try {
    const result = await write();
    await audit.write({ ...entry, urn: entry.urn ?? urnOf(result), after: result });
    return result;
  } catch (error) {
    await audit.write({ ...entry, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}
