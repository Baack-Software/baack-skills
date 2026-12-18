/** The billing area's tools. Each tool is in its own file in this folder; list them here. */

import type { Tool } from '../types.ts';
import { draftInvoice } from './draft-invoice.ts';
import { getInvoice } from './get-invoice.ts';
import { listInvoices } from './list-invoices.ts';

export const tools: Tool[] = [listInvoices, getInvoice, draftInvoice];
