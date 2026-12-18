import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { BaackMcpError } from '../src/core/errors.ts';
import { crmCompany } from './crm-fixtures.ts';
import { planAndApply, realWrites, tool } from './tool-helpers.ts';

const refusal = (code: string) => (error: unknown) => error instanceof BaackMcpError && error.code === code;

describe('list-leads', () => {
  it('lists leads still being worked, newest first, without contact details', async () => {
    const { fake } = crmCompany();
    const open = await tool(fake, 'list-leads');
    assert.deepEqual(open.leads.map((l: any) => l.urn), ['urn:lead:dentist', 'urn:lead:vet']);
    assert.deepEqual(open.byStatus, { NEW: 1, CONTACTED: 1 });
    assert.equal(open.leads[0].page.path, '/sectors/dentists');
    assert.equal(open.leads[0].value, '1200.00 GBP');
    assert.ok(!JSON.stringify(open).includes('bright.example'), 'no email addresses');
    assert.equal((await tool(fake, 'list-leads', { 'include-closed': true })).count, 3);
    assert.equal(realWrites(fake).length, 0);
  });

  it('filters by status, source, assignee, date and page', async () => {
    const { fake, dentists } = crmCompany();
    const urns = async (values: Record<string, string | boolean>) => (await tool(fake, 'list-leads', values)).leads.map((l: any) => l.urn);
    assert.deepEqual(await urns({ status: 'contacted' }), ['urn:lead:vet']);
    assert.deepEqual(await urns({ source: 'WEBSITE' }), ['urn:lead:dentist']);
    assert.deepEqual(await urns({ assignee: 'sam' }), ['urn:lead:dentist']);
    assert.deepEqual(await urns({ assignee: 'none' }), ['urn:lead:vet']);
    assert.deepEqual(await urns({ since: '2026-12-01' }), ['urn:lead:dentist']);
    assert.deepEqual(await urns({ page: '/sectors/dentists' }), ['urn:lead:dentist']);
    assert.deepEqual(await urns({ page: dentists.urn }), ['urn:lead:dentist']);
    await assert.rejects(tool(fake, 'list-leads', { page: '/sectors/none' }), refusal('PAGE_NOT_FOUND'));
    await assert.rejects(tool(fake, 'list-leads', { status: 'WARM' }), refusal('BAD_ARGUMENT'));
  });
});

describe('save-lead', () => {
  it('plans a status change without writing, applies it, and answers before and after', async () => {
    const { fake } = crmCompany();
    const values = { lead: 'urn:lead:dentist', status: 'CONTACTED', value: '1500 GBP' };
    const plan = await tool(fake, 'save-lead', values);
    assert.deepEqual(plan.leads[0].changes, [
      { field: 'status', before: 'NEW', after: 'CONTACTED' },
      { field: 'targetValue', before: '1200.00 GBP', after: '1500.00 GBP' },
    ]);
    assert.equal(realWrites(fake).length, 0);
    const applied = await tool(fake, 'save-lead', values, plan.planId);
    assert.equal(applied.leads[0].after.status, 'CONTACTED');
    assert.equal(fake.record('/n/v1/lead/', 'urn:lead:dentist')?.['targetValue'].unitValue, 150000);
  });

  it('creates a lead from a page, and closes many leads in one plan', async () => {
    const { fake } = crmCompany();
    const { applied } = await planAndApply(fake, 'save-lead', { title: 'Ortho enquiry', source: 'website', contact: 'urn:identity:pat', page: '/sectors/dentists' });
    const created = fake.record('/n/v1/lead/', (applied.leads[0] as any).urn)!;
    assert.deepEqual([created['status'], created['outcome'], created['source'], created['entity'].urn], ['NEW', 'IN_PROGRESS', 'WEBSITE', fake.entities[0]!.urn]);

    const input = { leads: [{ lead: 'urn:lead:vet', outcome: 'CLOSED', reason: 'Not a fit' }, { lead: 'urn:lead:dentist', assignee: 'urn:identity:pat' }] };
    const plan = await tool(fake, 'save-lead', {}, undefined, input);
    assert.equal(plan.leads.length, 2);
    await tool(fake, 'save-lead', {}, plan.planId, input);
    assert.equal(fake.record('/n/v1/lead/', 'urn:lead:vet')?.['closedReason'], 'Not a fit');
    assert.equal(fake.record('/n/v1/lead/', 'urn:lead:dentist')?.['assignee'].urn, 'urn:identity:pat');
  });

  it('refuses to close without a reason, to convert, and to apply a changed lead', async () => {
    const { fake } = crmCompany();
    await assert.rejects(tool(fake, 'save-lead', { lead: 'urn:lead:vet', outcome: 'CLOSED' }), refusal('REASON_REQUIRED'));
    await assert.rejects(tool(fake, 'save-lead', { lead: 'urn:lead:vet', outcome: 'CONVERTED' }), refusal('USE_CONVERT_LEAD'));
    await assert.rejects(tool(fake, 'save-lead', { status: 'NEW' }), refusal('MISSING_ARGUMENT'));
    await assert.rejects(tool(fake, 'save-lead', { lead: 'urn:lead:vet', assignee: 'urn:identity:nobody' }), refusal('NOT_FOUND'));
    const plan = await tool(fake, 'save-lead', { lead: 'urn:lead:vet', status: 'QUALIFIED' });
    fake.addRecord('/n/v1/lead/', { ...fake.record('/n/v1/lead/', 'urn:lead:vet')!, title: 'Vet call (renamed)' });
    await assert.rejects(tool(fake, 'save-lead', { lead: 'urn:lead:vet', status: 'QUALIFIED' }, plan.planId), refusal('PLAN_CHANGED'));
    assert.equal(realWrites(fake).length, 0);
  });
});

