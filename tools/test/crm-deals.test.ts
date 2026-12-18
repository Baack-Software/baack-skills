import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { BaackMcpError } from '../src/core/errors.ts';
import { crmCompany } from './crm-fixtures.ts';
import { planAndApply, realWrites, tool } from './tool-helpers.ts';

const refusal = (code: string) => (error: unknown) => error instanceof BaackMcpError && error.code === code;

describe('list-deals', () => {
  it('lists open deals with their stage and workflow names, soonest closing first', async () => {
    const { fake } = crmCompany();
    const open = await tool(fake, 'list-deals');
    assert.deepEqual(open.deals.map((d: any) => [d.title, d.workflow.name, d.stage.name]), [
      ['Bright Dental rollout', 'Sales', 'Proposal'],
      ['Harbour partnership', 'Partnerships', 'Intro'],
    ]);
    assert.deepEqual(open.value, [{ currency: 'GBP', value: 7000, formatted: '7000.00 GBP' }]);
    assert.equal(open.deals[0].daysSinceUpdate, 37);
    assert.equal(realWrites(fake).length, 0);
  });

  it('filters by workflow, stage, assignee, stalled days, closing date, page and outcome', async () => {
    const { fake } = crmCompany();
    const urns = async (values: Record<string, string | boolean>) => (await tool(fake, 'list-deals', values)).deals.map((d: any) => d.urn);
    assert.deepEqual(await urns({ workflow: 'Partnerships' }), ['urn:deal:harbour']);
    assert.deepEqual(await urns({ workflow: 'Sales', stage: 'proposal' }), ['urn:deal:bright']);
    assert.deepEqual(await urns({ assignee: 'Sam' }), ['urn:deal:bright']);
    assert.deepEqual(await urns({ company: 'harbour' }), ['urn:deal:harbour'], 'a company by part of its name');
    assert.deepEqual(await urns({ contact: 'jo bloggs' }), ['urn:deal:bright'], 'a person by their name');
    assert.deepEqual(await urns({ contact: 'urn:identity:jo' }), ['urn:deal:bright']);
    const named = (await tool(fake, 'list-deals')).deals[0];
    assert.deepEqual([named.assignee.name, named.companies[0].name, named.contacts[0].name], ['Sam Seller', 'Bright Dental Ltd', 'Jo Bloggs']);
    assert.deepEqual(await urns({ 'stalled-days': '14' }), ['urn:deal:bright']);
    assert.deepEqual(await urns({ 'closing-before': '2027-01-01' }), ['urn:deal:bright']);
    assert.deepEqual(await urns({ page: '/sectors/dentists' }), ['urn:deal:bright']);
    assert.deepEqual(await urns({ outcome: 'won' }), ['urn:deal:won']);
    await assert.rejects(tool(fake, 'list-deals', { stage: 'Proposal' }), refusal('MISSING_ARGUMENT'));
    await assert.rejects(tool(fake, 'list-deals', { workflow: 'Sales', stage: 'Intro' }), refusal('STAGE_NOT_IN_WORKFLOW'));
  });
});

describe('get-deal', () => {
  it("shows a deal's stage among its workflow's stages, contacts, lead, open tasks and invoices", async () => {
    const { fake } = crmCompany();
    fake.record('/n/v1/deal/', 'urn:deal:bright')!['leadSource'] = { urn: 'urn:lead:dentist' };
    const deal = await tool(fake, 'get-deal', { deal: 'urn:deal:bright' });
    assert.deepEqual(deal.stages.map((s: any) => [s.name, s.current]), [['Lead in', false], ['Proposal', true], ['Negotiation', false]]);
    assert.deepEqual(deal.contacts, [{ urn: 'urn:identity:jo', name: 'Jo Bloggs', emails: ['Jo@Bright.example'], telephones: ['07700 900123'] }]);
    assert.equal(deal.lead.title, 'Dentist enquiry');
    assert.equal(deal.page.path, '/sectors/dentists');
    assert.deepEqual(deal.openTasks.map((t: any) => t.urn), ['urn:task:proposal']);
    assert.deepEqual(deal.invoices.map((i: any) => i.status), ['DRAFT']);
    await assert.rejects(tool(fake, 'get-deal', { deal: 'urn:deal:none' }), refusal('NOT_FOUND'));
  });
});

