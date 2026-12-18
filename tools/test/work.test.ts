import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { planAndApply, realWrites, tool } from './tool-helpers.ts';
import { GROUP, LOG, NOTIFICATION, POST, PROJECT, T, THREAD, WORKFLOW, company } from './work-community-fake.ts';

describe('list-tasks', () => {
  it('lists open tasks by due date, with names, blockers and what each blocks', async () => {
    const { fake, copy, review } = company();
    const answer = await tool(fake, 'list-tasks');
    assert.deepEqual(answer.tasks.map((t: any) => t.urn), [copy.urn, review.urn]);
    const first = answer.tasks[0];
    assert.equal(first.assignee.label, 'Sam Lee');
    assert.equal(first.project.name, 'Launch');
    assert.deepEqual(first.stage, { urn: 'urn:stage:doing', name: 'Doing', workflow: 'Delivery' });
    assert.equal(first.overdue, true);
    assert.deepEqual(first.blocking.map((b: any) => b.title), ['Review the vets page']);
    assert.equal(answer.tasks[1].blockedBy[0].title, 'Write the vets page copy');
    assert.equal(realWrites(fake).length, 0);
  });

  it('filters by assignee, project, stage, priority, overdue, page and closed', async () => {
    const { fake, copy, review, brief, sam } = company();
    const urns = async (values: Record<string, unknown>) => (await tool(fake, 'list-tasks', values as any)).tasks.map((t: any) => t.urn);
    assert.deepEqual(await urns({ assignee: sam.urn }), [copy.urn]);
    assert.deepEqual(await urns({ assignee: 'me', 'include-closed': true }), [brief.urn]);
    assert.deepEqual(await urns({ project: 'launch' }), [copy.urn, review.urn]);
    assert.deepEqual(await urns({ stage: 'To do' }), [review.urn]);
    assert.deepEqual(await urns({ priority: 'low,high' }), [review.urn]);
    assert.deepEqual(await urns({ overdue: true }), [copy.urn]);
    assert.deepEqual(await urns({ 'link-page': ['/sectors/vets'] }), [copy.urn]);
    assert.deepEqual(await urns({ status: 'COMPLETED' }), [brief.urn]);
    assert.deepEqual(await urns({ 'due-after': '2026-12-10' }), [review.urn]);
    await assert.rejects(tool(fake, 'list-tasks', { status: 'DONE' }), { code: 'BAD_ARGUMENT' });
    await assert.rejects(tool(fake, 'list-tasks', { stage: 'Done' }), { code: 'AMBIGUOUS_STAGE' });
  });
});

describe('get-task', () => {
  it('answers the task with its log, comments, blockers and its workflow stages', async () => {
    const { fake, copy, review, comment } = company();
    const answer = await tool(fake, 'get-task', { urn: copy.urn });
    assert.equal(answer.task.description, 'First draft');
    assert.deepEqual(answer.comments.map((c: any) => c.urn), [comment.urn]);
    assert.equal(answer.comments[0].by.label, 'Sam Lee');
    assert.deepEqual(answer.log.map((e: any) => e.activity), ['PRIORITY_MEDIUM', 'COMMENT_ADDED']);
    assert.deepEqual(answer.task.blocking.map((b: any) => b.urn), [review.urn]);
    assert.deepEqual(answer.workflow.stages.map((s: any) => [s.name, s.current]), [['To do', false], ['Doing', true], ['Review', false], ['Done', false]]);
  });
});

