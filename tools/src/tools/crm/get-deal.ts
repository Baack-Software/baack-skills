/**
 * get-deal: one deal, to prepare for a call or decide what's next: its stage among its own workflow's stages, its
 * contacts (with the email and telephone a call needs), companies, the lead it came from, its page, the open tasks
 * linked to its contacts or companies, and its invoices.
 */

import { Endpoint, type Deal, type Identity, type Lead, type PaymentInvoice } from '@baack-software/baack-ts-client';
import { nameLinks, need } from '../support.ts';
import type { Tool } from '../types.ts';
import {
  daysSince,
  DEAL_LINKS,
  dealSummary,
  invoiceSummary,
  invoices,
  invoicesLinked,
  nameOf,
  openTasksLinked,
  optional,
  readRecord,
  stageIndex,
  stagesInOrder,
  TASK_LINKS,
  taskSummary,
  tasks,
  workflowOfDeal,
  workflows,
} from './common.ts';

export const getDeal: Tool = {
  name: 'get-deal',
  area: 'crm',
  summary: "One deal: its stage in its workflow, contacts, lead, page, open tasks and invoices",
  write: false,
  options: {
    deal: { type: 'string', help: 'The deal (URN), from list-deals.' },
  },
  async run(ctx, values) {
    const deal = await readRecord<Deal>(ctx, Endpoint.DEAL, need(ctx, values, 'deal'), 'deal');
    const index = stageIndex(await workflows(ctx));
    const found = workflowOfDeal(deal, index);

    const contacts: Record<string, unknown>[] = [];
    for (const link of deal.contactIdentities ?? []) {
      const person = await optional(() => ctx.client.read<Identity>(Endpoint.IDENTITY, link.urn), 'a contact');
      const value = person.value;
      contacts.push(
        value
          ? {
              urn: value.urn,
              name: nameOf(value),
              emails: (value.emails ?? []).map((email) => email.email),
              telephones: (value.telephones ?? []).map((telephone) => telephone.number),
            }
          : { urn: link.urn, name: nameOf(link) },
      );
    }
    const people = (deal.contactIdentities ?? []).map((identity) => identity.urn);
    const orgs = (deal.contactCompanies ?? []).map((company) => company.urn);
    const lead = deal.leadSource?.urn ? await optional(() => ctx.client.read<Lead>(Endpoint.LEAD, deal.leadSource!.urn), 'the lead') : null;
    const openTasks = await optional(async () => {
      const linked = openTasksLinked(await tasks(ctx), people, orgs);
      await nameLinks(ctx, linked, TASK_LINKS);
      return linked.map(taskSummary);
    }, 'tasks');
    const theirInvoices = await optional(async () => {
      const listed = (deal.invoices ?? []).map((invoice) => invoice.urn);
      const all = listed.length ? await Promise.all(listed.map((urn) => ctx.client.read<PaymentInvoice>(Endpoint.PAYMENT_INVOICE, urn))) : invoicesLinked(await invoices(ctx), [], orgs);
      return all.map(invoiceSummary);
    }, 'invoices');

    await nameLinks(ctx, [deal], DEAL_LINKS);
    return {
      ...dealSummary(deal, index),
      daysSinceUpdate: daysSince(deal.updatedTimestamp ?? deal.createdTimestamp, ctx.now()),
      stages: found
        ? stagesInOrder(found.workflow).map((stage) => ({ name: stage.name, urn: stage.urn, current: stage.urn === deal.workflowStage?.urn }))
        : null,
      ...(deal.workflowStage && !found ? { stageNote: "The deal's stage isn't in any workflow the search found." } : {}),
      contacts,
      lead: lead?.value
        ? { urn: lead.value.urn, title: lead.value.title ?? null, source: lead.value.source ?? null, created: lead.value.createdTimestamp ?? null }
        : deal.leadSource
          ? { urn: deal.leadSource.urn }
          : null,
      openTasks: openTasks.value,
      invoices: theirInvoices.value,
      ...(openTasks.note || theirInvoices.note || lead?.note ? { notes: [openTasks.note, theirInvoices.note, lead?.note].filter(Boolean) } : {}),
    };
  },
};