describe('save-deal', () => {
  it('plans a stage move within the deal\'s own workflow without writing, then applies it', async () => {
    const { fake } = crmCompany();
    const values = { deal: 'urn:deal:bright', stage: 'Negotiation', probability: '60' };
    const plan = await tool(fake, 'save-deal', values);
    assert.deepEqual(plan.deals[0].changes, [
      { field: 'workflowStage', before: 'Proposal', after: 'Negotiation (Sales)' },
      { field: 'probability', before: 40, after: 60 },
    ]);
    assert.equal(realWrites(fake).length, 0);
    const applied = await tool(fake, 'save-deal', values, plan.planId);
    assert.equal(applied.deals[0].after.stage.name, 'Negotiation');
    assert.equal(fake.record('/n/v1/deal/', 'urn:deal:bright')?.['workflowStage'].urn, 'urn:stage:negotiation');
  });

  it('marks deals won and lost in one plan, setting the close date, and creates a deal in a named workflow', async () => {
    const { fake } = crmCompany();
    const input = { deals: [{ deal: 'urn:deal:bright', outcome: 'WON' }, { deal: 'urn:deal:harbour', outcome: 'LOST', reason: 'Chose a competitor' }] };
    const { plan } = await planAndApply(fake, 'save-deal', {}, input);
    assert.equal(plan.deals.length, 2);
    assert.equal(fake.record('/n/v1/deal/', 'urn:deal:bright')?.['outcome'], 'WON');
    assert.equal(fake.record('/n/v1/deal/', 'urn:deal:bright')?.['closeTimestamp'], '2026-12-09T09:00:00');
    assert.equal(fake.record('/n/v1/deal/', 'urn:deal:harbour')?.['lostReason'], 'Chose a competitor');

    const { applied } = await planAndApply(fake, 'save-deal', { title: 'Harbour extension', workflow: 'Partnerships', value: '900 GBP', company: 'urn:company:harbour', 'close-date': '2027-03-31' });
    const created = applied.deals[0].after;
    assert.deepEqual([created.workflow.name, created.stage.name, created.value, created.outcome, created.targetClose], ['Partnerships', 'Intro', '900.00 GBP', 'OPEN', '2027-03-31T17:00:00']);
  });

  it('refuses a stage of another workflow, a lost deal without a reason, a new deal without a workflow, and a changed deal', async () => {
    const { fake } = crmCompany();
    await assert.rejects(tool(fake, 'save-deal', { deal: 'urn:deal:bright', stage: 'Intro' }), refusal('STAGE_NOT_IN_WORKFLOW'));
    await assert.rejects(tool(fake, 'save-deal', { deal: 'urn:deal:bright', workflow: 'Partnerships', stage: 'Intro' }), refusal('WORKFLOW_MISMATCH'));
    await assert.rejects(tool(fake, 'save-deal', { deal: 'urn:deal:bright', outcome: 'LOST' }), refusal('REASON_REQUIRED'));
    await assert.rejects(tool(fake, 'save-deal', { title: 'No pipeline' }), refusal('MISSING_ARGUMENT'));
    await assert.rejects(tool(fake, 'save-deal', { deal: 'urn:deal:bright', probability: '140' }), refusal('BAD_ARGUMENT'));
    await assert.rejects(tool(fake, 'save-deal', { deal: 'urn:deal:bright', contact: 'urn:identity:pat' }), refusal('BAD_ARGUMENT'));
    const values = { deal: 'urn:deal:bright', stage: 'Negotiation' };
    const plan = await tool(fake, 'save-deal', values);
    fake.addRecord('/n/v1/deal/', { ...fake.record('/n/v1/deal/', 'urn:deal:bright')!, probability: 70 });
    await assert.rejects(tool(fake, 'save-deal', values, plan.planId), refusal('PLAN_CHANGED'));
    assert.equal(realWrites(fake).length, 0);
  });
});

describe('list-pipelines', () => {
  it('lists the workflows deals use, stages in order, with open deals and value per stage', async () => {
    const { fake } = crmCompany();
    const result = await tool(fake, 'list-pipelines');
    assert.deepEqual(result.pipelines.map((p: any) => p.name), ['Sales', 'Partnerships']);
    const sales = result.pipelines[0];
    assert.deepEqual(sales.stages.map((s: any) => [s.name, s.openDeals]), [['Lead in', 0], ['Proposal', 1], ['Negotiation', 0]]);
    assert.deepEqual(sales.stages[1].openValue, [{ currency: 'GBP', value: 5000, formatted: '5000.00 GBP' }]);
    assert.equal(sales.won, 1);
    assert.deepEqual(result.otherWorkflows.map((w: any) => w.name), ['Content']);
    assert.equal(realWrites(fake).length, 0);
  });
});