describe('save-task', () => {
  it('plans without writing, then applies each field and the reason as a comment', async () => {
    const { fake, copy } = company();
    const values = { urn: copy.urn, priority: 'high', due: '2026-12-12', reason: 'Blocks the review for the launch.' };
    const planned = await tool(fake, 'save-task', values);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(planned.tasks[0].changes, [
      { field: 'priority', before: 'MEDIUM', after: 'HIGH' },
      { field: 'due', before: '2026-12-05T17:00:00', after: '2026-12-12T17:00:00' },
    ]);
    const applied = await tool(fake, 'save-task', values, planned.planId);
    assert.equal(applied.tasks[0].notApplied, undefined);
    const saved = fake.record<any>(T, copy.urn)!;
    assert.equal(saved.priority, 'HIGH');
    assert.equal(saved.title, 'Write the vets page copy');
    const logs = fake.recordsAt<any>(LOG).filter((l) => l.comment === 'Blocks the review for the launch.');
    assert.equal(logs.length, 1);
    assert.equal(logs[0].activity, 'COMMENT_ADDED');
    // Planned again, nothing is left to do.
    const again = await tool(fake, 'save-task', values);
    assert.equal(again.tasks[0].action, 'unchanged');
    assert.equal(again.tasks[0].reason.alreadySaved, true);
  });

  it('refuses an apply when the task changed since the plan', async () => {
    const { fake, copy } = company();
    const planned = await tool(fake, 'save-task', { urn: copy.urn, priority: 'HIGH' });
    fake.record<any>(T, copy.urn)!.title = 'Changed by someone';
    await assert.rejects(tool(fake, 'save-task', { urn: copy.urn, priority: 'HIGH' }, planned.planId), { code: 'PLAN_CHANGED' });
    await assert.rejects(tool(fake, 'save-task', { urn: copy.urn, priority: 'HIGH' }).then((p) => tool(fake, 'save-task', { urn: copy.urn, priority: 'LOW' }, p.planId)), { code: 'PLAN_CHANGED' });
  });

  it('creates tasks from --input in one plan, with project, stage, links and blockers by name', async () => {
    const { fake, copy, launch, sam } = company();
    const input = {
      tasks: [
        { title: 'Send the proofs', due: '2026-12-18', project: 'Launch', stage: 'To do', workflow: 'Delivery', assignee: sam.urn, blockedBy: [copy.urn], links: { pages: ['/sectors/vets'] } },
        { urn: copy.urn, status: 'COMPLETED', reason: 'Copy approved.' },
      ],
    };
    const { plan, applied } = await planAndApply(fake, 'save-task', {}, input);
    assert.deepEqual(plan.counts, { create: 1, update: 1, unchanged: 0, comments: 1 });
    assert.ok(plan.warnings.some((w: string) => w.includes('bulk change')));
    assert.ok(plan.warnings.some((w: string) => w.includes('notifies no one')));
    const created = fake.record<any>(T, applied.tasks[0].urn)!;
    assert.equal(created.project.urn, launch.urn);
    assert.equal(created.workflowStage.urn, 'urn:stage:todo');
    assert.deepEqual(created.blockedBy, [{ urn: copy.urn }]);
    assert.equal(created.associatedEntities.length, 1);
    assert.equal(created.owner.urn, fake.company);
    assert.equal(fake.record<any>(T, copy.urn)!.status, 'COMPLETED');
  });

  it('gives a new task a status and a priority, since the API refuses one without', async () => {
    const { fake } = company();
    const { plan, applied } = await planAndApply(fake, 'save-task', { title: 'Book the photographer', due: '2026-12-18' });
    assert.ok(plan.tasks[0].changes.some((c: { field: string; after: unknown }) => c.field === 'status' && c.after === 'PENDING'));
    assert.equal(fake.record<any>(T, applied.tasks[0].urn)!.status, 'PENDING');
    assert.equal(fake.record<any>(T, applied.tasks[0].urn)!.priority, 'NONE');
  });

  it('treats a new task with an open task\'s title as that task, so a stopped apply can run again', async () => {
    const { fake, copy } = company();
    const planned = await tool(fake, 'save-task', { title: 'Write the vets page copy', due: '2026-12-05' });
    assert.equal(planned.tasks[0].action, 'unchanged');
    assert.equal(planned.tasks[0].urn, copy.urn);
  });

  it('refuses a new task without a due date, a loop, and unknown values', async () => {
    const { fake, copy, review } = company();
    await assert.rejects(tool(fake, 'save-task', { title: 'Something new' }), { code: 'MISSING_DUE' });
    await assert.rejects(tool(fake, 'save-task', { urn: copy.urn, priority: 'urgent' }), { code: 'BAD_ARGUMENT' });
    await assert.rejects(tool(fake, 'save-task', { urn: copy.urn, project: 'Nope' }), { code: 'PROJECT_NOT_FOUND' });
    const loop = await tool(fake, 'save-task', { urn: copy.urn, 'blocked-by': [review.urn] });
    assert.equal(loop.blocked.length, 1);
    await assert.rejects(tool(fake, 'save-task', { urn: copy.urn, 'blocked-by': [review.urn] }, loop.planId), { code: 'PLAN_BLOCKED' });
  });

  it('takes a finished blocker off, and warns when one is unfinished', async () => {
    const { fake, copy, review } = company();
    const plan = await tool(fake, 'save-task', { urn: review.urn, 'remove-blocked-by': [copy.urn] });
    assert.ok(plan.warnings.some((w: string) => w.includes('unfinished blocker')));
    await tool(fake, 'save-task', { urn: review.urn, 'remove-blocked-by': [copy.urn] }, plan.planId);
    assert.deepEqual(fake.record<any>(T, review.urn)!.blockedBy, []);
  });

  it('keeps the stage of a task it changes, though the API clears it', async () => {
    const { fake, copy } = company();
    const { plan, applied } = await planAndApply(fake, 'save-task', { urn: copy.urn, priority: 'HIGH' });
    assert.deepEqual(plan.tasks[0].changes.map((c: any) => c.field), ['priority']);
    const saved = fake.record<any>(T, copy.urn)!;
    assert.equal(saved.workflowStage.urn, 'urn:stage:doing');
    assert.equal(saved.priority, 'HIGH');
    assert.equal(applied.tasks[0].stageRestored, true);
    assert.equal(applied.tasks[0].notApplied, undefined);
  });

  it('moves and clears a stage with one update', async () => {
    const { fake, copy } = company();
    const puts = () => fake.writes().filter((w) => w.method === 'PUT').length;
    const moved = await planAndApply(fake, 'save-task', { urn: copy.urn, stage: 'Review' });
    assert.equal(fake.record<any>(T, copy.urn)!.workflowStage.urn, 'urn:stage:review');
    assert.equal(moved.applied.tasks[0].stageRestored, undefined);
    await planAndApply(fake, 'save-task', { urn: copy.urn, stage: 'none' });
    assert.equal(fake.record<any>(T, copy.urn)!.workflowStage, null);
    assert.equal(puts(), 2);
  });

  it('says so when the stage is lost and can\'t be put back', async () => {
    const { fake, copy } = company();
    fake.handlers.push((method, url, body, f) => {
      if (method !== 'PUT' || !url.pathname.startsWith(T)) return undefined;
      return f.addRecord(T, { ...body, workflowStage: null, urn: copy.urn });
    });
    const { applied } = await planAndApply(fake, 'save-task', { urn: copy.urn, priority: 'HIGH' });
    assert.deepEqual(applied.tasks[0].notApplied, ['workflowStage']);
    assert.equal(applied.tasks[0].stageRestored, undefined);
  });

  it('says so when the reason isn\'t in the task\'s log', async () => {
    const { fake, copy } = company();
    fake.unlinkComments = true;
    const { applied } = await planAndApply(fake, 'save-task', { urn: copy.urn, priority: 'HIGH', reason: 'For the launch.' });
    assert.equal(applied.tasks[0].comment, undefined);
    assert.match(applied.tasks[0].commentNotShown, /isn't in the task's log/);
  });
});

