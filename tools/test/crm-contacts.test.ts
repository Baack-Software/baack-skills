import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { BaackMcpError } from '../src/core/errors.ts';
import { crmCompany } from './crm-fixtures.ts';
import { planAndApply, realWrites, tool } from './tool-helpers.ts';

const refusal = (code: string) => (error: unknown) => error instanceof BaackMcpError && error.code === code;

describe('find-contacts', () => {
  it('finds people by name, email, telephone and company, and flags likely duplicates', async () => {
    const { fake } = crmCompany();
    const byName = await tool(fake, 'find-contacts', { query: 'bloggs' });
    assert.deepEqual(byName.people.map((p: any) => p.urn), ['urn:identity:jo']);
    const jo = byName.people[0];
    assert.deepEqual(jo.companies, [{ urn: 'urn:company:bright', name: 'Bright Dental Ltd' }]);
    const why = Object.fromEntries(jo.likelyDuplicates.map((d: any) => [d.urn, d.why]));
    assert.deepEqual(why['urn:identity:jo2'], ['very similar name at the same company']);
    assert.deepEqual(why['urn:identity:pat'], ['same telephone']);

    assert.deepEqual((await tool(fake, 'find-contacts', { query: 'jo@bright.EXAMPLE' })).people.map((p: any) => p.urn), ['urn:identity:jo']);
    assert.deepEqual((await tool(fake, 'find-contacts', { query: '900123', kind: 'person' })).people.map((p: any) => p.urn).sort(), ['urn:identity:jo', 'urn:identity:pat']);
    const byCompany = await tool(fake, 'find-contacts', { query: 'bright dental' });
    assert.deepEqual(byCompany.people.map((p: any) => p.urn).sort(), ['urn:identity:jo', 'urn:identity:jo2']);
    assert.deepEqual(byCompany.companies.map((c: any) => c.name), ['Bright Dental Ltd', 'Bright Dental Limited']);
    assert.equal(byCompany.companies[0].likelyDuplicates[0].urn, 'urn:company:bright2');
    assert.equal(byCompany.companies[0].people, 2);
    assert.equal(realWrites(fake).length, 0);
  });

  it('lists only the groups of likely duplicates with --all, and needs a query or --all', async () => {
    const { fake } = crmCompany();
    const all = await tool(fake, 'find-contacts', { all: true });
    assert.equal(all.likelyDuplicates.length, 2);
    assert.deepEqual(all.likelyDuplicates[0].records.map((r: any) => r.urn).sort(), ['urn:identity:jo', 'urn:identity:jo2', 'urn:identity:pat']);
    assert.equal(all.likelyDuplicates[1].kind, 'company');
    await assert.rejects(tool(fake, 'find-contacts', {}), refusal('MISSING_ARGUMENT'));
  });
});

describe('get-contact', () => {
  it('shows a person with their leads, deals, open tasks and invoices', async () => {
    const { fake } = crmCompany();
    const jo = await tool(fake, 'get-contact', { contact: 'urn:identity:jo' });
    assert.equal(jo.name, 'Jo Bloggs');
    assert.deepEqual(jo.emails, ['Jo@Bright.example']);
    assert.deepEqual(jo.leads.map((l: any) => l.urn), ['urn:lead:dentist']);
    assert.deepEqual(jo.deals.map((d: any) => [d.urn, d.workflow.name, d.stage.name]), [['urn:deal:bright', 'Sales', 'Proposal']]);
    assert.deepEqual(jo.openTasks.map((t: any) => t.urn), ['urn:task:proposal']);
    assert.deepEqual(jo.invoices.map((i: any) => [i.urn, i.status, i.total]), [['urn:paymentinvoice:1', 'DRAFT', '5000.00 GBP']]);
  });

  it('shows a company with its people, and refuses an unknown one', async () => {
    const { fake } = crmCompany();
    const bright = await tool(fake, 'get-contact', { company: 'urn:company:bright' });
    assert.deepEqual(bright.people.map((p: any) => p.name).sort(), ['Jo Bloggs', 'Jo Blogs']);
    assert.deepEqual(bright.deals.map((d: any) => d.urn).sort(), ['urn:deal:bright', 'urn:deal:won']);
    assert.deepEqual(bright.openTasks.map((t: any) => t.urn), ['urn:task:proposal'], 'linked to a person at the company; the finished task is left out');
    await assert.rejects(tool(fake, 'get-contact', { company: 'urn:company:nobody' }), refusal('NOT_FOUND'));
    await assert.rejects(tool(fake, 'get-contact', {}), refusal('MISSING_ARGUMENT'));
  });
});

