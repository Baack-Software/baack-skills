/** The content area's tools. Each tool is in its own file in this folder; list them here. */

import type { Tool } from '../types.ts';
import { addItemTool } from './add-item.ts';
import { addToListTool } from './add-to-list.ts';
import { checkLinksTool } from './check-links.ts';
import { createPageTool } from './create-page.ts';
import { createTranslationTool } from './create-translation.ts';
import { getHistoryTool } from './get-history.ts';
import { getListTool } from './get-list.ts';
import { getPageTool } from './get-page.ts';
import { listDraftsTool } from './list-drafts.ts';
import { listListsTool } from './list-lists.ts';
import { listPagesTool } from './list-pages.ts';
import { pageWeightTool } from './page-weight.ts';
import { renamePageTool } from './rename-page.ts';
import { replaceInContentTool } from './replace-in-content.ts';
import { requestApprovalTool } from './request-approval.ts';
import { restoreVersionTool } from './restore-version.ts';
import { saveDraftsTool } from './save-drafts.ts';
import { setPublishedDateTool } from './set-published-date.ts';
import { uploadImageTool } from './upload-image.ts';

export const tools: Tool[] = [
  // Reads
  listPagesTool,
  getPageTool,
  getListTool,
  listListsTool,
  getHistoryTool,
  listDraftsTool,
  checkLinksTool,
  pageWeightTool,
  // Writes
  createPageTool,
  saveDraftsTool,
  addToListTool,
  requestApprovalTool,
  addItemTool,
  restoreVersionTool,
  createTranslationTool,
  uploadImageTool,
  replaceInContentTool,
  setPublishedDateTool,
  renamePageTool,
];
