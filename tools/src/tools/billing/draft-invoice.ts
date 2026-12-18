/**
 * `baack billing draft-invoice`: a new invoice in DRAFT status, from lines given with --input or from a won deal
 * (one line: the deal's title and value). Plan, then apply: the plan shows the invoice, each line and the totals it
 * expects; apply creates the invoice, then each line, then reads the invoice back and compares its totals.
 *
 * It never sets a status past DRAFT and never sends: a person reviews the draft and sends it in Baack. If apply stops
 * part way, plan again with --invoice <the new draft's URN> and the same lines: only the missing lines are added.
 */

import { BaackMcpError } from '../../core/errors.ts';
import { checked, linkSummary, oneOf, plan, ref, str, toApiTimestamp, write } from '../support.ts';
import type { Tool, ToolContext, Values } from '../types.ts';
import {
  type Deal,
  INVOICE,
  INVOICE_LINE,
  type Invoice,
  type InvoiceLine,
  invoiceSummary,
  LINE_ITEM_TAX,
  lineSummary,
  lineUnits,
  linesOf,
  money,
  readDeal,
  readInvoice,
  TAXABILITY,
  units,
} from './invoices.ts';

interface PlannedLine {
  lineNumber: number;
  description: string;
  quantity: number;
  unitPrice: number;
  taxability: string;
  taxName?: string;
}

interface Args {
  deal: string | null;
  invoice: string | null;
  recipient: { company: string | null; identity: string | null };
  currency: string;
  due: string;
  lineItemTax: string;
  lines: PlannedLine[];
}

const NAME = 'draft-invoice';

export const draftInvoice: Tool = {
  name: NAME,
  area: 'billing',
  summary: 'Draft an invoice (DRAFT status, never sent) from lines or a won deal; reads it back and checks the totals.',
  write: true,
  options: {
    deal: { type: 'string', help: "A won deal to invoice: one line for its title and value, to its first contact company and person." },
    company: { type: 'string', help: 'The company the invoice is for (its URN). Defaults to the deal\'s first contact company.' },
    contact: { type: 'string', help: 'The person the invoice is for (their identity URN). Defaults to the deal\'s first contact.' },
    currency: { type: 'string', help: "Currency code, such as GBP. Defaults to the deal value's currency." },
    due: { type: 'string', help: 'Due date (2026-12-31). Defaults to 30 days from today.' },
    'line-item-tax': { type: 'string', help: `How line prices treat tax: ${LINE_ITEM_TAX.join(', ')}. Defaults to EXCLUSIVE for a deal.` },
    invoice: { type: 'string', help: 'Continue a draft this tool created that stopped part way: adds only the lines it is missing.' },
  },
  async run(ctx, values, apply) {
    const made = await makePlan(ctx, values);
    if (!apply) return made.plan;
    checked(made.plan, apply);
    return applyPlan(ctx, made.plan.planId, made.args, made.existing);
  },
};

