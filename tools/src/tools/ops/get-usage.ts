/**
 * `baack ops get-usage`: the company's storage, CDN traffic, API usage and seats, from the stat endpoints read by the
 * company's URN. Each answers chart data: `{ chartConfig: [...], data: [{ <date key>: '2026-12-01', <series>: 123 }] }`.
 * The row shape isn't documented, so it's read defensively: the date is the first value that reads as a date, every
 * other number is a series. Over the last --days days, each series answers its first and latest value, the change,
 * the total, and the trend (the second half of the days against the first). Reads only.
 */

import { Endpoint, int } from '../support.ts';
import { BaackMcpError } from '../../core/errors.ts';
import type { Tool } from '../types.ts';

const METRICS = [
  { name: 'storage', endpoint: () => Endpoint.STAT_SIZE as string, reads: 'Storage the company uses (a level: read the latest value).' },
  { name: 'cdn', endpoint: () => Endpoint.STAT_CDN_USAGE as string, reads: 'CDN storage and traffic for assets such as images (traffic: read the total).' },
  { name: 'api', endpoint: () => Endpoint.STAT_USAGE as string, reads: 'API calls (a flow: read the total).' },
  { name: 'seats', endpoint: () => Endpoint.STAT_SEATS as string, reads: 'Seats, for the company and its child companies (a level: read the latest value).' },
] as const;

interface SeriesSummary {
  series: string;
  label: string;
  points: number;
  from: string | null;
  to: string | null;
  first: number | null;
  latest: number | null;
  change: number | null;
  changePercent: number | null;
  total: number;
  min: number | null;
  max: number | null;
  trend: 'up' | 'down' | 'flat' | 'unknown';
}

export const getUsage: Tool = {
  name: 'get-usage',
  area: 'ops',
  summary: "The company's storage, CDN traffic, API usage and seats over recent days, with totals and trends.",
  write: false,
  options: {
    days: { type: 'string', help: 'How many days back to summarise (default 30).' },
  },
  async run(ctx, values) {
    const days = int(ctx, values, 'days') ?? 30;
    if (days < 1) throw new BaackMcpError('BAD_ARGUMENT', '--days is 1 or more.');
    const company = await ctx.company();
    const now = ctx.now();
    const since = new Date(now.getTime() - days * 86_400_000);
    const usage: Record<string, unknown> = {};
    const notes: string[] = [];
    for (const metric of METRICS) {
      try {
        const answer = await ctx.client.read<unknown>(metric.endpoint(), company);
        const summary = summarise(answer, since, now);
        usage[metric.name] = { reads: metric.reads, ...summary };
        if (!summary.series.length) notes.push(`${metric.name}: no data in the last ${days} days.`);
      } catch (error) {
        const status = (error as { status?: number }).status;
        usage[metric.name] = { reads: metric.reads, error: status === 404 ? 'Not available for this company or token (404).' : error instanceof Error ? error.message : String(error) };
        notes.push(`${metric.name}: couldn't be read.`);
      }
    }
    return { company, days, from: since.toISOString().slice(0, 10), to: now.toISOString().slice(0, 10), usage, notes };
  },
};

/** One stat endpoint's answer, summarised per series over the window. Exported for tests. */
export function summarise(answer: unknown, since: Date, now: Date): { series: SeriesSummary[]; rows: number; undated: number } {
  const body = (answer && typeof answer === 'object' ? answer : {}) as { data?: unknown; chartConfig?: unknown };
  const rows = Array.isArray(body.data) ? body.data : Array.isArray(answer) ? answer : [];
  const labels = labelsOf(body.chartConfig);
  const points: { at: number; day: string; values: Record<string, number> }[] = [];
  let undated = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    let at: number | undefined;
    let day = '';
    const numbers: Record<string, number> = {};
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      if (at === undefined && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
        const parsed = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
        if (!Number.isNaN(parsed)) {
          at = parsed;
          day = value.slice(0, 10);
          continue;
        }
      }
      const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : undefined;
      if (number !== undefined && Number.isFinite(number)) numbers[key] = number;
    }
    if (at === undefined) {
      undated += 1;
      continue;
    }
    if (at < since.getTime() - 86_400_000 || at > now.getTime()) continue;
    points.push({ at, day, values: numbers });
  }
  points.sort((a, b) => a.at - b.at);

  const names = [...new Set(points.flatMap((point) => Object.keys(point.values)))];
  const series = names.map((name): SeriesSummary => {
    const seen = points.filter((point) => name in point.values).map((point) => ({ day: point.day, at: point.at, value: point.values[name]! }));
    const values = seen.map((point) => point.value);
    const first = values[0] ?? null;
    const latest = values.at(-1) ?? null;
    const change = first !== null && latest !== null ? latest - first : null;
    const middle = since.getTime() + (now.getTime() - since.getTime()) / 2;
    const early = seen.filter((point) => point.at < middle).map((point) => point.value);
    const late = seen.filter((point) => point.at >= middle).map((point) => point.value);
    return {
      series: name,
      label: labels[name] ?? name,
      points: seen.length,
      from: seen[0]?.day ?? null,
      to: seen.at(-1)?.day ?? null,
      first,
      latest,
      change,
      changePercent: change !== null && first ? round((change / first) * 100) : null,
      total: round(values.reduce((sum, value) => sum + value, 0)),
      min: values.length ? Math.min(...values) : null,
      max: values.length ? Math.max(...values) : null,
      trend: trendOf(average(early), average(late)),
    };
  });
  return { series, rows: rows.length, undated };
}

/** Labels from chartConfig, whatever its shape: entries naming a key (dataKey, key, name) and a label. */
function labelsOf(config: unknown): Record<string, string> {
  const labels: Record<string, string> = {};
  const entries = Array.isArray(config) ? config : config && typeof config === 'object' ? Object.entries(config).map(([key, value]) => ({ key, ...(value as object) })) : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const value = entry as Record<string, unknown>;
    const key = [value['dataKey'], value['key'], value['name']].find((candidate) => typeof candidate === 'string') as string | undefined;
    const label = [value['label'], value['title'], value['name']].find((candidate) => typeof candidate === 'string' && candidate !== key) as string | undefined;
    if (key && label) labels[key] = label;
  }
  return labels;
}

function average(values: number[]): number | undefined {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}

function trendOf(early: number | undefined, late: number | undefined): SeriesSummary['trend'] {
  if (early === undefined || late === undefined) return 'unknown';
  if (early === 0) return late === 0 ? 'flat' : 'up';
  const ratio = (late - early) / Math.abs(early);
  return ratio > 0.05 ? 'up' : ratio < -0.05 ? 'down' : 'flat';
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
