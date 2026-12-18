import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { planAndApply, realWrites, tool } from './tool-helpers.ts';
import { MEMBERSHIP, POST, THREAD, company } from './work-community-fake.ts';

describe('groups and members', () => {
  it('lists groups with members by status, who is outside the team, and threads', async () => {
    const { fake } = company();
    const answer = await tool(fake, 'list-groups');
    const customers = answer.groups.find((g: any) => g.name === 'Customers');
    assert.deepEqual(customers.members, { ACTIVE: 2 });
    assert.equal(customers.activeOutsideTeam, 1);
    assert.equal(customers.internal, false);
    assert.equal(customers.threads, 1);
    assert.equal(answer.groups.find((g: any) => g.name === 'Staff').internal, true);
  });

  it("lists a group's members with their preferences, and who unsubscribed", async () => {
    const { fake } = company();
    const answer = await tool(fake, 'list-members', { group: 'Customers' });
    assert.equal(answer.count, 2);
    assert.deepEqual(answer.unsubscribed.email, ['Casey Customer']);
    assert.deepEqual(answer.unsubscribed.sms, ['Casey Customer', 'Sam Lee']);
    assert.equal(answer.outsideTeam, 1);
    assert.equal(answer.members[0].identity.label, 'Casey Customer');
    assert.equal(answer.members[0].identity.team, false);
  });
});

describe('save-membership', () => {
  it('invites a team member as PENDING_ACCEPTANCE with consent', async () => {
    const { fake, kim } = company();
    const values = { group: 'Customers', identity: kim.urn };
    const plan = await tool(fake, 'save-membership', values);
    assert.equal(realWrites(fake).length, 0);
    assert.equal(plan.outward, false);
    const applied = await tool(fake, 'save-membership', values, plan.planId);
    assert.equal(applied.membership.status, 'PENDING_ACCEPTANCE');
    assert.equal(applied.membership.enrollment, 'BY_MEMBER_WITH_CONSENT');
    assert.deepEqual(applied.membership.notifications, { inApp: 'SUBSCRIBED', email: 'UNSUBSCRIBED', sms: 'UNSUBSCRIBED' });
  });

  it('refuses to add someone without consent unless --without-consent, and then warns', async () => {
    const { fake, kim, customer } = company();
    await assert.rejects(tool(fake, 'save-membership', { group: 'Customers', identity: kim.urn, status: 'ACTIVE' }), { code: 'CONSENT_REQUIRED' });
    const values = { group: 'Customers', identity: kim.urn, 'without-consent': true };
    const { plan, applied } = await planAndApply(fake, 'save-membership', values);
    assert.ok(plan.warnings.some((w: string) => w.startsWith('WITHOUT CONSENT')));
    assert.equal(applied.membership.status, 'ACTIVE');
    assert.equal(applied.membership.enrollment, 'BY_OWNER_WITHOUT_CONSENT');
    await assert.rejects(tool(fake, 'save-membership', { group: 'Staff', identity: customer.urn, 'without-consent': true, 'email-notification': 'SUBSCRIBED' }), { code: 'CONSENT_REQUIRED' });
  });

  it('needs --confirm-outward to invite someone outside the team', async () => {
    const { fake, customer } = company();
    const values = { group: 'Staff', identity: customer.urn };
    const plan = await tool(fake, 'save-membership', values);
    assert.equal(plan.outward, true);
    await assert.rejects(tool(fake, 'save-membership', values, plan.planId), { code: 'CONFIRM_OUTWARD_REQUIRED' });
    assert.equal(realWrites(fake).length, 0);
    await tool(fake, 'save-membership', { ...values, 'confirm-outward': true }, plan.planId);
    assert.equal(fake.recordsAt(MEMBERSHIP).length, 5);
  });

  it('never reverses an opt-out or a member\'s block, and honours a new opt-out', async () => {
    const { fake, customer, customerMembership } = company();
    await assert.rejects(tool(fake, 'save-membership', { group: 'Customers', identity: customer.urn, 'email-notification': 'SUBSCRIBED' }), { code: 'OPT_OUT_KEPT' });
    const values = { group: 'Customers', identity: customer.urn, 'in-app-notification': 'UNSUBSCRIBED' };
    const { applied } = await planAndApply(fake, 'save-membership', values);
    assert.equal(applied.membership.notifications.inApp, 'UNSUBSCRIBED');
    fake.record<any>(MEMBERSHIP, customerMembership.urn)!.status = 'BLOCKED_BY_MEMBER';
    await assert.rejects(tool(fake, 'save-membership', { group: 'Customers', identity: customer.urn, status: 'ACTIVE' }), { code: 'MEMBER_BLOCKED' });
  });

  it('refuses an apply when the membership changed since the plan', async () => {
    const { fake, customer, customerMembership } = company();
    const values = { group: 'Customers', identity: customer.urn, status: 'BANNED_BY_OWNER' };
    const plan = await tool(fake, 'save-membership', values);
    assert.ok(plan.warnings.some((w: string) => w.startsWith('Bans')));
    fake.record<any>(MEMBERSHIP, customerMembership.urn)!.smsNotification = 'SUBSCRIBED';
    await assert.rejects(tool(fake, 'save-membership', { ...values, 'confirm-outward': true }, plan.planId), { code: 'PLAN_CHANGED' });
  });
});

