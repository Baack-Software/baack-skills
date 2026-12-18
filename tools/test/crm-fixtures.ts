/**
 * A small CRM company on the fake API for the crm tools' tests: three people at two companies (with two likely
 * duplicates), three workflows (two used by deals, one only by tasks), leads, deals, tasks and an invoice.
 *
 * The fake keeps each record as it was written, so a handler answers an identity read with its persons, names,
 * emails, telephones and addresses gathered from their own records, as the API answers it.
 */

import { FakeBaack } from './fake-baack.ts';

const ID = '/n/v1/identity/';

export function crmCompany() {
  const fake = new FakeBaack();
  fake.handlers.push((method, url, _body, f) => {
    if (method !== 'GET' || !url.pathname.startsWith(ID)) return undefined;
    const urn = decodeURIComponent(url.pathname.slice(ID.length));
    const identity = f.record(ID, urn);
    if (!identity) return undefined;
    const of = (endpoint: string) => f.recordsAt(endpoint).filter((record) => record['identity']?.urn === urn);
    return {
      ...structuredClone(identity),
      persons: of('/n/v1/person/').map((person) => ({ ...person, names: f.recordsAt('/n/v1/personname/').filter((name) => name['person']?.urn === person['urn']) })),
      emails: of('/n/v1/email/'),
      telephones: of('/n/v1/telephone/'),
      addresses: of('/n/v1/address/'),
    };
  });

  const person = (urn: string, given: string, family: string, extra: { companies?: string[]; email?: string; telephone?: string; label?: string } = {}) => {
    fake.addRecord(ID, { urn, ...(extra.label ? { label: extra.label } : {}), companies: (extra.companies ?? []).map((company) => ({ urn: company })) });
    const p = fake.addRecord('/n/v1/person/', { identity: { urn } });
    fake.addRecord('/n/v1/personname/', { person: { urn: p.urn }, givenName: given, familyName: family });
    if (extra.email) fake.addRecord('/n/v1/email/', { identity: { urn }, email: extra.email });
    if (extra.telephone) fake.addRecord('/n/v1/telephone/', { identity: { urn }, number: extra.telephone });
  };

  const bright = fake.addRecord('/n/v1/company/', { urn: 'urn:company:bright', name: 'Bright Dental Ltd' });
  fake.addRecord('/n/v1/company/', { urn: 'urn:company:bright2', name: 'Bright Dental Limited' });
  const harbour = fake.addRecord('/n/v1/company/', { urn: 'urn:company:harbour', name: 'Harbour Vets' });
  person(fake.identityUrn, 'Sam', 'Seller', { label: 'Sam Seller' });
  person('urn:identity:jo', 'Jo', 'Bloggs', { companies: [bright.urn], email: 'Jo@Bright.example', telephone: '07700 900123' });
  person('urn:identity:jo2', 'Jo', 'Blogs', { companies: [bright.urn] });
  person('urn:identity:pat', 'Pat', 'Lee', { companies: [harbour.urn], email: 'pat@harbour.example', telephone: '+44 7700 900123' });

  const stage = (urn: string, name: string, order: number) => ({ urn, name, order });
  fake.addRecord('/n/v1/workflow/', {
    urn: 'urn:workflow:sales',
    name: 'Sales',
    stages: [stage('urn:stage:negotiation', 'Negotiation', 2), stage('urn:stage:lead-in', 'Lead in', 0), stage('urn:stage:proposal', 'Proposal', 1)],
  });
  fake.addRecord('/n/v1/workflow/', { urn: 'urn:workflow:partners', name: 'Partnerships', stages: [stage('urn:stage:intro', 'Intro', 0), stage('urn:stage:p-proposal', 'Proposal', 1)] });
  fake.addRecord('/n/v1/workflow/', { urn: 'urn:workflow:content', name: 'Content', stages: [stage('urn:stage:todo', 'To do', 0), stage('urn:stage:done', 'Done', 1)] });

  const dentists = fake.addEntity('/sectors/dentists', 'en-GB');
  const page = { urn: dentists.urn, name: dentists.name };
  // Links as the API answers them: a URN only, so the tools read names.
  const me = { urn: fake.identityUrn };

  fake.addRecord('/n/v1/lead/', {
    urn: 'urn:lead:dentist',
    title: 'Dentist enquiry',
    status: 'NEW',
    outcome: 'IN_PROGRESS',
    source: 'WEBSITE',
    assignee: me,
    contactIdentity: { urn: 'urn:identity:jo' },
    contactCompany: { urn: bright.urn },
    targetValue: { currencyCode: 'GBP', unitValue: 120000 },
    entity: page,
    createdTimestamp: '2026-12-05T10:00:00',
  });
  fake.addRecord('/n/v1/lead/', {
    urn: 'urn:lead:vet',
    title: 'Vet call',
    status: 'CONTACTED',
    outcome: 'IN_PROGRESS',
    source: 'CALL',
    contactIdentity: { urn: 'urn:identity:pat' },
    contactCompany: { urn: harbour.urn, name: 'Harbour Vets' },
    createdTimestamp: '2026-11-01T10:00:00',
  });
  fake.addRecord('/n/v1/lead/', { urn: 'urn:lead:old', title: 'Old enquiry', status: 'CONTACTED', outcome: 'CLOSED', closedReason: 'No reply', source: 'EMAIL', createdTimestamp: '2026-10-01T10:00:00' });

  fake.addRecord('/n/v1/deal/', {
    urn: 'urn:deal:bright',
    title: 'Bright Dental rollout',
    workflowStage: { urn: 'urn:stage:proposal', name: 'Proposal', order: 1 },
    outcome: 'OPEN',
    assignee: me,
    probability: 40,
    targetValue: { currencyCode: 'GBP', unitValue: 500000 },
    targetCloseTimestamp: '2026-12-20T17:00:00',
    contactCompanies: [{ urn: bright.urn }],
    contactIdentities: [{ urn: 'urn:identity:jo' }],
    entity: page,
    invoices: [{ urn: 'urn:paymentinvoice:1' }],
    createdTimestamp: '2026-10-20T10:00:00',
    updatedTimestamp: '2026-11-01T10:00:00',
  });
  fake.addRecord('/n/v1/deal/', {
    urn: 'urn:deal:harbour',
    title: 'Harbour partnership',
    workflowStage: { urn: 'urn:stage:intro' },
    outcome: 'OPEN',
    targetValue: { currencyCode: 'GBP', unitValue: 200000 },
    targetCloseTimestamp: '2027-02-01T17:00:00',
    contactCompanies: [{ urn: harbour.urn }],
    createdTimestamp: '2026-12-01T10:00:00',
    updatedTimestamp: '2026-12-08T10:00:00',
  });
  fake.addRecord('/n/v1/deal/', {
    urn: 'urn:deal:won',
    title: 'Earlier win',
    workflowStage: { urn: 'urn:stage:negotiation' },
    outcome: 'WON',
    targetValue: { currencyCode: 'GBP', unitValue: 100000 },
    contactCompanies: [{ urn: bright.urn }],
    updatedTimestamp: '2026-09-01T10:00:00',
  });

  fake.addRecord('/n/v1/task/', {
    urn: 'urn:task:proposal',
    title: 'Send Bright Dental the proposal',
    status: 'IN_PROGRESS',
    priority: 'HIGH',
    dueTimestamp: '2026-12-12T17:00:00',
    assignee: me,
    associatedIdentities: [{ urn: 'urn:identity:jo' }],
    associatedCompanies: [],
  });
  fake.addRecord('/n/v1/task/', { urn: 'urn:task:done', title: 'Intro call', status: 'COMPLETED', priority: 'LOW', associatedIdentities: [], associatedCompanies: [{ urn: bright.urn }] });
  fake.addRecord('/n/v1/paymentinvoice/', {
    urn: 'urn:paymentinvoice:1',
    status: 'DRAFT',
    total: { currencyCode: 'GBP', unitValue: 500000 },
    remitter: { company: { urn: bright.urn } },
    dueTimestamp: '2027-01-15T17:00:00',
  });
  return { fake, dentists };
}