describe('comment-on-task', () => {
  it('plans, then adds a reply to a log entry', async () => {
    const { fake, copy, comment } = company();
    const values = { urn: copy.urn, text: 'Prices are in the brief.', 'reply-to': comment.urn };
    const { plan } = await planAndApply(fake, 'comment-on-task', values);
    assert.equal(plan.replyTo.comment, 'Waiting on prices');
    const saved = fake.recordsAt<any>(LOG).find((l) => l.comment === 'Prices are in the brief.')!;
    assert.equal(saved.replyTo.urn, comment.urn);
    assert.equal(saved.identity.urn, fake.identityUrn);
  });

  it('says so when the comment isn\'t in the task\'s log', async () => {
    const { fake, copy } = company();
    const linked = await planAndApply(fake, 'comment-on-task', { urn: copy.urn, text: 'Shown.' });
    assert.equal(linked.applied.commentNotShown, undefined);
    fake.unlinkComments = true;
    const { applied } = await planAndApply(fake, 'comment-on-task', { urn: copy.urn, text: 'Prices are in the brief.' });
    assert.equal(applied.applied, false);
    assert.match(applied.commentNotShown, /isn't in the task's log/);
  });

  it('refuses a reply to an entry of another task', async () => {
    const { fake, review, comment } = company();
    const plan = await tool(fake, 'comment-on-task', { urn: review.urn, text: 'Hm', 'reply-to': comment.urn });
    await assert.rejects(tool(fake, 'comment-on-task', { urn: review.urn, text: 'Hm', 'reply-to': comment.urn }, plan.planId), { code: 'PLAN_BLOCKED' });
    assert.equal(realWrites(fake).length, 0);
  });
});

