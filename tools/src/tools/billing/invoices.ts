/**
 * What the billing tools share: the invoice endpoints, reading an invoice with its lines and remittances, and the
 * summaries the tools answer with. Money in the API is `{ currencyCode, unitValue }` in the smallest unit (pence);
 * a line's `unitPrice` and `quantity` are plain numbers, read here as major units (pounds), which is unconfirmed.
 */

import type { IncludeScope } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { identitySummary, linkSummary, moneySummary, recordsOf } from '../support.ts';
import type { ToolContext } from '../types.ts';

export const INVOICE = '/n/v1/paymentinvoice/';
export const INVOICE_LINE = '/n/v1/invoiceline/';
export const INVOICE_REMITTANCE = '/n/v1/invoiceremittance/';
export const DEAL = '/n/v1/deal/';
export const INVOICE_SCOPE = 'PAYMENT_INVOICE' as IncludeScope;

export const INVOICE_STATUSES = ['DRAFT', 'IN_REVIEW', 'AUTHORISED', 'PENDING', 'VOIDED', 'PAID', 'REFUNDED'] as const;
export const LINE_ITEM_TAX = ['EXCLUSIVE', 'INCLUSIVE', 'NO_TAX'] as const;
export const TAXABILITY = ['TAXABLE', 'NON_TAXABLE', 'TAX_EXEMPT', 'PARTIALLY_TAXABLE', 'NOT_APPLICABLE'] as const;
/** Statuses where nothing is owed: a draft hasn't been sent, a voided, paid or refunded invoice is closed. */
const NOT_OWED = new Set(['DRAFT', 'IN_REVIEW', 'VOIDED', 'PAID', 'REFUNDED']);

export interface Money {
  currencyCode?: string;
  unitValue?: number;
  formattedValue?: string | null;
}

export interface Party {
  company?: { urn?: string; name?: string | null } | null;
  identity?: { urn?: string; label?: string | null } | null;
}

export interface InvoiceLine {
  urn?: string;
  lineNumber?: number;
  description?: string;
  quantity?: number;
  unitPrice?: number;
  taxability?: string;
  taxName?: string;
  price?: Money | null;
  tax?: Money | null;
  paymentInvoice?: { urn: string };
}

export interface Remittance {
  urn?: string;
  reference?: string;
  receivedTimestamp?: string;
  remittanceDirection?: 'PAYMENT' | 'REFUND' | string;
  remittanceStatus?: 'RECEIVED' | 'FAILED' | 'REVERSED' | string;
  remittanceMethod?: string;
  value?: Money | null;
}

export interface Invoice {
  urn: string;
  status?: string;
  currencyCode?: string;
  lineItemTax?: string;
  identifiers?: { domain?: string; token?: string }[] | null;
  recipient?: Party | null;
  remitter?: Party | null;
  subTotal?: Money | null;
  tax?: Money | null;
  discount?: Money | null;
  total?: Money | null;
  paid?: Money | null;
  refunded?: Money | null;
  issuedTimestamp?: string | null;
  dueTimestamp?: string | null;
  fullyPaidTimestamp?: string | null;
  updatedTimestamp?: string | null;
  createdTimestamp?: string | null;
  lines?: InvoiceLine[] | null;
  remittances?: Remittance[] | null;
}

export interface Deal {
  urn: string;
  title?: string;
  outcome?: string;
  targetValue?: Money | null;
  contactCompanies?: { urn: string; name?: string | null }[] | null;
  contactIdentities?: { urn: string; label?: string | null }[] | null;
  invoices?: { urn: string }[] | null;
}

/** The links on an invoice that `nameLinks` names. */
export const INVOICE_LINKS = {
  'recipient.company': 'company',
  'recipient.identity': 'identity',
  'remitter.company': 'company',
  'remitter.identity': 'identity',
} as const;

export async function allInvoices(ctx: ToolContext): Promise<Invoice[]> {
  return recordsOf<Invoice>(ctx, INVOICE_SCOPE, INVOICE);
}

export async function readInvoice(ctx: ToolContext, urn: string): Promise<Invoice> {
  try {
    return await ctx.client.read<Invoice>(INVOICE, urn);
  } catch (error) {
    if ((error as { status?: number }).status === 404) {
      throw new BaackMcpError('INVOICE_NOT_FOUND', `No invoice ${urn}: list them with baack billing list-invoices.`);
    }
    throw error;
  }
}

export async function readDeal(ctx: ToolContext, urn: string): Promise<Deal> {
  try {
    return await ctx.client.read<Deal>(DEAL, urn);
  } catch (error) {
    if ((error as { status?: number }).status === 404) {
      throw new BaackMcpError('DEAL_NOT_FOUND', `No deal ${urn}: find it with baack crm list-deals.`);
    }
    throw error;
  }
}

/** An invoice's lines: as the invoice gives them, each read in full when the invoice gives only a reference. */
export async function linesOf(ctx: ToolContext, invoice: Invoice): Promise<InvoiceLine[]> {
  const lines: InvoiceLine[] = [];
  for (const line of invoice.lines ?? []) {
    if (line.urn && Object.keys(line).length <= 2) lines.push(await ctx.client.read<InvoiceLine>(INVOICE_LINE, line.urn));
    else lines.push(line);
  }
  return lines.sort((a, b) => (a.lineNumber ?? 0) - (b.lineNumber ?? 0));
}