async function makePlan(ctx: ToolContext, values: Values) {
  const blocked: string[] = [];
  const warnings: string[] = [
    'This makes a draft only. Nothing is sent: a person reviews the invoice in Baack, then issues and sends it.',
  ];
  const dealUrn = str(ctx, values, 'deal') ?? null;
  const invoiceUrn = str(ctx, values, 'invoice') ?? null;

  let deal: Deal | undefined;
  if (dealUrn) {
    deal = await readDeal(ctx, dealUrn);
    if (deal.outcome !== 'WON') blocked.push(`The deal "${deal.title ?? deal.urn}" is ${deal.outcome ?? 'not marked'}, not WON: only a won deal is invoiced.`);
    if (deal.invoices?.length) {
      warnings.push(`The deal already has ${deal.invoices.length} invoice(s): ${deal.invoices.map((invoice) => invoice.urn).join(', ')}. Check this isn't a second invoice for the same work.`);
    }
    warnings.push("The API has no field that links an invoice to a deal, so a person links this draft to the deal in Baack if they want it shown there.");
  }

  const lineItemTax =
    oneOf(ctx, values, 'line-item-tax', LINE_ITEM_TAX) ?? (deal ? 'EXCLUSIVE' : undefined);
  if (!lineItemTax) throw new BaackMcpError('MISSING_ARGUMENT', `Give lineItemTax in --input (or --line-item-tax): ${LINE_ITEM_TAX.join(', ')}.`);
  if (deal && str(ctx, values, 'line-item-tax') === undefined) {
    warnings.push("Line prices are taken as excluding tax (EXCLUSIVE): check that's right for this deal.");
  }

  const currency = (str(ctx, values, 'currency') ?? deal?.targetValue?.currencyCode ?? '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the currency code, such as --currency GBP.');
  if (deal?.targetValue?.currencyCode && deal.targetValue.currencyCode !== currency) {
    blocked.push(`The deal's value is in ${deal.targetValue.currencyCode}, not ${currency}.`);
  }

  const dueText = str(ctx, values, 'due') ?? (typeof ctx.input['dueDate'] === 'string' ? ctx.input['dueDate'] : undefined);
  const due = toApiTimestamp(dueText ?? new Date(ctx.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10), 'due');
  if (!dueText) warnings.push(`No due date was given: it is ${due.slice(0, 10)}, 30 days from today.`);

  let lines = linesFromInput(ctx.input['lines']);
  if (!lines.length && deal) {
    const value = units(deal.targetValue);
    if (value === undefined || value <= 0) blocked.push(`The deal "${deal.title ?? deal.urn}" has no value to invoice: give the lines with --input.`);
    lines = [{ lineNumber: 1, description: deal.title ?? 'Deal', quantity: 1, unitPrice: (value ?? 0) / 100, taxability: lineItemTax === 'NO_TAX' ? 'NOT_APPLICABLE' : 'TAXABLE' }];
  }
  if (!lines.length) throw new BaackMcpError('MISSING_ARGUMENT', 'Give the lines in --input ({ "lines": [{ "description", "quantity", "unitPrice", "taxability" }] }) or a won --deal.');

  const company = str(ctx, values, 'company') ?? deal?.contactCompanies?.[0]?.urn ?? null;
  const identity = str(ctx, values, 'contact') ?? deal?.contactIdentities?.[0]?.urn ?? null;
  if (!company && !identity) blocked.push('The invoice needs someone to go to: give --company or --contact, or a deal with a contact.');

  const args: Args = { deal: dealUrn, invoice: invoiceUrn, recipient: { company, identity }, currency, due, lineItemTax, lines };

  // Continuing a draft: only the lines it hasn't got.
  let existing: { invoice: Invoice; lines: InvoiceLine[] } | undefined;
  if (invoiceUrn) {
    const invoice = await readInvoice(ctx, invoiceUrn);
    existing = { invoice, lines: await linesOf(ctx, invoice) };
    if (invoice.status !== 'DRAFT') blocked.push(`Invoice ${invoiceUrn} is ${invoice.status ?? 'not a draft'}: only a DRAFT is added to.`);
    if (invoice.currencyCode && invoice.currencyCode !== currency) blocked.push(`Invoice ${invoiceUrn} is in ${invoice.currencyCode}, not ${currency}.`);
  }
  const toAdd = lines.filter((line) => !existing?.lines.some((have) => sameLine(have, line)));

  const linesSum = lines.reduce((sum, line) => sum + lineUnits(line), 0);
  const expected = {
    linesAddUpTo: money(linesSum, currency),
    total: lineItemTax === 'EXCLUSIVE' ? null : money(linesSum, currency),
    note:
      lineItemTax === 'EXCLUSIVE'
        ? 'Prices exclude tax: the total is the lines plus the tax Baack works out from each line.'
        : lineItemTax === 'INCLUSIVE'
          ? 'Prices include tax: the total is what the lines add up to.'
          : 'No tax: the total is what the lines add up to.',
  };

  const invoiceBody = invoiceUrn ? null : newInvoiceBody(await ctx.company(), args);
  const changes = {
    invoice: invoiceUrn
      ? { action: 'keep', urn: invoiceUrn, status: existing?.invoice.status ?? null }
      : { action: 'create', status: 'DRAFT', before: null, after: invoiceBody },
    recipient: {
      company: company ? (linkSummary(deal?.contactCompanies?.find((c) => c.urn === company)) ?? { urn: company }) : null,
      identity: identity ? (linkSummary(deal?.contactIdentities?.find((i) => i.urn === identity)) ?? { urn: identity }) : null,
    },
    lines: lines.map((line) => ({ ...line, price: money(lineUnits(line), currency), action: toAdd.includes(line) ? 'create' : 'already there' })),
    expected,
  };
  const state = {
    deal: deal ? { outcome: deal.outcome ?? null, value: deal.targetValue ?? null, invoices: (deal.invoices ?? []).map((invoice) => invoice.urn) } : null,
    invoice: existing ? { status: existing.invoice.status ?? null, lines: existing.lines.map((line) => [line.lineNumber, line.description, line.quantity, line.unitPrice]) } : null,
  };
  const made = plan(ctx, NAME, args, changes, state, { blocked, warnings });
  return { plan: made, args, existing };
}

