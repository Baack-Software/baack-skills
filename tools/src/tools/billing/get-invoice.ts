/**
 * `baack billing get-invoice`: one invoice with its lines and remittances, and checks that its lines add up to its
 * subtotal and its remittances to what it says is paid. Reads only.
 */

import { nameLinks, need } from '../support.ts';
import type { Tool } from '../types.ts';
import {
  currencyOf,
  INVOICE_LINKS,
  invoiceSummary,
  lineSummary,
  lineUnits,
  linesOf,
  money,
  paidUnits,
  readInvoice,
  remittanceSummary,
  remittancesOf,
  remittedUnits,
  units,
} from './invoices.ts';

export const getInvoice: Tool = {
  name: 'get-invoice',
  area: 'billing',
  summary: 'One invoice with its lines and remittances, and whether they add up.',
  write: false,
  options: {
    invoice: { type: 'string', help: "The invoice's URN (from list-invoices)." },
  },
  async run(ctx, values) {
    const invoice = await readInvoice(ctx, need(ctx, values, 'invoice'));
    const lines = await linesOf(ctx, invoice);
    const remittances = await remittancesOf(ctx, invoice);
    const currency = currencyOf(invoice);
    const checks: string[] = [];

    const linesSum = lines.reduce((sum, line) => sum + lineUnits(line), 0);
    const subTotal = units(invoice.subTotal);
    if (lines.length && subTotal !== undefined && subTotal !== linesSum) {
      checks.push(`The lines add up to ${money(linesSum, currency).formatted} but the subtotal is ${money(subTotal, currency).formatted}.`);
    }
    const remitted = remittedUnits(remittances);
    const paid = units(invoice.paid);
    if (remittances.length && paid !== undefined && paid !== remitted) {
      checks.push(`The received remittances add up to ${money(remitted, currency).formatted} but the invoice says ${money(paid, currency).formatted} is paid.`);
    }
    const total = units(invoice.total);
    if (invoice.fullyPaidTimestamp && total !== undefined && paidUnits(invoice) < total) {
      checks.push('The invoice is marked fully paid, but less than its total has been paid.');
    }

    await nameLinks(ctx, [invoice], INVOICE_LINKS);
    return {
      invoice: {
        ...invoiceSummary(invoice, ctx.now()),
        currency: currency || null,
        lineItemTax: invoice.lineItemTax ?? null,
        subTotal: subTotal === undefined ? null : money(subTotal, currency),
        tax: units(invoice.tax) === undefined ? null : money(units(invoice.tax)!, currency),
        discount: units(invoice.discount) === undefined ? null : money(units(invoice.discount)!, currency),
        refunded: units(invoice.refunded) === undefined ? null : money(units(invoice.refunded)!, currency),
        lines: lines.map(lineSummary),
        remittances: remittances.map(remittanceSummary),
        linesAddUpTo: currency ? money(linesSum, currency) : null,
        remittancesAddUpTo: currency ? money(remitted, currency) : null,
      },
      checks,
    };
  },
};
