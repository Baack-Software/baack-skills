import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BaackMcpError } from '../src/core/errors.ts';
import type { FakeHandler } from '../src/mock-api.ts';
import { FakeBaack } from './fake-baack.ts';
import { realWrites, tool } from './tool-helpers.ts';

const INVOICE = '/n/v1/paymentinvoice/';
const LINE = '/n/v1/invoiceline/';
const DEAL = '/n/v1/deal/';
const refusal = (code: string) => (error: unknown) => error instanceof BaackMcpError && error.code === code;
const gbp = (pounds: number) => ({ currencyCode: 'GBP', unitValue: Math.round(pounds * 100) });

/** As Baack is expected to: an invoice read answers its lines, and totals worked out from them. */
const serverTotals: FakeHandler = (method, url, _body, fake) => {
  if (method !== 'GET' || !url.pathname.startsWith(INVOICE)) return undefined;
  const urn = decodeURIComponent(url.pathname.slice(INVOICE.length));
  const invoice = fake.record(INVOICE, urn);
  if (!invoice) return undefined;
  const lines = fake.recordsAt(LINE).filter((line) => line['paymentInvoice']?.urn === urn);
  if (!lines.length) return structuredClone(invoice);
  const sum = lines.reduce((total, line) => total + Math.round(line['quantity'] * line['unitPrice'] * 100), 0);
  const money = { currencyCode: invoice['currencyCode'], unitValue: sum };
  return { ...structuredClone(invoice), lines, subTotal: money, ...(invoice['lineItemTax'] === 'EXCLUSIVE' ? {} : { total: money }) };
};

function setUp() {
  const fake = new FakeBaack();
  const acme = fake.addRecord('/n/v1/company/', { name: 'Acme Ltd' });
  const globex = fake.addRecord('/n/v1/company/', { name: 'Globex' });
  const late = fake.addRecord(INVOICE, {
    status: 'AUTHORISED',
    currencyCode: 'GBP',
    identifiers: [{ domain: 'invoice', token: 'INV-001' }],
    // As the API answers: a link carries the URN only, so the tools read the name.
    recipient: { company: { urn: acme.urn } },
    total: gbp(1000),
    paid: gbp(400),
    issuedTimestamp: '2026-10-01T09:00:00',
    dueTimestamp: '2026-11-01T17:00:00',
  });
  const paid = fake.addRecord(INVOICE, {
    status: 'PAID',
    currencyCode: 'GBP',
    identifiers: [{ token: 'INV-002' }],
    recipient: { company: { urn: globex.urn } },
    total: gbp(250),
    paid: gbp(250),
    fullyPaidTimestamp: '2026-11-20T10:00:00',
    issuedTimestamp: '2026-11-10T09:00:00',
    dueTimestamp: '2026-11-25T17:00:00',
  });
  const notDue = fake.addRecord(INVOICE, {
    status: 'AUTHORISED',
    currencyCode: 'GBP',
    identifiers: [{ token: 'INV-003' }],
    recipient: { company: { urn: globex.urn } },
    subTotal: gbp(300),
    total: gbp(300),
    paid: gbp(100),
    issuedTimestamp: '2026-12-01T09:00:00',
    dueTimestamp: '2026-12-31T17:00:00',
    lines: [
      { urn: 'urn:invoiceline:a', lineNumber: 1, description: 'Design', quantity: 2, unitPrice: 100, taxability: 'TAXABLE' },
      { urn: 'urn:invoiceline:b', lineNumber: 2, description: 'Hosting', quantity: 1, unitPrice: 50, taxability: 'TAXABLE' },
    ],
    remittances: [
      { urn: 'urn:remittance:a', remittanceDirection: 'PAYMENT', remittanceStatus: 'RECEIVED', value: gbp(100) },
      { urn: 'urn:remittance:b', remittanceDirection: 'PAYMENT', remittanceStatus: 'FAILED', value: gbp(200) },
    ],
  });
  const draft = fake.addRecord(INVOICE, { status: 'DRAFT', currencyCode: 'GBP', total: gbp(900), dueTimestamp: '2026-11-01T17:00:00' });
  const won = fake.addRecord(DEAL, {
    title: 'Website rebuild',
    outcome: 'WON',
    targetValue: gbp(4800),
    contactCompanies: [{ urn: acme.urn, name: 'Acme Ltd' }],
    contactIdentities: [{ urn: 'urn:identity:jo', label: 'Jo Bloggs' }],
    invoices: [{ urn: late.urn }],
  });
  const open = fake.addRecord(DEAL, { title: 'Retainer', outcome: 'OPEN', targetValue: gbp(1000), contactCompanies: [{ urn: globex.urn }] });
  fake.handlers.push(serverTotals);
  return { fake, acme, globex, late, paid, notDue, draft, won, open };
}

