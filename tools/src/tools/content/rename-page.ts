/**
 * rename-page: moves an unpublished page to another path, through the core, keeping its URN, items, history and list
 * places. A published page is refused: renaming it would take it offline and publish it again, which a person does in
 * Baack. Links to the old path need changing (replace-in-content), and the site may need a redirect.
 */

import { applyRename, planRename, type RenameArgs } from '../../core/rename.ts';
import { checked, need, plan } from '../support.ts';
import type { Tool } from '../types.ts';
import { PAGE_OPTIONS, pageLocator } from './shared.ts';

export const renamePageTool: Tool = {
  name: 'rename-page',
  area: 'content',
  summary: 'Moves an unpublished page to another path, keeping its URN, items, history and list places.',
  options: {
    ...PAGE_OPTIONS,
    'to-path': { type: 'string', help: 'The new path, such as /sectors/veterinary.' },
  },
  write: true,
  async run(ctx, values, apply) {
    const args: RenameArgs = { entity: pageLocator(ctx, values), toPath: need(ctx, values, 'to-path'), viaDraft: false };
    const core = await planRename(ctx, args);
    const blocked = core.blocked.map((message) =>
      message.startsWith('A published entity')
        ? 'The page is published, and only an unpublished page is renamed here: renaming a published page takes it offline and publishes it again, which a publisher does in Baack.'
        : message,
    );
    const warnings = core.warnings.map((message) =>
      message.replace('a replace_in_content on their hrefs', 'replace-in-content on their addresses (--find <old path> --replace-with <new path>)'),
    );
    const made = plan(ctx, 'rename-page', args, { page: core.entity, from: core.from, to: core.to }, core.planId, { blocked, warnings });
    if (!apply) return made;
    checked(made, apply);
    const result = await applyRename(ctx, args, core.planId);
    return { applied: true, page: result.entity, from: result.from, to: result.to, undo: `rename-page --urn ${result.entity.urn} --to-path ${result.from}` };
  },
};