export async function remittancesOf(ctx: ToolContext, invoice: Invoice): Promise<Remittance[]> {
  const remittances: Remittance[] = [];
  for (const remittance of invoice.remittances ?? []) {
    if (remittance.urn && Object.keys(remittance).length <= 2) remittances.push(await ctx.client.read<Remittance>(INVOICE_REMITTANCE, remittance.urn));
    else remittances.push(remittance);
  }
  return remittances;
}

// --- sums ------------------------------------------------------------------------------------------------------------

/** Smallest units, or undefined. */
export function units(money: Money | null | undefined): number | undefined {
  return money && typeof money.unitValue === 'number' ? money.unitValue : undefined;
}

export function money(unitValue: number, currency: string): { currency: string; value: number; formatted: string } {
  return { currency, value: unitValue / 100, formatted: `${(unitValue / 100).toFixed(2)} ${currency}` };
}

/** A line's price in smallest units: its price if Baack gave one, else quantity times unit price. */
export function lineUnits(line: InvoiceLine): number {
  return units(line.price) ?? Math.round((line.quantity ?? 1) * (line.unitPrice ?? 0) * 100);
}

/** Received payments less received refunds, in smallest units; failed and reversed remittances don't count. */
export function remittedUnits(remittances: Remittance[]): number {
  let sum = 0;
  for (const remittance of remittances) {
    if (remittance.remittanceStatus && remittance.remittanceStatus !== 'RECEIVED') continue;
    const value = units(remittance.value) ?? 0;
    sum += remittance.remittanceDirection === 'REFUND' ? -value : value;
  }
  return sum;
}

export function currencyOf(invoice: Invoice): string {
  return invoice.currencyCode ?? invoice.total?.currencyCode ?? invoice.subTotal?.currencyCode ?? '';
}

/**
 * What's been paid, in smallest units: the invoice's own `paid` or what its received remittances add up to, whichever
 * is more. The API was seen answering `paid` of 0 on invoices paid in full by a recorded remittance (December 2026).
 */
export function paidUnits(invoice: Invoice): number {
  return Math.max(units(invoice.paid) ?? 0, remittedUnits(invoice.remittances ?? []));
}

export function owedUnits(invoice: Invoice): number {
  const total = units(invoice.total);
  if (total === undefined) return 0;
  return Math.max(0, total - paidUnits(invoice));
}

export function isOverdue(invoice: Invoice, now: Date): boolean {
  if (!invoice.dueTimestamp || invoice.fullyPaidTimestamp) return false;
  if (invoice.status && NOT_OWED.has(invoice.status)) return false;
  if (owedUnits(invoice) <= 0 && units(invoice.total) !== undefined) return false;
  return parseApiDate(invoice.dueTimestamp) < now.getTime();
}

export function daysOverdue(invoice: Invoice, now: Date): number {
  if (!isOverdue(invoice, now)) return 0;
  return Math.floor((now.getTime() - parseApiDate(invoice.dueTimestamp!)) / 86_400_000);
}

/** The API's timestamps are UTC without a zone. */
export function parseApiDate(value: string): number {
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`).getTime();
}

// --- summaries -------------------------------------------------------------------------------------------------------

export function partySummary(party: Party | null | undefined): Record<string, unknown> | null {
  if (!party) return null;
  const company = linkSummary(party.company);
  const identity = party.identity ? identitySummary(party.identity) : null;
  if (!company && !identity) return null;
  return { ...(company ? { company } : {}), ...(identity ? { identity: { urn: identity['urn'], label: identity['label'] } } : {}) };
}

export function invoiceNumber(invoice: Invoice): string | null {
  return invoice.identifiers?.find((identifier) => identifier.token)?.token ?? null;
}

/** An invoice as the list answers it. */
export function invoiceSummary(invoice: Invoice, now: Date): Record<string, unknown> {
  const currency = currencyOf(invoice);
  const overdue = isOverdue(invoice, now);
  return {
    urn: invoice.urn,
    number: invoiceNumber(invoice),
    status: invoice.status ?? null,
    recipient: partySummary(invoice.recipient),
    remitter: partySummary(invoice.remitter),
    total: moneySummary(invoice.total),
    paid: currency ? money(paidUnits(invoice), currency) : moneySummary(invoice.paid),
    owed: currency && units(invoice.total) !== undefined ? money(owedUnits(invoice), currency) : null,
    issued: invoice.issuedTimestamp ?? null,
    due: invoice.dueTimestamp ?? null,
    fullyPaid: invoice.fullyPaidTimestamp ?? null,
    overdue,
    daysOverdue: overdue ? daysOverdue(invoice, now) : 0,
  };
}

export function lineSummary(line: InvoiceLine): Record<string, unknown> {
  return {
    urn: line.urn ?? null,
    lineNumber: line.lineNumber ?? null,
    description: line.description ?? null,
    quantity: line.quantity ?? null,
    unitPrice: line.unitPrice ?? null,
    taxability: line.taxability ?? null,
    taxName: line.taxName ?? null,
    price: moneySummary(line.price),
    tax: moneySummary(line.tax),
  };
}

export function remittanceSummary(remittance: Remittance): Record<string, unknown> {
  return {
    urn: remittance.urn ?? null,
    direction: remittance.remittanceDirection ?? null,
    status: remittance.remittanceStatus ?? null,
    method: remittance.remittanceMethod ?? null,
    value: moneySummary(remittance.value),
    received: remittance.receivedTimestamp ?? null,
    reference: remittance.reference ?? null,
  };
}
