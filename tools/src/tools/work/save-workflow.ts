/**
 * `baack work save-workflow`: creates a workflow with its stages, or adds, renames and reorders an existing one's
 * stages. A stage that any task or deal is in is never removed: the plan is refused and lists them. A workflow deals
 * also use is a sales pipeline too, and the plan says so.
 *
 * The API's spec marks a workflow's `stages` as ignored on update: apply reads the workflow back and says if the
 * stages didn't change, rather than claiming they did.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, list, plan, str, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { allDeals, allTasks, allWorkflows, findWorkflow, isOpen, stagesInOrder, type WorkflowRecord } from './common.ts';

interface StageWanted {
  urn?: string;
  name: string;
}

export const saveWorkflow: Tool = {
  name: 'save-workflow',
  area: 'work',
  summary: "Creates a workflow, or adds, renames and reorders its stages; never removes a stage tasks or deals use",
  write: true,
  options: {
    workflow: { type: 'string', help: 'The workflow to change (URN or name). Without it, a new workflow called --name' },
    name: { type: 'string', help: "A new workflow's name, or a new name for --workflow" },
    'add-stage': { type: 'string', multiple: true, help: 'Add a stage at the end (repeat, in order)' },
    'rename-stage': { type: 'string', multiple: true, help: 'Rename a stage: "Old name=New name"' },
    'stage-order': { type: 'string', multiple: true, help: 'Stage names in the order wanted (repeat); stages not named keep their order after them' },
  },
  async run(ctx, values, apply) {
    const workflowText = str(ctx, values, 'workflow');
    const name = str(ctx, values, 'name')?.trim();
    const adds = list(ctx, values, 'add-stage').map((s) => s.trim()).filter(Boolean);
    const renames = list(ctx, values, 'rename-stage').map((pair) => {
      const [from, to] = pair.split('=').map((s) => s.trim());
      if (!from || !to) throw new BaackMcpError('BAD_ARGUMENT', `--rename-stage is "Old name=New name": ${pair}`);
      return { from, to };
    });
    const order = list(ctx, values, 'stage-order').map((s) => s.trim());
    const fullList = Array.isArray(ctx.input['stages'])
      ? (ctx.input['stages'] as unknown[]).map((raw): StageWanted => (typeof raw === 'string' ? { name: raw } : { urn: (raw as StageWanted).urn, name: String((raw as StageWanted).name ?? '') }))
      : undefined;

    const [workflows, tasks, deals] = await Promise.all([allWorkflows(ctx), allTasks(ctx), allDeals(ctx)]);
    const warnings: string[] = [];
    const blocked: string[] = [];
    let current: WorkflowRecord | undefined;
    if (workflowText) current = findWorkflow(workflows, workflowText);
    else {
      if (!name) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --name for a new workflow, or --workflow to change one.');
      current = workflows.find((w) => (w.name ?? '').toLowerCase() === name.toLowerCase());
      if (current) warnings.push(`A workflow is already called "${current.name}" (${current.urn}): this plan changes it rather than creating another.`);
    }

    const before = current ? stagesInOrder(current).map((s): StageWanted => ({ urn: s.urn, name: s.name ?? '' })) : [];
    const find = (stages: StageWanted[], stageName: string) => stages.find((s) => s.name.toLowerCase() === stageName.toLowerCase());
    let after: StageWanted[];
    if (fullList) {
      after = fullList.map((wanted) => {
        const match = (wanted.urn && before.find((s) => s.urn === wanted.urn)) || find(before, wanted.name);
        return match ? { urn: match.urn!, name: wanted.name || match.name } : { name: wanted.name };
      });
    } else {
      after = before.map((s) => ({ ...s }));
      for (const { from, to } of renames) {
        const stage = find(after, from);
        if (!stage) throw new BaackMcpError('STAGE_NOT_FOUND', `${current?.name ?? 'The workflow'} has no stage called ${from}.`);
        stage.name = to;
      }
      for (const add of adds) if (!find(after, add)) after.push({ name: add });
      if (order.length) {
        const ordered: StageWanted[] = [];
        for (const stageName of order) {
          const stage = find(after, stageName);
          if (!stage) throw new BaackMcpError('STAGE_NOT_FOUND', `--stage-order names ${stageName}, which isn't a stage.`);
          if (!ordered.includes(stage)) ordered.push(stage);
        }
        after = [...ordered, ...after.filter((s) => !ordered.includes(s))];
      }
    }
    if (!after.length) throw new BaackMcpError('MISSING_ARGUMENT', 'A workflow needs at least one stage: give --add-stage.');
    const names = after.map((s) => s.name.toLowerCase());
    if (after.some((s) => !s.name)) throw new BaackMcpError('BAD_ARGUMENT', 'Every stage needs a name.');
    if (new Set(names).size !== names.length) blocked.push('Two stages would have the same name.');

    const removed = before.filter((s) => !after.some((a) => a.urn === s.urn));
    for (const stage of removed) {
      const usingTasks = tasks.filter((t) => t.workflowStage?.urn === stage.urn);
      const usingDeals = deals.filter((d) => d.workflowStage?.urn === stage.urn);
      if (usingTasks.length || usingDeals.length) {
        blocked.push(
          `The stage "${stage.name}" is in use, so it can't be removed: ` +
            [...usingTasks.map((t) => `task "${t.title}" (${t.urn})`), ...usingDeals.map((d) => `deal "${d.title}" (${d.urn})`)].join(', ') +
            '. Move them to another stage first, or keep the stage.',
        );
      } else warnings.push(`Removes the stage "${stage.name}" (no task or deal is in it).`);
    }

    const stageUrns = before.map((s) => s.urn!);
    const taskCount = tasks.filter((t) => stageUrns.includes(t.workflowStage?.urn ?? '')).length;
    const dealCount = deals.filter((d) => stageUrns.includes(d.workflowStage?.urn ?? '')).length;
    const openTasks = tasks.filter((t) => isOpen(t) && stageUrns.includes(t.workflowStage?.urn ?? '')).length;
    const stagesChange = JSON.stringify(before) !== JSON.stringify(after);
    if (current && stagesChange) {
      if (dealCount) warnings.push(`Deals also use this workflow (${dealCount} deals): changing its stages changes the sales pipeline as well as tasks.`);
      if (taskCount) warnings.push(`${taskCount} tasks (${openTasks} open) are in this workflow's stages: the change affects everyone's work.`);
      warnings.push("The API's spec says a workflow's stages are ignored on update: apply reads the workflow back and says if they didn't change.");
    }

    const changes: { field: string; before: unknown; after: unknown }[] = [];
    if (name && name !== current?.name) changes.push({ field: 'name', before: current?.name ?? null, after: name });
    if (stagesChange || !current) {
      changes.push({ field: 'stages', before: before.map((s) => s.name), after: after.map((s) => s.name) });
    }
    const stagePlan = after.map((stage, index) => {
      const old = stage.urn ? before.find((s) => s.urn === stage.urn) : undefined;
      const oldIndex = old ? before.indexOf(old) : -1;
      return {
        name: stage.name,
        order: index,
        change: !old ? 'add' : old.name !== stage.name ? `rename from "${old.name}"` : oldIndex !== index ? `move from ${oldIndex}` : 'same',
      };
    });
    const action = !current ? 'create' : changes.length ? 'update' : 'unchanged';
    const made = plan(
      ctx,
      'save-workflow',
      { workflow: workflowText, name, adds, renames, order, fullList },
      {
        action,
        workflow: { urn: current?.urn ?? null, name: name ?? current?.name ?? null },
        changes,
        stages: stagePlan,
        removed: removed.map((s) => s.name),
        usedBy: { tasks: taskCount, openTasks, deals: dealCount },
      },
      { current: current ?? null, using: { taskCount, dealCount } },
      { blocked, warnings },
    );
    if (!apply) return made;
    checked(made, apply);

    const body = (base: Record<string, unknown>) => ({
      ...base,
      name: name ?? current?.name,
      stages: after.map((stage, index) => ({ ...(stage.urn ? { urn: stage.urn } : {}), name: stage.name, order: index })),
    });
    let urn = current?.urn;
    if (action === 'create') {
      const owner = await ctx.company();
      const created = await write(ctx, { tool: 'save-workflow', planId: apply, action: 'create', endpoint: Endpoint.WORKFLOW }, () =>
        ctx.client.create<WorkflowRecord>(Endpoint.WORKFLOW, body({ owner: { urn: owner } })),
      );
      urn = created.urn;
    } else if (action === 'update') {
      const fresh = await ctx.client.read<WorkflowRecord>(Endpoint.WORKFLOW, current!.urn);
      await write(ctx, { tool: 'save-workflow', planId: apply, action: 'update', endpoint: Endpoint.WORKFLOW, urn: current!.urn, before: fresh }, () =>
        ctx.client.update<WorkflowRecord>(Endpoint.WORKFLOW, current!.urn, body(fresh)),
      );
    }
    const saved = await ctx.client.read<WorkflowRecord>(Endpoint.WORKFLOW, urn!);
    const savedStages = stagesInOrder(saved).map((s) => s.name ?? '');
    const notApplied = [
      ...(name && saved.name !== name ? ['name'] : []),
      ...(JSON.stringify(savedStages) !== JSON.stringify(after.map((s) => s.name)) ? ['stages'] : []),
    ];
    return {
      applied: true,
      planId: apply,
      action,
      workflow: { urn: saved.urn, name: saved.name ?? null, stages: stagesInOrder(saved).map((s) => ({ urn: s.urn, name: s.name ?? null, order: s.order ?? null })) },
      changes,
      ...(notApplied.length
        ? { notApplied, note: "The API answered without these changes (its spec says stages are ignored on update). Change the stages in Baack's console, or ask Baack how." }
        : {}),
    };
  },
};