describe('save-contact', () => {
  it('plans a new person without writing, then creates identity, person, name, email, telephone and address', async () => {
    const { fake } = crmCompany();
    const values = { name: 'Alex Morgan Price', 'email-address': 'alex@harbour.example', telephone: '01632 960001', street: '1 Quay Road', 'postal-code': 'PL1 1AA', locality: 'Plymouth', 'country-code': 'gb', 'link-company': ['urn:company:harbour'] };
    const plan = await tool(fake, 'save-contact', values);
    assert.equal(realWrites(fake).length, 0);
    assert.equal(plan.action, 'create');
    assert.deepEqual(plan.writes, ['create the identity', 'create the person', 'create the name', 'add the email address', 'add the telephone number', 'add the address']);
    assert.deepEqual(plan.blocked, []);

    const applied = await tool(fake, 'save-contact', values, plan.planId);
    assert.equal(applied.after.name, 'Alex Morgan Price');
    assert.deepEqual(applied.after.emails, ['alex@harbour.example']);
    assert.deepEqual(applied.after.addresses, ['1 Quay Road, Plymouth, PL1 1AA, GB']);
    assert.deepEqual(applied.after.companies, [{ urn: 'urn:company:harbour', name: null }]);
    const name = fake.recordsAt('/n/v1/personname/').at(-1);
    assert.deepEqual([name?.givenName, name?.familyName], ['Alex', 'Morgan Price']);
    assert.equal(fake.record('/n/v1/identity/', applied.urn)?.['owner']?.urn, fake.company);
  });

  it('refuses a likely duplicate unless --allow-duplicate', async () => {
    const { fake } = crmCompany();
    const values = { name: 'Joe Bloggs', 'link-company': ['urn:company:bright'] };
    const plan = await tool(fake, 'save-contact', values);
    assert.match(plan.blocked[0], /Jo Bloggs \(urn:identity:jo: very similar name at the same company\)/);
    await assert.rejects(tool(fake, 'save-contact', values, plan.planId), refusal('PLAN_BLOCKED'));
    const sameEmail = await tool(fake, 'save-contact', { name: 'Someone Else', 'email-address': 'jo@bright.example' });
    assert.deepEqual(sameEmail.likelyDuplicates[0].why, ['same email']);
    const allowed = { ...values, 'allow-duplicate': true };
    const { applied } = await planAndApply(fake, 'save-contact', allowed);
    assert.equal(applied.after.name, 'Joe Bloggs');
    assert.equal(realWrites(fake).filter((w) => w.path.startsWith('/n/v1/identity/')).length, 1);
  });

  it('updates a person: name, a replaced email and a new telephone, with each field before and after', async () => {
    const { fake } = crmCompany();
    const values = { contact: 'urn:identity:jo', name: 'Joanna Bloggs', 'email-address': 'joanna@bright.example', 'replace-email-address': 'jo@bright.example', telephone: '07700 900999' };
    const plan = await tool(fake, 'save-contact', values);
    assert.deepEqual(plan.changes, [
      { field: 'name', before: 'Jo Bloggs', after: 'Joanna Bloggs' },
      { field: 'email', before: 'Jo@Bright.example', after: 'joanna@bright.example' },
      { field: 'telephones', before: ['07700 900123'], after: ['07700 900123', '07700 900999'] },
    ]);
    assert.equal(realWrites(fake).length, 0);
    const applied = await tool(fake, 'save-contact', values, plan.planId);
    assert.equal(applied.after.name, 'Joanna Bloggs');
    assert.deepEqual(applied.after.emails, ['joanna@bright.example']);
    assert.equal(fake.recordsAt('/n/v1/email/').length, 2, 'changed in place, not added');
    const again = await tool(fake, 'save-contact', values);
    assert.deepEqual(again.changes, [], 'planning again finds nothing left to do');
  });

  it('refuses to apply when the person changed since the plan', async () => {
    const { fake } = crmCompany();
    const values = { contact: 'urn:identity:jo', label: 'Jo (dentist)' };
    const plan = await tool(fake, 'save-contact', values);
    fake.addRecord('/n/v1/email/', { identity: { urn: 'urn:identity:jo' }, email: 'other@bright.example' });
    await assert.rejects(tool(fake, 'save-contact', values, plan.planId), refusal('PLAN_CHANGED'));
    assert.equal(realWrites(fake).length, 0);
  });

  it("reports a company link the API didn't take on update", async () => {
    const { fake } = crmCompany();
    fake.handlers.unshift((method, url, body, f) => {
      if (method !== 'PUT' || !url.pathname.startsWith('/n/v1/identity/')) return undefined;
      const urn = decodeURIComponent(url.pathname.slice('/n/v1/identity/'.length));
      const current = f.record('/n/v1/identity/', urn)!;
      f.addRecord('/n/v1/identity/', { ...body, urn, companies: current['companies'] });
      return f.record('/n/v1/identity/', urn);
    });
    const { plan, applied } = await planAndApply(fake, 'save-contact', { contact: 'urn:identity:pat', 'link-company': ['urn:company:bright'] });
    assert.match(plan.warnings[0], /ignored on update/);
    assert.match(applied.notApplied[0], /didn't take/);
  });

  it('says what was written and how to finish when a write fails part way', async () => {
    const { fake } = crmCompany();
    fake.handlers.unshift((method, url) => {
      if (method === 'POST' && url.pathname === '/n/v1/email/') throw new Error('email refused');
      return undefined;
    });
    const values = { name: 'Rae Quinn', 'email-address': 'rae@example.org' };
    const plan = await tool(fake, 'save-contact', values);
    const error = await tool(fake, 'save-contact', values, plan.planId).catch((e) => e);
    assert.equal(error.code, 'PARTLY_DONE');
    assert.match(error.message, /Done: create the identity, create the person, create the name/);
    assert.match(error.message, /--contact [0-9a-f-]{36} /);
    assert.deepEqual(error.details.notDone, ['add the email address']);
  });

  it('creates and renames a company, refusing a near-duplicate name', async () => {
    const { fake } = crmCompany();
    const dup = await tool(fake, 'save-contact', { kind: 'company', name: 'bright dental' });
    assert.equal(dup.blocked.length, 1);
    const { applied } = await planAndApply(fake, 'save-contact', { kind: 'company', name: 'Northern Orthodontics' });
    assert.equal(applied.after.name, 'Northern Orthodontics');
    const { plan, applied: renamed } = await planAndApply(fake, 'save-contact', { company: applied.urn, name: 'Northern Orthodontics LLP' });
    assert.deepEqual(plan.changes, [{ field: 'name', before: 'Northern Orthodontics', after: 'Northern Orthodontics LLP' }]);
    assert.equal(renamed.after.name, 'Northern Orthodontics LLP');
    await assert.rejects(tool(fake, 'save-contact', { kind: 'company' }), refusal('MISSING_ARGUMENT'));
    await assert.rejects(tool(fake, 'save-contact', { name: 'X Y', 'link-company': ['urn:company:none'] }), refusal('NOT_FOUND'));
  });
});
