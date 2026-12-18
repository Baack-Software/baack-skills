/**
 * `baack billing list-invoices`: the company's invoices, each with its number, who it's for, total, paid, what's owed,
 * due date and days overdue, and what's owed in all, by currency. Reads only.
 */

import { flag, int, nameLinks, oneOf, str, timestamp } from '../support.ts';
import { linkMatches } from '../crm/common.ts';
import type { Tool } from '../types.ts';
import {
  allInvoices,
  currencyOf,
  daysOverdue,
  type Invoice,
  INVOICE_LINKS,
  INVOICE_STATUSES,
  invoiceSummary,
  isOverdue,
  money,
  owedUnits,
  parseApiDate,
  readDeal,
} from './invoices.ts';

export const listInvoices: Tool = {
  name: 'list-invoices',
  area: 'billing',
  summary: "List invoices with what's paid, what's owed and how late: by status, company, deal or overdue.",
  write: false,
  options: {
    status: { type: 'string', help: `Only invoices in this status: ${INVOICE_STATUSES.join(', ')}.` },
    company: { type: 'string', help: 'Only invoices for this company or person (a URN, or part of the name), as recipient or remitter.' },
    deal: { type: 'string', help: "Only the invoices on this deal (the deal's URN)." },
    overdue: { type: 'boolean', help: 'Only invoices past their due date and not fully paid (drafts and voided ones are left out).' },
    since: { type: 'string', help: 'Only invoices issued (or, if not issued, last changed) on or after this date.' },
    limit: { type: 'string', help: 'At most this many invoices (default 100).' },
  },
  async run(ctx, values) {
    const status = oneOf(ctx, values, 'status', INVOICE_STATUSES);
    const company = str(ctx, values, 'company');
    const dealUrn = str(ctx, values, 'deal');
    const overdue = flag(ctx, values, 'overdue');
    const since = timestamp(ctx, values, 'since');
    const limit = int(ctx, values, 'limit') ?? 100;
    const now = ctx.now();

    let invoices = await allInvoices(ctx);
    let deal: { urn: string; title: string | null } | undefined;
    if (dealUrn) {
      const found = await readDeal(ctx, dealUrn);
      deal = { urn: found.urn, title: found.title ?? null };
      const onDeal = new Set((found.invoices ?? []).map((invoice) => invoice.urn));
      invoices = invoices.filter((invoice) => onDeal.has(invoice.urn));
    }
    if (status) invoices = invoices.filter((invoice) => invoice.status === status);
    if (company) {
      // Links carry a URN only: name the parties before matching one by name.
      await nameLinks(ctx, invoices, INVOICE_LINKS);
      invoices = invoices.filter((invoice) => isFor(invoice, company));
    }
    if (overdue) invoices = invoices.filter((invoice) => isOverdue(invoice, now));
    if (since) {
      const from = parseApiDate(since);
      invoices = invoices.filter((invoice) => {
        const when = invoice.issuedTimestamp ?? invoice.updatedTimestamp ?? invoice.createdTimestamp;
        return when ? parseApiDate(when) >= from : false;
      });
    }
    invoices.sort(
      overdue
        ? (a, b) => daysOverdue(b, now) - daysOverdue(a, now)
        : (a, b) => (b.issuedTimestamp ?? b.updatedTimestamp ?? '').localeCompare(a.issuedTimestamp ?? a.updatedTimestamp ?? ''),
    );

    const owed: Record<string, number> = {};
    const overdueOwed: Record<string, number> = {};
    for (const invoice of invoices) {
      const currency = currencyOf(invoice);
      if (!currency || invoice.status === 'DRAFT' || invoice.status === 'VOIDED') continue;
      owed[currency] = (owed[currency] ?? 0) + owedUnits(invoice);
      if (isOverdue(invoice, now)) overdueOwed[currency] = (overdueOwed[currency] ?? 0) + owedUnits(invoice);
    }

    const shown = invoices.slice(0, limit);
    await nameLinks(ctx, shown, INVOICE_LINKS);
    return {
      ...(deal ? { deal } : {}),
      count: invoices.length,
      shown: Math.min(invoices.length, limit),
      owed: Object.entries(owed).map(([currency, value]) => money(value, currency)),
      overdueOwed: Object.entries(overdueOwed).map(([currency, value]) => money(value, currency)),
      invoices: shown.map((invoice) => invoiceSummary(invoice, now)),
    };
  },
};

function isFor(invoice: Invoice, wanted: string): boolean {
  return [invoice.recipient?.company, invoice.recipient?.identity, invoice.remitter?.company, invoice.remitter?.identity].some((party) =>
    linkMatches(party, wanted),
  );
}