describe('billing list-invoices', () => {
  it("lists invoices with what's paid, owed and how late, and totals what's owed", async () => {
    const { fake } = setUp();
    const all = await tool(fake, 'list-invoices');
    assert.equal(all.count, 4);
    assert.deepEqual(all.owed.map((m: any) => m.formatted), ['800.00 GBP'], 'drafts left out of what is owed');
    assert.deepEqual(all.overdueOwed.map((m: any) => m.formatted), ['600.00 GBP']);
    const first = all.invoices.find((i: any) => i.number === 'INV-001');
    assert.equal(first.recipient.company.name, 'Acme Ltd');
    assert.equal(first.owed.formatted, '600.00 GBP');
    assert.equal(first.daysOverdue, 37);
    assert.equal(realWrites(fake).length, 0);
  });

  it('filters by overdue, status, company, deal and since', async () => {
    const { fake, globex, won } = setUp();
    const overdue = await tool(fake, 'list-invoices', { overdue: true });
    assert.deepEqual(overdue.invoices.map((i: any) => i.number), ['INV-001'], 'not paid, not drafts, not yet due');
    assert.deepEqual((await tool(fake, 'list-invoices', { status: 'paid' })).invoices.map((i: any) => i.number), ['INV-002']);
    const forGlobex = await tool(fake, 'list-invoices', { company: globex.urn });
    assert.deepEqual(forGlobex.invoices.map((i: any) => i.number).sort(), ['INV-002', 'INV-003']);
    assert.equal((await tool(fake, 'list-invoices', { company: 'acme' })).count, 1);
    const onDeal = await tool(fake, 'list-invoices', { deal: won.urn });
    assert.equal(onDeal.deal.title, 'Website rebuild');
    assert.deepEqual(onDeal.invoices.map((i: any) => i.number), ['INV-001']);
    assert.deepEqual((await tool(fake, 'list-invoices', { since: '2026-11-05' })).invoices.map((i: any) => i.number), ['INV-003', 'INV-002']);
    await assert.rejects(tool(fake, 'list-invoices', { status: 'SENT' }), refusal('BAD_ARGUMENT'));
  });

  it('counts received remittances when the invoice says nothing is paid', async () => {
    const { fake, acme } = setUp();
    fake.addRecord(INVOICE, {
      status: 'PENDING',
      currencyCode: 'GBP',
      identifiers: [{ token: 'INV-004' }],
      recipient: { company: { urn: acme.urn } },
      total: gbp(80.03),
      paid: gbp(0),
      issuedTimestamp: '2026-08-17T00:00:00',
      dueTimestamp: '2026-08-21T00:00:00',
      remittances: [{ urn: 'urn:remittance:c', remittanceDirection: 'PAYMENT', remittanceStatus: 'RECEIVED', value: gbp(80.03) }],
    });
    const listed = (await tool(fake, 'list-invoices')).invoices.find((i: any) => i.number === 'INV-004');
    assert.equal(listed.paid.formatted, '80.03 GBP');
    assert.equal(listed.owed.formatted, '0.00 GBP');
    assert.equal(listed.overdue, false);
    assert.deepEqual((await tool(fake, 'list-invoices', { overdue: true })).invoices.map((i: any) => i.number), ['INV-001']);
  });
});

