/**
 * A company for the work and community tests: people on and off the team, a workflow tasks and deals use, a project,
 * tasks with blockers, groups with members, and a thread with posts. The handlers make a group's read list its
 * threads and a thread's read carry its posts, as the real API's records do.
 */

import { FakeBaack } from './fake-baack.ts';

export const T = '/n/v1/task/';
export const LOG = '/n/v1/tasklog/';
export const PROJECT = '/n/v1/project/';
export const WORKFLOW = '/n/v1/workflow/';
export const DEAL = '/n/v1/deal/';
export const IDENTITY = '/n/v1/identity/';
export const GROUP = '/n/v1/group/';
export const MEMBERSHIP = '/n/v1/groupmembership/';
export const THREAD = '/n/v1/messagethread/';
export const POST = '/n/v1/threadpost/';
export const NOTIFICATION = '/n/v1/messagethreadnotification/';

export function withThreadsAndPosts(fake: FakeBaack): void {
  fake.handlers.push((method, url, _body, f) => {
    if (method !== 'GET') return undefined;
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith(GROUP)) {
      const record = f.record(GROUP, path.slice(GROUP.length));
      if (!record) return undefined;
      return { ...structuredClone(record), messageThreads: f.recordsAt(THREAD).filter((t) => t['group']?.urn === record['urn']).map((t) => ({ urn: t['urn'] })) };
    }
    if (path.startsWith(THREAD)) {
      const record = f.record(THREAD, path.slice(THREAD.length));
      if (!record) return undefined;
      return { ...structuredClone(record), posts: f.recordsAt(POST).filter((p) => p['messageThread']?.urn === record['urn']) };
    }
    return undefined;
  });
}

export function company() {
  const fake = new FakeBaack();
  withThreadsAndPosts(fake);
  const us = { urn: fake.company };
  fake.addRecord(IDENTITY, { urn: fake.identityUrn, label: 'Agent', companies: [us] });
  const sam = fake.addRecord(IDENTITY, { label: 'Sam Lee', companies: [us] });
  const kim = fake.addRecord(IDENTITY, { label: 'Kim Park', companies: [us] });
  const customer = fake.addRecord(IDENTITY, { label: 'Casey Customer', companies: [{ urn: 'urn:company:other' }] });

  const delivery = fake.addRecord(WORKFLOW, {
    name: 'Delivery',
    stages: [
      { urn: 'urn:stage:todo', name: 'To do', order: 0 },
      { urn: 'urn:stage:doing', name: 'Doing', order: 1 },
      { urn: 'urn:stage:review', name: 'Review', order: 2 },
      { urn: 'urn:stage:done', name: 'Done', order: 3 },
    ],
  });
  const sales = fake.addRecord(WORKFLOW, { name: 'Sales', stages: [{ urn: 'urn:stage:qualify', name: 'Qualify', order: 0 }, { urn: 'urn:stage:won', name: 'Done', order: 1 }] });
  const launch = fake.addRecord(PROJECT, { name: 'Launch', dueTimestamp: '2026-12-20T17:00:00' });
  const page = fake.addEntity('/sectors/vets', 'en-GB');

  const copy = fake.addRecord(T, {
    title: 'Write the vets page copy',
    description: 'First draft',
    status: 'IN_PROGRESS',
    priority: 'MEDIUM',
    dueTimestamp: '2026-12-05T17:00:00',
    assignee: { urn: sam.urn },
    project: { urn: launch.urn },
    workflowStage: { urn: 'urn:stage:doing' },
    associatedEntities: [{ urn: page.urn }],
    associatedIdentities: [],
    associatedCompanies: [],
    associatedTasks: [],
    blockedBy: [],
    blocking: [],
  });
  const review = fake.addRecord(T, {
    title: 'Review the vets page',
    description: '',
    status: 'BLOCKED',
    priority: 'LOW',
    dueTimestamp: '2026-12-15T17:00:00',
    assignee: { urn: kim.urn },
    project: { urn: launch.urn },
    workflowStage: { urn: 'urn:stage:todo' },
    associatedEntities: [],
    associatedIdentities: [],
    associatedCompanies: [],
    associatedTasks: [],
    blockedBy: [{ urn: copy.urn }],
    blocking: [],
  });
  const brief = fake.addRecord(T, {
    title: 'Agree the brief',
    description: '',
    status: 'COMPLETED',
    priority: 'HIGH',
    dueTimestamp: '2026-11-20T17:00:00',
    assignee: { urn: fake.identityUrn },
    associatedEntities: [],
    associatedIdentities: [],
    associatedCompanies: [],
    associatedTasks: [],
    blockedBy: [],
    blocking: [],
  });
  const comment = fake.addRecord(LOG, { task: { urn: copy.urn }, activity: 'COMMENT_ADDED', comment: 'Waiting on prices', identity: { urn: sam.urn }, createdTimestamp: '2026-12-01T10:00:00' });
  fake.addRecord(LOG, { task: { urn: copy.urn }, activity: 'PRIORITY_MEDIUM', identity: { urn: sam.urn }, createdTimestamp: '2026-12-01T09:00:00' });
  const deal = fake.addRecord(DEAL, { title: 'Acme vets', outcome: 'OPEN', workflowStage: { urn: 'urn:stage:review' } });

  const customers = fake.addRecord(GROUP, { name: 'Customers' });
  const staff = fake.addRecord(GROUP, { name: 'Staff' });
  const member = (group: { urn: string }, who: { urn: string }, extra: Record<string, unknown> = {}) =>
    fake.addRecord(MEMBERSHIP, {
      group: { urn: group.urn },
      identity: { urn: who.urn },
      status: 'ACTIVE',
      enrollment: 'BY_MEMBER_WITH_CONSENT',
      inAppNotification: 'SUBSCRIBED',
      emailNotification: 'SUBSCRIBED',
      smsNotification: 'UNSUBSCRIBED',
      ...extra,
    });
  const customerMembership = member(customers, customer, { emailNotification: 'UNSUBSCRIBED' });
  member(customers, sam);
  member(staff, sam);
  member(staff, kim);
  const question = fake.addRecord(THREAD, { name: 'Opening hours', purpose: 'GENERAL', group: { urn: customers.urn }, tasks: [], entities: [{ urn: page.urn }], projects: [], companies: [] });
  const hello = fake.addRecord(POST, { messageThread: { urn: question.urn }, authorIdentity: { urn: sam.urn }, content: 'Welcome, everyone.', createdTimestamp: '2026-12-01T09:00:00' });
  const ask = fake.addRecord(POST, { messageThread: { urn: question.urn }, authorIdentity: { urn: customer.urn }, content: 'Are you open on Sundays?', createdTimestamp: '2026-12-02T09:00:00' });
  const standup = fake.addRecord(THREAD, { name: 'Standup', purpose: 'GENERAL', group: { urn: staff.urn }, tasks: [], entities: [], projects: [], companies: [] });
  fake.addRecord(POST, { messageThread: { urn: standup.urn }, authorIdentity: { urn: kim.urn }, content: 'Done with the logo.', createdTimestamp: '2026-12-03T09:00:00' });

  return { fake, sam, kim, customer, delivery, sales, launch, page, copy, review, brief, comment, deal, customers, staff, customerMembership, question, hello, ask, standup };
}