describe('projects', () => {
  it('lists projects with task counts', async () => {
    const { fake } = company();
    const answer = await tool(fake, 'list-projects');
    assert.deepEqual(answer.projects[0].tasks, { open: 2, overdue: 1, blocked: 1, completed: 0, closed: 0 });
  });

  it('creates a project, and a second plan with the same name changes nothing', async () => {
    const { fake } = company();
    const { plan, applied } = await planAndApply(fake, 'save-project', { name: 'Winter campaign', due: '2027-01-31' });
    assert.equal(plan.action, 'create');
    assert.equal(fake.record<any>(PROJECT, applied.project.urn)!.dueTimestamp, '2027-01-31T17:00:00');
    const again = await tool(fake, 'save-project', { name: 'Winter campaign', due: '2027-01-31' });
    assert.equal(again.action, 'unchanged');
  });
});

describe('workflows', () => {
  it('lists stages in order, with the tasks and deals in each', async () => {
    const { fake } = company();
    const answer = await tool(fake, 'list-workflows', { 'used-by': 'all' });
    const delivery = answer.workflows.find((w: any) => w.name === 'Delivery');
    assert.deepEqual(delivery.selectedBy, ['tasks', 'deals']);
    assert.deepEqual(delivery.usage, { tasks: { open: 2, total: 2 }, deals: { open: 1, total: 1 } });
    assert.deepEqual(delivery.stages.find((s: any) => s.name === 'Review').deals, { open: 1, total: 1 });
  });

  it('adds and renames stages, saying deals use the workflow too', async () => {
    const { fake, delivery } = company();
    const values = { workflow: 'Delivery', 'add-stage': ['Live'], 'rename-stage': ['Doing=Writing'], 'stage-order': ['To do', 'Writing', 'Review', 'Done', 'Live'] };
    const plan = await tool(fake, 'save-workflow', values);
    assert.equal(realWrites(fake).length, 0);
    assert.ok(plan.warnings.some((w: string) => w.startsWith('Deals also use this workflow')));
    const applied = await tool(fake, 'save-workflow', values, plan.planId);
    assert.equal(applied.notApplied, undefined);
    const saved = fake.record<any>(WORKFLOW, delivery.urn)!;
    assert.deepEqual(saved.stages.map((s: any) => s.name), ['To do', 'Writing', 'Review', 'Done', 'Live']);
    assert.equal(saved.stages[1].urn, 'urn:stage:doing');
  });

  it('refuses to remove a stage that tasks or deals are in, and lists them', async () => {
    const { fake } = company();
    const input = { stages: ['To do', 'Doing', 'Done'] };
    const plan = await tool(fake, 'save-workflow', { workflow: 'Delivery' }, undefined, input);
    assert.match(plan.blocked[0], /Review.*deal "Acme vets"/);
    await assert.rejects(tool(fake, 'save-workflow', { workflow: 'Delivery' }, plan.planId, input), { code: 'PLAN_BLOCKED' });
  });

  it('says so when the API ignores the stages on update', async () => {
    const { fake, sales } = company();
    fake.handlers.push((method, url, body, f) => {
      if (method !== 'PUT' || !url.pathname.startsWith(WORKFLOW)) return undefined;
      const before = f.record<any>(WORKFLOW, sales.urn)!;
      return f.addRecord(WORKFLOW, { ...body, stages: before.stages, urn: sales.urn });
    });
    const values = { workflow: 'Sales', 'add-stage': ['Proposal'] };
    const { applied } = await planAndApply(fake, 'save-workflow', values);
    assert.deepEqual(applied.notApplied, ['stages']);
  });

  it('creates a workflow with its stages', async () => {
    const { fake } = company();
    const { applied } = await planAndApply(fake, 'save-workflow', { name: 'Hiring', 'add-stage': ['Applied', 'Interview', 'Offer'] });
    assert.deepEqual(applied.workflow.stages.map((s: any) => s.name), ['Applied', 'Interview', 'Offer']);
  });
});