describe('threads', () => {
  it('lists threads with the last post and whether the team replied last', async () => {
    const { fake, question, standup, page } = company();
    const answer = await tool(fake, 'list-threads');
    assert.deepEqual(answer.threads.map((t: any) => t.urn), [standup.urn, question.urn]);
    const q = answer.threads[1];
    assert.equal(q.teamRepliedLast, false);
    assert.equal(q.lastPost.by.label, 'Casey Customer');
    assert.equal(answer.waitingOnTeam, 1);
    assert.deepEqual((await tool(fake, 'list-threads', { unanswered: true })).threads.map((t: any) => t.urn), [question.urn]);
    assert.deepEqual((await tool(fake, 'list-threads', { page: page.urn })).threads.map((t: any) => t.urn), [question.urn]);
    assert.deepEqual((await tool(fake, 'list-threads', { group: 'Staff' })).threads.map((t: any) => t.urn), [standup.urn]);
  });

  it("answers a thread's posts in order with their authors and its reach", async () => {
    const { fake, question } = company();
    const answer = await tool(fake, 'get-thread', { thread: question.urn });
    assert.deepEqual(answer.posts.map((p: any) => [p.by.label, p.by.team, p.text]), [
      ['Sam Lee', true, 'Welcome, everyone.'],
      ['Casey Customer', false, 'Are you open on Sundays?'],
    ]);
    assert.deepEqual(answer.reach.outsideTeam, ['Casey Customer']);
    assert.equal(answer.reach.internal, false);
  });
});

describe('post-message', () => {
  it('warns and needs --confirm-outward in a group with members outside the team', async () => {
    const { fake, question, ask } = company();
    const values = { thread: question.urn, text: 'Yes, 10 to 4 on Sundays.', 'reply-to': ask.urn };
    const plan = await tool(fake, 'post-message', values);
    assert.equal(realWrites(fake).length, 0);
    assert.equal(plan.outward, true);
    assert.ok(plan.warnings.some((w: string) => w.startsWith('OUTSIDE THE TEAM') && w.includes('Casey Customer')));
    assert.equal(plan.replyTo.by.label, 'Casey Customer');
    await assert.rejects(tool(fake, 'post-message', values, plan.planId), { code: 'CONFIRM_OUTWARD_REQUIRED' });
    assert.equal(realWrites(fake).length, 0);
    const applied = await tool(fake, 'post-message', { ...values, 'confirm-outward': true }, plan.planId);
    const post = fake.record<any>(POST, applied.post)!;
    assert.equal(post.authorIdentity.urn, fake.identityUrn);
    assert.equal(post.replyTo.urn, ask.urn);
    const again = await tool(fake, 'post-message', values);
    assert.equal(again.alreadyPosted, applied.post);
    assert.equal(again.outward, false);
  });

  it('posts in an internal group without confirmation, and starts a thread', async () => {
    const { fake, standup } = company();
    await planAndApply(fake, 'post-message', { thread: standup.urn, text: 'Thanks Kim.' });
    const { applied } = await planAndApply(fake, 'post-message', { group: 'Staff', name: 'Holidays', text: 'Who is in over Christmas?' });
    assert.equal(fake.record<any>(THREAD, applied.thread)!.name, 'Holidays');
  });

  it('refuses a reply to a post in another thread, and an apply after the thread moved on', async () => {
    const { fake, standup, ask, question } = company();
    const plan = await tool(fake, 'post-message', { thread: standup.urn, text: 'Hi', 'reply-to': ask.urn });
    await assert.rejects(tool(fake, 'post-message', { thread: standup.urn, text: 'Hi', 'reply-to': ask.urn }, plan.planId), { code: 'PLAN_BLOCKED' });
    const values = { thread: question.urn, text: 'Yes.' };
    const first = await tool(fake, 'post-message', values);
    fake.addRecord(POST, { messageThread: { urn: question.urn }, authorIdentity: { urn: 'urn:identity:x' }, content: 'Hello?', createdTimestamp: '2026-12-04T09:00:00' });
    await assert.rejects(tool(fake, 'post-message', { ...values, 'confirm-outward': true }, first.planId), { code: 'PLAN_CHANGED' });
  });
});