describe('billing get-invoice', () => {
  it('answers lines and remittances, and says when they add up', async () => {
    const { fake, notDue } = setUp();
    const got = await tool(fake, 'get-invoice', { invoice: notDue.urn });
    assert.equal(got.invoice.lines.length, 2);
    assert.equal(got.invoice.linesAddUpTo.formatted, '250.00 GBP');
    assert.equal(got.invoice.remittancesAddUpTo.formatted, '100.00 GBP', 'a failed remittance does not count');
    assert.equal(got.checks.length, 1);
    assert.match(got.checks[0], /lines add up to 250.00 GBP but the subtotal is 300.00 GBP/);
    await assert.rejects(tool(fake, 'get-invoice', { invoice: 'urn:paymentinvoice:none' }), refusal('INVOICE_NOT_FOUND'));
    await assert.rejects(tool(fake, 'get-invoice', {}), refusal('MISSING_ARGUMENT'));
  });
});

describe('billing draft-invoice', () => {
  const input = {
    company: 'urn:company:client',
    currency: 'GBP',
    dueDate: '2027-01-08',
    lineItemTax: 'NO_TAX',
    lines: [
      { description: 'Design', quantity: 2, unitPrice: 500, taxability: 'NOT_APPLICABLE' },
      { description: 'Hosting', quantity: 1, unitPrice: 120.5, taxability: 'NOT_APPLICABLE', taxName: 'None' },
    ],
  };

  it('plans without writing, then drafts the invoice and its lines and checks the totals', async () => {
    const { fake } = setUp();
    const plan = await tool(fake, 'draft-invoice', {}, undefined, input);
    assert.equal(plan.mode, 'plan');
    assert.deepEqual(plan.blocked, []);
    assert.equal(plan.expected.total.formatted, '1120.50 GBP');
    assert.equal(plan.invoice.after.status, 'DRAFT');
    assert.equal(plan.lines.length, 2);
    assert.match(plan.warnings.join(' '), /Nothing is sent/);
    assert.equal(realWrites(fake).length, 0);

    const applied = await tool(fake, 'draft-invoice', {}, plan.planId, input);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.linesAdded, 2);
    assert.deepEqual(applied.checks, []);
    assert.equal(applied.totals.total.formatted, '1120.50 GBP');
    const created = fake.record(INVOICE, applied.invoice.urn)!;
    assert.equal(created['status'], 'DRAFT');
    assert.equal(created['recipient'].company.urn, 'urn:company:client');
    assert.equal(created['dueTimestamp'], '2027-01-08T17:00:00');
    assert.deepEqual(fake.recordsAt(LINE).map((line) => [line['lineNumber'], line['description'], line['paymentInvoice'].urn]), [
      [1, 'Design', applied.invoice.urn],
      [2, 'Hosting', applied.invoice.urn],
    ]);
    assert.ok(realWrites(fake).every((w) => w.method === 'POST'), 'creates only: no updates, no deletes');
  });

  it('drafts one line from a won deal, to its contact company and person', async () => {
    const { fake, won, acme } = setUp();
    const plan = await tool(fake, 'draft-invoice', { deal: won.urn, due: '2027-01-08' });
    assert.deepEqual(plan.blocked, []);
    assert.deepEqual(plan.lines.map((l: any) => [l.description, l.quantity, l.unitPrice, l.taxability]), [['Website rebuild', 1, 4800, 'TAXABLE']]);
    assert.equal(plan.expected.total, null, 'tax on top is worked out by Baack');
    assert.match(plan.warnings.join(' '), /already has 1 invoice/);
    assert.match(plan.warnings.join(' '), /excluding tax/);
    const applied = await tool(fake, 'draft-invoice', { deal: won.urn, due: '2027-01-08' }, plan.planId);
    assert.deepEqual(applied.checks, []);
    const created = fake.record(INVOICE, applied.invoice.urn)!;
    assert.deepEqual(created['recipient'], { company: { urn: acme.urn }, identity: { urn: 'urn:identity:jo' } });
    assert.equal(created['lineItemTax'], 'EXCLUSIVE');
  });

  it('says when Baack totals differ from the lines', async () => {
    const { fake } = setUp();
    fake.handlers.unshift((method, url, _body, f) => {
      if (method !== 'GET' || !url.pathname.startsWith(INVOICE)) return undefined;
      const invoice = f.record(INVOICE, decodeURIComponent(url.pathname.slice(INVOICE.length)));
      return invoice ? { ...invoice, total: gbp(999) } : undefined;
    });
    const plan = await tool(fake, 'draft-invoice', {}, undefined, input);
    const applied = await tool(fake, 'draft-invoice', {}, plan.planId, input);
    assert.match(applied.checks.join(' '), /total is 999.00 GBP, but the lines add up to 1120.50 GBP/);
  });

  it('refuses a deal that is not won', async () => {
    const { fake, open } = setUp();
    const plan = await tool(fake, 'draft-invoice', { deal: open.urn });
    assert.match(plan.blocked.join(' '), /only a won deal is invoiced/);
    await assert.rejects(tool(fake, 'draft-invoice', { deal: open.urn }, plan.planId), refusal('PLAN_BLOCKED'));
    assert.equal(realWrites(fake).length, 0);
  });

  it('refuses when the deal changed since the plan', async () => {
    const { fake, won } = setUp();
    const plan = await tool(fake, 'draft-invoice', { deal: won.urn, due: '2027-01-08' });
    fake.addRecord(DEAL, { ...fake.record(DEAL, won.urn)!, targetValue: gbp(5000) });
    await assert.rejects(tool(fake, 'draft-invoice', { deal: won.urn, due: '2027-01-08' }, plan.planId), refusal('PLAN_CHANGED'));
    assert.equal(realWrites(fake).length, 0);
  });

  it('continues a draft that stopped part way, adding only the missing lines', async () => {
    const { fake } = setUp();
    const draft = fake.addRecord(INVOICE, { status: 'DRAFT', currencyCode: 'GBP', lineItemTax: 'NO_TAX', recipient: { company: { urn: 'urn:company:client' } } });
    fake.addRecord(LINE, { paymentInvoice: { urn: draft.urn }, lineNumber: 1, description: 'Design', quantity: 2, unitPrice: 500, taxability: 'NOT_APPLICABLE' });
    const values = { invoice: draft.urn };
    const plan = await tool(fake, 'draft-invoice', values, undefined, input);
    assert.deepEqual(plan.lines.map((l: any) => l.action), ['already there', 'create']);
    const applied = await tool(fake, 'draft-invoice', values, plan.planId, input);
    assert.equal(applied.linesAdded, 1);
    assert.equal(fake.recordsAt(INVOICE).length, 5, 'no new invoice');
    assert.deepEqual(applied.checks, []);
  });

  it('refuses to add to an invoice that is not a draft, and bad input', async () => {
    const { fake, late } = setUp();
    const plan = await tool(fake, 'draft-invoice', { invoice: late.urn }, undefined, input);
    assert.match(plan.blocked.join(' '), /only a DRAFT is added to/);
    await assert.rejects(tool(fake, 'draft-invoice', { invoice: late.urn }, plan.planId, input), refusal('PLAN_BLOCKED'));
    await assert.rejects(tool(fake, 'draft-invoice', {}, undefined, { ...input, currency: undefined }), refusal('MISSING_ARGUMENT'));
    await assert.rejects(tool(fake, 'draft-invoice', {}, undefined, { ...input, lineItemTax: undefined }), refusal('MISSING_ARGUMENT'));
    await assert.rejects(
      tool(fake, 'draft-invoice', {}, undefined, { ...input, lines: [{ description: 'x', quantity: 1, unitPrice: 1, taxability: 'VAT' }] }),
      refusal('BAD_ARGUMENT'),
    );
    await assert.rejects(tool(fake, 'draft-invoice', {}, undefined, { ...input, lines: [] }), refusal('MISSING_ARGUMENT'));
    const nobody = await tool(fake, 'draft-invoice', {}, undefined, { ...input, company: undefined });
    assert.match(nobody.blocked.join(' '), /needs someone to go to/);
    assert.equal(realWrites(fake).length, 0);
  });
});