describe('notify and get-inbox', () => {
  it('plans the recipients and text, then creates the internal group, the thread, the post and a notification', async () => {
    const { fake, copy, sam } = company();
    const values = { recipient: [sam.urn], text: 'The vets copy is yours now: due Friday.', task: [copy.urn] };
    const plan = await tool(fake, 'notify', values);
    assert.equal(realWrites(fake).length, 0);
    assert.deepEqual(plan.recipients, [{ urn: sam.urn, label: 'Sam Lee', team: true }]);
    assert.equal(plan.group.create, true);
    assert.ok(plan.warnings.some((w: string) => w.includes('Team notifications')));
    assert.equal(plan.thread.purpose, 'TASK_DISCUSSION');
    const applied = await tool(fake, 'notify', values, plan.planId);
    assert.equal(fake.record<any>(GROUP, applied.group)!.name, 'Team notifications');
    const thread = fake.record<any>(THREAD, applied.thread)!;
    assert.deepEqual(thread.tasks, [{ urn: copy.urn }]);
    assert.equal(fake.record<any>(POST, applied.post)!.authorIdentity.urn, fake.identityUrn);
    assert.equal(fake.recordsAt<any>(NOTIFICATION).filter((n) => n.identity.urn === sam.urn).length, 1);

    const again = await tool(fake, 'notify', values);
    assert.equal(again.group.create, false);
    assert.equal(again.thread.urn, applied.thread);
    assert.equal(again.post.alreadyPosted, applied.post);
    assert.deepEqual(again.notifications, [{ recipient: sam.urn, action: 'already notified' }]);

    const inbox = await tool(fake, 'get-inbox', { identity: sam.urn });
    assert.equal(inbox.count, 1);
    assert.equal(inbox.notifications[0].lastPost.text, 'The vets copy is yours now: due Friday.');
    assert.equal(inbox.notifications[0].thread.name, 'Task: Write the vets page copy');
  });

  it('needs --confirm-outward for someone outside the team', async () => {
    const { fake, customer } = company();
    const values = { recipient: [customer.urn], text: 'Hello' };
    const plan = await tool(fake, 'notify', values);
    assert.equal(plan.outward, true);
    await assert.rejects(tool(fake, 'notify', values, plan.planId), { code: 'CONFIRM_OUTWARD_REQUIRED' });
    assert.equal(realWrites(fake).length, 0);
    await tool(fake, 'notify', { ...values, 'confirm-outward': true }, plan.planId);
    assert.equal(fake.recordsAt(NOTIFICATION).length, 1);
  });

  it('answers an empty inbox for me', async () => {
    const { fake } = company();
    const inbox = await tool(fake, 'get-inbox');
    assert.equal(inbox.identity.urn, fake.identityUrn);
    assert.equal(inbox.count, 0);
  });
});