async function applyPlan(ctx: ToolContext, planId: string, args: Args, existing: { invoice: Invoice; lines: InvoiceLine[] } | undefined) {
  let invoiceUrn = args.invoice;
  if (!invoiceUrn) {
    const owner = await ctx.company();
    const created = await write(ctx, { tool: NAME, planId, action: 'create', endpoint: INVOICE }, () =>
      ctx.client.create<Invoice>(INVOICE, newInvoiceBody(owner, args)),
    );
    if (!created?.urn) throw new BaackMcpError('CREATE_FAILED', 'Baack created the invoice without answering its URN: look for the new draft in Baack before trying again.');
    invoiceUrn = created.urn;
  }

  const toAdd = args.lines.filter((line) => !existing?.lines.some((have) => sameLine(have, line)));
  const createdLines: InvoiceLine[] = [];
  for (const line of toAdd) {
    try {
      createdLines.push(
        await write(ctx, { tool: NAME, planId, action: 'create', endpoint: INVOICE_LINE }, () =>
          ctx.client.create<InvoiceLine>(INVOICE_LINE, { paymentInvoice: ref(invoiceUrn!), ...line }),
        ),
      );
    } catch (error) {
      throw new BaackMcpError(
        'APPLY_INCOMPLETE',
        `The draft invoice ${invoiceUrn} has ${createdLines.length} of the ${toAdd.length} new line(s). Plan again with --invoice ${invoiceUrn} and the same lines to add the rest.`,
        { invoice: invoiceUrn, error: error instanceof Error ? error.message : String(error) },
      );
    }
  }

  // Read it back and compare.
  const after = await readInvoice(ctx, invoiceUrn);
  let lines = await linesOf(ctx, after);
  if (!lines.length) lines = [...(existing?.lines ?? []), ...createdLines];
  const checks: string[] = [];
  if (after.status && after.status !== 'DRAFT') checks.push(`The invoice reads back as ${after.status}, not DRAFT: check it in Baack.`);
  for (const line of args.lines) {
    if (!lines.some((have) => sameLine(have, line))) checks.push(`Line ${line.lineNumber} ("${line.description}") isn't on the invoice read back.`);
  }
  const linesSum = args.lines.reduce((sum, line) => sum + lineUnits(line), 0);
  const compareTo = args.lineItemTax === 'EXCLUSIVE' ? { name: 'subtotal', value: units(after.subTotal) } : { name: 'total', value: units(after.total) };
  if (compareTo.value === undefined) {
    checks.push(`Baack gave no ${compareTo.name} yet: check it shows ${money(linesSum, args.currency).formatted} when you review the draft.`);
  } else if (compareTo.value !== linesSum) {
    checks.push(`Baack's ${compareTo.name} is ${money(compareTo.value, args.currency).formatted}, but the lines add up to ${money(linesSum, args.currency).formatted}: check the draft before sending it.`);
  }

  return {
    mode: 'applied',
    planId,
    invoice: invoiceSummary(after, ctx.now()),
    linesAdded: createdLines.length,
    lines: lines.map(lineSummary),
    totals: {
      linesAddUpTo: money(linesSum, args.currency),
      subTotal: units(after.subTotal) === undefined ? null : money(units(after.subTotal)!, args.currency),
      tax: units(after.tax) === undefined ? null : money(units(after.tax)!, args.currency),
      total: units(after.total) === undefined ? null : money(units(after.total)!, args.currency),
    },
    checks,
    next: 'The invoice is a draft. A person reviews it in Baack, then issues and sends it: these tools never send.',
  };
}

function newInvoiceBody(owner: string, args: Args): Record<string, unknown> {
  const recipient: Record<string, unknown> = {};
  if (args.recipient.company) recipient['company'] = ref(args.recipient.company);
  if (args.recipient.identity) recipient['identity'] = ref(args.recipient.identity);
  return {
    owner: ref(owner),
    status: 'DRAFT',
    currencyCode: args.currency,
    lineItemTax: args.lineItemTax,
    dueTimestamp: args.due,
    recipient,
  };
}

function sameLine(have: InvoiceLine, want: PlannedLine): boolean {
  return have.lineNumber === want.lineNumber && (have.description ?? '') === want.description;
}

function linesFromInput(value: unknown): PlannedLine[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new BaackMcpError('BAD_ARGUMENT', 'lines in --input is a list of { description, quantity, unitPrice, taxability, taxName? }.');
  return value.map((raw, index) => {
    const line = (raw ?? {}) as Record<string, unknown>;
    const where = `Line ${index + 1}`;
    const description = typeof line['description'] === 'string' ? line['description'].trim() : '';
    if (!description) throw new BaackMcpError('BAD_ARGUMENT', `${where} needs a description.`);
    const quantity = Number(line['quantity'] ?? 1);
    if (!Number.isFinite(quantity) || quantity <= 0) throw new BaackMcpError('BAD_ARGUMENT', `${where}: quantity is a number above 0.`);
    const unitPrice = Number(line['unitPrice']);
    if (line['unitPrice'] === undefined || !Number.isFinite(unitPrice)) throw new BaackMcpError('BAD_ARGUMENT', `${where}: unitPrice is a number, such as 1200.50.`);
    const taxability = pickTaxability(line['taxability'], where);
    const taxName = typeof line['taxName'] === 'string' && line['taxName'] ? line['taxName'] : undefined;
    return { lineNumber: index + 1, description, quantity, unitPrice, taxability, ...(taxName ? { taxName } : {}) };
  });
}

function pickTaxability(value: unknown, where: string): string {
  const found = typeof value === 'string' ? TAXABILITY.find((option) => option.toLowerCase() === value.toLowerCase()) : undefined;
  if (!found) throw new BaackMcpError('BAD_ARGUMENT', `${where}: taxability is one of ${TAXABILITY.join(', ')}.`);
  return found;
}
