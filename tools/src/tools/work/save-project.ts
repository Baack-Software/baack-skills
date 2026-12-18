/**
 * `baack work save-project`: creates a project, or renames one or moves its due date. A new project whose name a
 * project already has is that project, so an apply that stopped part way can be planned again.
 */

import { Endpoint } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, plan, str, toApiTimestamp, write } from '../support.ts';
import type { Tool } from '../types.ts';
import { allProjects, type ProjectRecord } from './common.ts';

export const saveProject: Tool = {
  name: 'save-project',
  area: 'work',
  summary: 'Creates a project, or changes its name or due date',
  write: true,
  options: {
    urn: { type: 'string', help: 'The project to change. Without it, a new project (or the one with this name)' },
    name: { type: 'string', help: "The project's name" },
    due: { type: 'string', help: 'Due date (2026-12-31), or "none"' },
  },
  async run(ctx, values, apply) {
    const urn = str(ctx, values, 'urn');
    const name = str(ctx, values, 'name')?.trim();
    const dueText = str(ctx, values, 'due');
    const due = dueText === undefined ? undefined : dueText === '' || dueText.toLowerCase() === 'none' ? null : toApiTimestamp(dueText, 'due');
    if (!urn && !name) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --name for a new project, or --urn to change one.');
    const projects = await allProjects(ctx);
    const warnings: string[] = [];
    let current: ProjectRecord | undefined;
    if (urn) current = projects.find((p) => p.urn === urn) ?? (await ctx.client.read<ProjectRecord>(Endpoint.PROJECT, urn));
    else {
      current = projects.find((p) => (p.name ?? '').toLowerCase() === name!.toLowerCase());
      if (current) warnings.push(`A project is already called "${current.name}" (${current.urn}): this plan changes it rather than creating another.`);
    }
    if (name && current && name.toLowerCase() !== (current.name ?? '').toLowerCase()) {
      const clash = projects.find((p) => p.urn !== current!.urn && (p.name ?? '').toLowerCase() === name.toLowerCase());
      if (clash) warnings.push(`Another project is already called "${clash.name}" (${clash.urn}).`);
    }
    const changes: { field: string; before: unknown; after: unknown }[] = [];
    const fields: Record<string, unknown> = {};
    if (name !== undefined && name !== current?.name) {
      changes.push({ field: 'name', before: current?.name ?? null, after: name });
      fields['name'] = name;
    }
    if (due !== undefined && ((current?.dueTimestamp ?? null)?.slice(0, 19) ?? null) !== due) {
      changes.push({ field: 'due', before: current?.dueTimestamp ?? null, after: due });
      fields['dueTimestamp'] = due;
    }
    const action = !current ? 'create' : changes.length ? 'update' : 'unchanged';
    const made = plan(
      ctx,
      'save-project',
      { urn, name, due },
      { action, project: { urn: current?.urn ?? null, name: name ?? current?.name ?? null }, changes },
      current ?? null,
      { warnings },
    );
    if (!apply) return made;
    checked(made, apply);
    let savedUrn = current?.urn;
    if (action === 'create') {
      const owner = await ctx.company();
      const created = await write(ctx, { tool: 'save-project', planId: apply, action: 'create', endpoint: Endpoint.PROJECT }, () =>
        ctx.client.create<ProjectRecord>(Endpoint.PROJECT, { owner: { urn: owner }, ...fields }),
      );
      savedUrn = created.urn;
    } else if (action === 'update') {
      const fresh = await ctx.client.read<ProjectRecord>(Endpoint.PROJECT, current!.urn);
      await write(ctx, { tool: 'save-project', planId: apply, action: 'update', endpoint: Endpoint.PROJECT, urn: current!.urn, before: fresh }, () =>
        ctx.client.update<ProjectRecord>(Endpoint.PROJECT, current!.urn, { ...fresh, ...fields }),
      );
    }
    const after = savedUrn ? await ctx.client.read<ProjectRecord>(Endpoint.PROJECT, savedUrn) : undefined;
    return { applied: true, planId: apply, action, project: { urn: after?.urn ?? null, name: after?.name ?? null, due: after?.dueTimestamp ?? null }, changes };
  },
};