describe('convert-lead', () => {
  const values = { lead: 'urn:lead:dentist', workflow: 'sales', stage: 'proposal' };

  it('plans both records without writing, then makes the deal and marks the lead converted', async () => {
    const { fake } = crmCompany();
    const plan = await tool(fake, 'convert-lead', values);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(plan.lead.changes, [{ field: 'outcome', before: 'IN_PROGRESS', after: 'CONVERTED' }]);
    assert.deepEqual([plan.deal.workflow.name, plan.deal.stage.name, plan.deal.value, plan.deal.title], ['Sales', 'Proposal', '1200.00 GBP', 'Dentist enquiry']);
    assert.deepEqual(plan.writes, ['create the deal', "set the lead's outcome to CONVERTED"]);

    const applied = await tool(fake, 'convert-lead', values, plan.planId);
    const deal = fake.record('/n/v1/deal/', applied.deal.urn)!;
    assert.equal(deal['leadSource'].urn, 'urn:lead:dentist');
    assert.deepEqual(deal['contactIdentities'], [{ urn: 'urn:identity:jo' }]);
    assert.deepEqual(deal['contactCompanies'], [{ urn: 'urn:company:bright' }]);
    assert.equal(deal['entity'].urn, fake.entities[0]!.urn);
    assert.equal(deal['assignee'].urn, fake.identityUrn);
    assert.equal(fake.record('/n/v1/lead/', 'urn:lead:dentist')?.['outcome'], 'CONVERTED');
    assert.deepEqual(applied.lead.outcome, { before: 'IN_PROGRESS', after: 'CONVERTED' });
    await assert.rejects(tool(fake, 'convert-lead', values), refusal('ALREADY_CONVERTED'));
  });

  it('says what was done when the lead update fails, and finishes on a second run without a second deal', async () => {
    const { fake } = crmCompany();
    let fail = true;
    fake.handlers.unshift((method, url) => {
      if (fail && method === 'PUT' && url.pathname.startsWith('/n/v1/lead/')) throw new Error('lead update refused');
      return undefined;
    });
    const plan = await tool(fake, 'convert-lead', values);
    const error = await tool(fake, 'convert-lead', values, plan.planId).catch((e) => e);
    assert.equal(error.code, 'PARTLY_DONE');
    assert.match(error.message, /Created the deal [0-9a-f-]{36} \(from lead urn:lead:dentist\)/);
    assert.match(error.message, /plan convert-lead --lead urn:lead:dentist again/);
    fail = false;
    const again = await tool(fake, 'convert-lead', { lead: 'urn:lead:dentist' });
    assert.equal(again.deal.existing, true);
    assert.deepEqual(again.writes, ["set the lead's outcome to CONVERTED"]);
    await tool(fake, 'convert-lead', { lead: 'urn:lead:dentist' }, again.planId);
    assert.equal(fake.recordsAt('/n/v1/deal/').filter((d) => d['leadSource']?.urn === 'urn:lead:dentist').length, 1);
    assert.equal(fake.record('/n/v1/lead/', 'urn:lead:dentist')?.['outcome'], 'CONVERTED');
  });

  it('skips the lead write when the API already marked it converted', async () => {
    const { fake } = crmCompany();
    fake.handlers.unshift((method, url, body, f) => {
      if (method === 'POST' && url.pathname === '/n/v1/deal/' && body.leadSource) {
        f.addRecord('/n/v1/lead/', { ...f.record('/n/v1/lead/', body.leadSource.urn)!, outcome: 'CONVERTED' });
      }
      return undefined;
    });
    const { applied } = await planAndApply(fake, 'convert-lead', values);
    assert.match(applied.notes[0], /already marked the lead converted/);
    assert.equal(realWrites(fake).filter((w) => w.method === 'PUT').length, 0);
  });

  it('refuses without a workflow, a stage of another workflow, a closed lead, and a changed lead', async () => {
    const { fake } = crmCompany();
    const missing = await tool(fake, 'convert-lead', { lead: 'urn:lead:dentist' }).catch((e) => e);
    assert.equal(missing.code, 'MISSING_ARGUMENT');
    assert.match(missing.message, /Deals use Sales, Partnerships/);
    await assert.rejects(tool(fake, 'convert-lead', { ...values, stage: 'Intro' }), refusal('STAGE_NOT_IN_WORKFLOW'));
    await assert.rejects(tool(fake, 'convert-lead', { ...values, workflow: 'Pipeline' }), refusal('UNKNOWN_WORKFLOW'));
    await assert.rejects(tool(fake, 'convert-lead', { ...values, lead: 'urn:lead:old' }), refusal('LEAD_CLOSED'));
    const plan = await tool(fake, 'convert-lead', values);
    fake.addRecord('/n/v1/lead/', { ...fake.record('/n/v1/lead/', 'urn:lead:dentist')!, status: 'QUALIFIED' });
    await assert.rejects(tool(fake, 'convert-lead', values, plan.planId), refusal('PLAN_CHANGED'));
    assert.equal(realWrites(fake).length, 0);
  });
});
