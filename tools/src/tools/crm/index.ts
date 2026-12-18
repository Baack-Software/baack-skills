/** The crm area's tools. Each tool is in its own file in this folder; list them here. */

import type { Tool } from '../types.ts';
import { convertLead } from './convert-lead.ts';
import { findContacts } from './find-contacts.ts';
import { getContact } from './get-contact.ts';
import { getDeal } from './get-deal.ts';
import { listDeals } from './list-deals.ts';
import { listLeads } from './list-leads.ts';
import { listPipelines } from './list-pipelines.ts';
import { saveContact } from './save-contact.ts';
import { saveDeal } from './save-deal.ts';
import { saveLead } from './save-lead.ts';

export const tools: Tool[] = [findContacts, getContact, saveContact, listLeads, saveLead, convertLead, listDeals, getDeal, saveDeal, listPipelines];
