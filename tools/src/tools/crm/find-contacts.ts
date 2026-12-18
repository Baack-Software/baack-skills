/**
 * find-contacts: people and companies matching a query over name, email, telephone and company, each with the
 * likely duplicates it has (the same email, the same telephone once normalised, or a very similar name at the same
 * company). With --all and no query, only the groups of likely duplicates, for tidying.
 */

import type { Company, Identity } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { flag, int, oneOf, str } from '../support.ts';
import type { Tool } from '../types.ts';
import { companies, duplicateReasons, identities, keyOf, nameOf, normalisePhone, personNames, similarNames } from './common.ts';

export const findContacts: Tool = {
  name: 'find-contacts',
  area: 'crm',
  summary: 'Finds people and companies by name, email, telephone or company, and flags likely duplicates',
  write: false,
  options: {
    query: { type: 'string', help: 'Part of a name, email address, telephone number or company name.' },
    kind: { type: 'string', help: 'person or company (default both).' },
    all: { type: 'boolean', help: 'Without --query: only the groups of likely duplicates across all contacts.' },
    limit: { type: 'string', help: 'At most this many of each kind (default 25).' },
  },
  async run(ctx, values) {
    const query = str(ctx, values, 'query')?.trim();
    const kind = oneOf(ctx, values, 'kind', ['person', 'company'] as const);
    const all = flag(ctx, values, 'all');
    const limit = int(ctx, values, 'limit') ?? 25;
    if (!query && !all) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --query (part of a name, email, telephone or company), or --all for likely duplicates only.');

    const people = kind === 'company' ? [] : await identities(ctx);
    const orgs = await companies(ctx);
    const companyName = new Map(orgs.map((company) => [company.urn, company.name ?? null]));
    const keys = new Map(people.map((person) => [person.urn, keyOf(person)]));

    const personDuplicates = (person: Identity) =>
      people
        .filter((other) => other.urn !== person.urn)
        .map((other) => ({ urn: other.urn, name: nameOf(other), why: duplicateReasons(keys.get(person.urn)!, keys.get(other.urn)!) }))
        .filter((match) => match.why.length);
    const companyDuplicates = (company: Company) =>
      orgs
        .filter((other) => other.urn !== company.urn && company.name && other.name && similarNames(company.name, other.name, true))
        .map((other) => ({ urn: other.urn, name: other.name ?? null, why: ['very similar name'] }));

    if (!query) {
      const groups: { kind: string; records: { urn: string; name: string | null }[]; why: string[] }[] = [];
      const seen = new Set<string>();
      for (const person of kind === 'company' ? [] : people) {
        if (seen.has(person.urn)) continue;
        const matches = personDuplicates(person);
        if (!matches.length) continue;
        for (const match of matches) seen.add(match.urn);
        seen.add(person.urn);
        groups.push({ kind: 'person', records: [{ urn: person.urn, name: nameOf(person) }, ...matches.map(({ urn, name }) => ({ urn, name }))], why: [...new Set(matches.flatMap((match) => match.why))] });
      }
      for (const company of kind === 'person' ? [] : orgs) {
        if (seen.has(company.urn)) continue;
        const matches = companyDuplicates(company);
        if (!matches.length) continue;
        for (const match of matches) seen.add(match.urn);
        seen.add(company.urn);
        groups.push({ kind: 'company', records: [{ urn: company.urn, name: company.name ?? null }, ...matches.map(({ urn, name }) => ({ urn, name }))], why: ['very similar name'] });
      }
      return { checked: { people: people.length, companies: orgs.length }, likelyDuplicates: groups.slice(0, limit), more: Math.max(0, groups.length - limit) };
    }

    const q = query.toLowerCase();
    const qDigits = normalisePhone(query);
    const matchingCompanies = orgs.filter((company) => (company.name ?? '').toLowerCase().includes(q));
    const matchedCompanyUrns = new Set(matchingCompanies.map((company) => company.urn));
    const matchingPeople = people.filter((person) => {
      const names = [...personNames(person), person.label ?? ''];
      if (names.some((name) => name.toLowerCase().includes(q))) return true;
      if ((person.emails ?? []).some((email) => (email.email ?? '').toLowerCase().includes(q))) return true;
      if (qDigits && /^[\d\s()+-]+$/.test(query) && (person.telephones ?? []).some((telephone) => (normalisePhone(telephone.number ?? '') ?? '').includes(qDigits))) return true;
      return (person.companies ?? []).some((company) => matchedCompanyUrns.has(company.urn) || (company.name ?? '').toLowerCase().includes(q));
    });

    const answer: Record<string, unknown> = { query };
    if (kind !== 'company') {
      answer['people'] = matchingPeople.slice(0, limit).map((person) => {
        const duplicates = personDuplicates(person);
        return {
          urn: person.urn,
          name: nameOf(person),
          emails: (person.emails ?? []).map((email) => email.email),
          telephones: (person.telephones ?? []).map((telephone) => telephone.number),
          companies: (person.companies ?? []).map((company) => ({ urn: company.urn, name: company.name ?? companyName.get(company.urn) ?? null })),
          ...(duplicates.length ? { likelyDuplicates: duplicates } : {}),
        };
      });
      answer['morePeople'] = Math.max(0, matchingPeople.length - limit);
    }
    if (kind !== 'person') {
      answer['companies'] = matchingCompanies.slice(0, limit).map((company) => {
        const duplicates = companyDuplicates(company);
        return {
          urn: company.urn,
          name: company.name ?? null,
          people: people.filter((person) => (person.companies ?? []).some((link) => link.urn === company.urn)).length,
          ...(duplicates.length ? { likelyDuplicates: duplicates } : {}),
        };
      });
      answer['moreCompanies'] = Math.max(0, matchingCompanies.length - limit);
    }
    return answer;
  },
};
