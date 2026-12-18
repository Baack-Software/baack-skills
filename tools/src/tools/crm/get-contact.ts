/**
 * get-contact: one person (--contact) or company (--company) with their leads, deals, open tasks (tasks linked to
 * them through associatedIdentities / associatedCompanies) and invoices. A company also lists the people at it.
 */

import { Endpoint, type Company, type Identity } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { nameLinks, str } from '../support.ts';
import type { Tool } from '../types.ts';
import {
  DEAL_LINKS,
  dealSummary,
  deals,
  identities,
  invoiceSummary,
  invoices,
  invoicesLinked,
  LEAD_LINKS,
  leadSummary,
  leads,
  nameOf,
  openTasksLinked,
  optional,
  personNames,
  readRecord,
  stageIndex,
  TASK_LINKS,
  taskSummary,
  tasks,
  workflows,
} from './common.ts';

export const getContact: Tool = {
  name: 'get-contact',
  area: 'crm',
  summary: "One person or company with their leads, deals, open tasks and invoices",
  write: false,
  options: {
    contact: { type: 'string', help: "A person's URN (an identity), from find-contacts." },
    company: { type: 'string', help: "A company's URN, from find-contacts." },
  },
  async run(ctx, values) {
    const contactUrn = str(ctx, values, 'contact');
    const companyUrn = str(ctx, values, 'company');
    if (!contactUrn === !companyUrn) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --contact <person URN> or --company <company URN> (one of them). find-contacts finds them.');

    let summary: Record<string, unknown>;
    let people: string[];
    let orgs: string[];
    if (contactUrn) {
      const person = await readRecord<Identity>(ctx, Endpoint.IDENTITY, contactUrn, 'person');
      await nameLinks(ctx, [person], { 'companies[]': 'company' });
      summary = {
        kind: 'person',
        urn: person.urn,
        name: nameOf(person),
        ...(person.label ? { label: person.label } : {}),
        names: personNames(person),
        emails: (person.emails ?? []).map((email) => email.email),
        telephones: (person.telephones ?? []).map((telephone) => telephone.number),
        addresses: (person.addresses ?? []).map((address) =>
          [address.street, address.locality, address.region, address.postalCode, address.countryCode].filter(Boolean).join(', '),
        ),
        companies: (person.companies ?? []).map((company) => ({ urn: company.urn, name: company.name ?? null })),
      };
      people = [person.urn];
      orgs = [];
    } else {
      const company = await readRecord<Company>(ctx, Endpoint.COMPANY, companyUrn!, 'company');
      await nameLinks(ctx, [company], { parentCompany: 'company' });
      const atCompany = (await identities(ctx)).filter((person) => (person.companies ?? []).some((link) => link.urn === company.urn));
      summary = {
        kind: 'company',
        urn: company.urn,
        name: company.name ?? null,
        ...(company.parentCompany ? { parent: { urn: company.parentCompany.urn, name: company.parentCompany.name ?? null } } : {}),
        people: atCompany.map((person) => ({ urn: person.urn, name: nameOf(person) })),
      };
      people = atCompany.map((person) => person.urn);
      orgs = [company.urn];
    }

    const isOurs = (urn: string | undefined) => !!urn && (people.includes(urn) || orgs.includes(urn));
    const theirLeads = (await leads(ctx)).filter(
      (lead) => (contactUrn ? lead.contactIdentity?.urn === contactUrn : isOurs(lead.contactCompany?.urn) || isOurs(lead.contactIdentity?.urn)),
    );
    const index = stageIndex(await workflows(ctx));
    const theirDeals = (await deals(ctx)).filter(
      (deal) => (deal.contactIdentities ?? []).some((identity) => isOurs(identity.urn)) || (deal.contactCompanies ?? []).some((company) => isOurs(company.urn)),
    );
    const openTasks = await optional(async () => {
      const linked = openTasksLinked(await tasks(ctx), people, orgs);
      await nameLinks(ctx, linked, TASK_LINKS);
      return linked.map(taskSummary);
    }, 'tasks');
    const dealInvoices = theirDeals.flatMap((deal) => (deal.invoices ?? []).map((invoice) => invoice.urn));
    const theirInvoices = await optional(async () => invoicesLinked(await invoices(ctx), people, orgs, dealInvoices).map(invoiceSummary), 'invoices');

    await nameLinks(ctx, theirLeads, LEAD_LINKS);
    await nameLinks(ctx, theirDeals, DEAL_LINKS);
    return {
      ...summary,
      leads: theirLeads.map(leadSummary),
      deals: theirDeals.map((deal) => dealSummary(deal, index)),
      openTasks: openTasks.value,
      invoices: theirInvoices.value,
      ...(openTasks.note || theirInvoices.note ? { notes: [openTasks.note, theirInvoices.note].filter(Boolean) } : {}),
    };
  },
};
