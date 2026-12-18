/**
 * save-contact: creates or updates a person or a company. A person is several records (identity, person, person
 * name, email, telephone, address), written as one plan in that order. Nothing is removed: a new email or telephone
 * is added beside the old ones, unless --replace-email-address names the one to change.
 *
 * Creating refuses a likely duplicate (the same email, the same telephone, or a very similar name at the same
 * company; for a company, a very similar name) unless --allow-duplicate. If an apply stops part way, it says what it
 * wrote and how to finish: plan again with --contact <the new identity>, which writes only what's missing.
 */

import { Endpoint, type Company, type Identity, type Person, type PersonName } from '@baack-software/baack-ts-client';
import { BaackMcpError } from '../../core/errors.ts';
import { checked, flag, list, oneOf, plan, ref, str, write } from '../support.ts';
import type { Tool, ToolContext } from '../types.ts';
import {
  companies,
  duplicateReasons,
  identities,
  keyOf,
  nameOf,
  normaliseEmail,
  normalisePhone,
  personNames,
  readRecord,
  similarNames,
  type ContactKey,
} from './common.ts';

type Op =
  | { op: 'create-identity'; body: Record<string, unknown> }
  | { op: 'update-identity'; body: Record<string, unknown> }
  | { op: 'create-person' }
  | { op: 'create-personname'; body: Record<string, unknown> }
  | { op: 'update-personname'; urn: string; body: Record<string, unknown> }
  | { op: 'create-email'; body: Record<string, unknown> }
  | { op: 'update-email'; urn: string; body: Record<string, unknown> }
  | { op: 'create-telephone'; body: Record<string, unknown> }
  | { op: 'create-address'; body: Record<string, unknown> }
  | { op: 'create-company'; body: Record<string, unknown> }
  | { op: 'update-company'; urn: string; body: Record<string, unknown> };

interface Change {
  field: string;
  before: unknown;
  after: unknown;
}

const ENDPOINT: Record<string, string> = {
  identity: Endpoint.IDENTITY,
  person: Endpoint.PERSON,
  personname: Endpoint.PERSON_NAME,
  email: Endpoint.EMAIL,
  telephone: Endpoint.TELEPHONE,
  address: Endpoint.ADDRESS,
  company: Endpoint.COMPANY,
};

export const saveContact: Tool = {
  name: 'save-contact',
  area: 'crm',
  summary: 'Creates or updates a person (name, email, telephone, address, company) or a company, refusing likely duplicates',
  write: true,
  options: {
    contact: { type: 'string', help: "The person to update (identity URN). Without it or --company, creates one." },
    company: { type: 'string', help: 'The company to update (company URN).' },
    kind: { type: 'string', help: 'For a new record: person (default) or company.' },
    name: { type: 'string', help: "A person's full name (first word is the given name), or a company's name." },
    'given-name': { type: 'string', help: "A person's given name (instead of --name)." },
    'family-name': { type: 'string', help: "A person's family name (instead of --name)." },
    label: { type: 'string', help: "The person's label, as Baack lists them." },
    'email-address': { type: 'string', help: 'An email address to add (kept beside existing ones).' },
    'replace-email-address': { type: 'string', help: 'The existing email address that --email-address replaces.' },
    telephone: { type: 'string', help: 'A telephone number to add.' },
    street: { type: 'string', help: 'An address to add: street (with --postal-code; --locality, --region, --country-code).' },
    locality: { type: 'string', help: "The address's town or city." },
    region: { type: 'string', help: "The address's county, state or region." },
    'postal-code': { type: 'string', help: "The address's postal code." },
    'country-code': { type: 'string', help: "The address's ISO country code, such as GB." },
    'link-company': { type: 'string', multiple: true, help: 'A company (URN) the person is at. Repeatable.' },
    'allow-duplicate': { type: 'boolean', help: 'Create even though it looks like an existing contact.' },
  },
  async run(ctx, values, apply) {
    const made = await planContact(ctx, values);
    if (apply === undefined) return made.plan;
    checked(made.plan, apply);
    return applyContact(ctx, made.plan.planId, made.ops, made.target);
  },
};

async function planContact(ctx: ToolContext, values: Parameters<Tool['run']>[1]) {
  const contactUrn = str(ctx, values, 'contact');
  const companyUrn = str(ctx, values, 'company');
  if (contactUrn && companyUrn) throw new BaackMcpError('BAD_ARGUMENT', 'Give --contact (a person) or --company (a company), not both. A person\'s company is --link-company.');
  const kind = companyUrn ? 'company' : contactUrn ? 'person' : (oneOf(ctx, values, 'kind', ['person', 'company'] as const) ?? 'person');
  const allowDuplicate = flag(ctx, values, 'allow-duplicate');
  const args = Object.fromEntries(Object.entries(values).filter(([key]) => key !== 'apply'));
  const input = ctx.input;

  if (kind === 'company') {
    const name = str(ctx, values, 'name')?.trim();
    const ops: Op[] = [];
    const changes: Change[] = [];
    const blocked: string[] = [];
    const others = await companies(ctx);
    let before: Company | null = null;
    if (companyUrn) {
      before = await readRecord<Company>(ctx, Endpoint.COMPANY, companyUrn, 'company');
      if (name && name !== before.name) {
        changes.push({ field: 'name', before: before.name ?? null, after: name });
        ops.push({ op: 'update-company', urn: before.urn, body: { ...before, name } });
      }
    } else {
      if (!name) throw new BaackMcpError('MISSING_ARGUMENT', "Give the new company's --name.");
      changes.push({ field: 'name', before: null, after: name });
      ops.push({ op: 'create-company', body: { owner: ref(await ctx.company()), name } });
    }
    const duplicates = name
      ? others.filter((other) => other.urn !== companyUrn && other.name && similarNames(name, other.name, true)).map((other) => ({ urn: other.urn, name: other.name ?? null, why: ['very similar name'] }))
      : [];
    if (!companyUrn && duplicates.length && !allowDuplicate) {
      blocked.push(`It looks like ${duplicates.map((d) => `${d.name} (${d.urn})`).join(', ')}: update that company with --company, or give --allow-duplicate if it's a different one.`);
    }
    const target = { kind, urn: companyUrn ?? null };
    const made = plan(ctx, 'save-contact', { args, input }, { action: companyUrn ? 'update' : 'create', kind, record: before ? { urn: before.urn, name: before.name ?? null } : null, changes, likelyDuplicates: duplicates, writes: ops.map(describe) }, { before, duplicates: duplicates.map((d) => d.urn) }, {
      blocked,
      warnings: [...(!changes.length ? ['Nothing to change: the company already has these details.'] : []), ...(duplicates.length && (companyUrn || allowDuplicate) ? ['Other companies have very similar names: check this is the one you mean.'] : [])],
    });
    return { plan: made, ops, target };
  }

  // --- a person ---
  const fullName = str(ctx, values, 'name')?.trim();
  let given = str(ctx, values, 'given-name')?.trim();
  let family = str(ctx, values, 'family-name')?.trim();
  if (fullName && !given) {
    const [first, ...rest] = fullName.split(/\s+/);
    given = first;
    family = family ?? (rest.join(' ') || undefined);
  }
  const label = str(ctx, values, 'label')?.trim();
  const email = str(ctx, values, 'email-address')?.trim();
  const replaceEmail = str(ctx, values, 'replace-email-address')?.trim();
  const telephone = str(ctx, values, 'telephone')?.trim();
  const linkCompanies = list(ctx, values, 'link-company');
  const address = readAddress(ctx, values);
  if (replaceEmail && !email) throw new BaackMcpError('MISSING_ARGUMENT', 'Give --email-address: the address that replaces --replace-email-address.');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BaackMcpError('BAD_ARGUMENT', `--email-address isn't an email address: ${email}`);
  if (telephone && !normalisePhone(telephone)) throw new BaackMcpError('BAD_ARGUMENT', `--telephone has too few digits: ${telephone}`);

  const orgs = await companies(ctx);
  for (const urn of linkCompanies) {
    if (!orgs.some((company) => company.urn === urn)) throw new BaackMcpError('NOT_FOUND', `No company ${urn}: find it with find-contacts --kind company, or create it with save-contact --kind company.`);
  }
  const companyName = (urn: string) => orgs.find((company) => company.urn === urn)?.name ?? urn;
  const people = await identities(ctx);

  const ops: Op[] = [];
  const changes: Change[] = [];
  const warnings: string[] = [];
  const blocked: string[] = [];
  let before: Identity | null = null;

  if (contactUrn) {
    before = await readRecord<Identity>(ctx, Endpoint.IDENTITY, contactUrn, 'person');
    const identityChanges: Record<string, unknown> = {};
    if (label !== undefined && label !== (before.label ?? '')) {
      changes.push({ field: 'label', before: before.label ?? null, after: label });
      identityChanges['label'] = label;
    }
    const current = (before.companies ?? []).map((company) => company.urn);
    const adding = linkCompanies.filter((urn) => !current.includes(urn));
    if (adding.length) {
      changes.push({ field: 'companies', before: current.map(companyName), after: [...current, ...adding].map(companyName) });
      identityChanges['companies'] = [...current, ...adding].map((urn) => ref(urn));
      warnings.push("The API's spec marks an identity's companies as ignored on update: the company link is checked after the write, and reported if it didn't take.");
    }
    if (Object.keys(identityChanges).length) ops.push({ op: 'update-identity', body: { ...before, ...identityChanges } });

    if (given) {
      const person = before.persons?.[0];
      const name = person?.names?.[0];
      if (name) {
        if (name.givenName !== given || (family !== undefined && (name.familyName ?? '') !== family)) {
          changes.push({ field: 'name', before: [name.givenName, name.familyName].filter(Boolean).join(' '), after: [given, family ?? name.familyName].filter(Boolean).join(' ') });
          ops.push({ op: 'update-personname', urn: name.urn, body: { ...name, person: ref(person!.urn), givenName: given, familyName: family ?? name.familyName ?? null } });
        }
      } else {
        changes.push({ field: 'name', before: null, after: [given, family].filter(Boolean).join(' ') });
        if (!person) ops.push({ op: 'create-person' });
        ops.push({ op: 'create-personname', body: { givenName: given, familyName: family ?? null, ...(person ? { person: ref(person.urn) } : {}) } });
      }
    }
    const emails = (before.emails ?? []).map((record) => record.email ?? '');
    if (email && !emails.some((value) => normaliseEmail(value) === normaliseEmail(email))) {
      if (replaceEmail) {
        const old = (before.emails ?? []).find((record) => normaliseEmail(record.email ?? '') === normaliseEmail(replaceEmail));
        if (!old) throw new BaackMcpError('NOT_FOUND', `${replaceEmail} isn't one of this person's email addresses (${emails.join(', ') || 'none'}).`);
        changes.push({ field: 'email', before: old.email, after: email });
        ops.push({ op: 'update-email', urn: old.urn, body: { ...old, identity: ref(before.urn), email } });
      } else {
        changes.push({ field: 'emails', before: emails, after: [...emails, email] });
        ops.push({ op: 'create-email', body: { email } });
      }
    }
    const phones = (before.telephones ?? []).map((record) => record.number ?? '');
    if (telephone && !phones.some((value) => normalisePhone(value) === normalisePhone(telephone))) {
      changes.push({ field: 'telephones', before: phones, after: [...phones, telephone] });
      ops.push({ op: 'create-telephone', body: { number: telephone } });
    }
    if (address) {
      const same = (before.addresses ?? []).some(
        (record) => (record.street ?? '').toLowerCase() === address.street.toLowerCase() && (record.postalCode ?? '').replace(/\s/g, '').toLowerCase() === address.postalCode.replace(/\s/g, '').toLowerCase(),
      );
      if (!same) {
        changes.push({ field: 'addresses', before: (before.addresses ?? []).map(oneLine), after: [...(before.addresses ?? []).map(oneLine), oneLine(address)] });
        ops.push({ op: 'create-address', body: address });
      }
    }
    // Adding an email or telephone another contact already has: say so, without refusing.
    const adding2: ContactKey = { names: [], emails: email ? [normaliseEmail(email)] : [], phones: telephone ? [normalisePhone(telephone)!] : [], companies: [] };
    for (const other of people) {
      if (other.urn === before.urn) continue;
      const why = duplicateReasons(adding2, keyOf(other));
      if (why.length) warnings.push(`${nameOf(other)} (${other.urn}) has the ${why.join(' and ').replace('same ', '')} being added: they may be the same person.`);
    }
  } else {
    if (!given) throw new BaackMcpError('MISSING_ARGUMENT', "Give the new person's --name (or --given-name).");
    const identityBody: Record<string, unknown> = { owner: ref(await ctx.company()), ...(label ? { label } : {}), ...(linkCompanies.length ? { companies: linkCompanies.map((urn) => ref(urn)) } : {}) };
    ops.push({ op: 'create-identity', body: identityBody });
    ops.push({ op: 'create-person' });
    ops.push({ op: 'create-personname', body: { givenName: given, familyName: family ?? null } });
    changes.push({ field: 'name', before: null, after: [given, family].filter(Boolean).join(' ') });
    if (label) changes.push({ field: 'label', before: null, after: label });
    if (linkCompanies.length) changes.push({ field: 'companies', before: [], after: linkCompanies.map(companyName) });
    if (email) {
      ops.push({ op: 'create-email', body: { email } });
      changes.push({ field: 'emails', before: [], after: [email] });
    }
    if (telephone) {
      ops.push({ op: 'create-telephone', body: { number: telephone } });
      changes.push({ field: 'telephones', before: [], after: [telephone] });
    }
    if (address) {
      ops.push({ op: 'create-address', body: address });
      changes.push({ field: 'addresses', before: [], after: [oneLine(address)] });
    }
  }

  let duplicates: { urn: string; name: string | null; why: string[] }[] = [];
  if (!contactUrn) {
    const candidate: ContactKey = {
      names: [[given, family].filter(Boolean).join(' '), ...(label ? [label] : [])],
      emails: email ? [normaliseEmail(email)] : [],
      phones: telephone ? [normalisePhone(telephone)!] : [],
      companies: linkCompanies,
    };
    duplicates = people.map((other) => ({ urn: other.urn, name: nameOf(other), why: duplicateReasons(candidate, keyOf(other)) })).filter((match) => match.why.length);
    if (duplicates.length && !allowDuplicate) {
      blocked.push(
        `This looks like ${duplicates.map((d) => `${d.name} (${d.urn}: ${d.why.join(', ')})`).join('; ')}. Update that person with --contact <urn>, or give --allow-duplicate if they're someone else.`,
      );
    }
    if (duplicates.length && allowDuplicate) warnings.push('Created although it looks like an existing contact (--allow-duplicate).');
  }
  if (!changes.length) warnings.push('Nothing to change: the person already has these details.');

  const target = { kind, urn: contactUrn ?? null };
  const made = plan(
    ctx,
    'save-contact',
    { args, input },
    {
      action: contactUrn ? 'update' : 'create',
      kind,
      record: before ? { urn: before.urn, name: nameOf(before), names: personNames(before) } : null,
      changes,
      likelyDuplicates: duplicates,
      writes: ops.map(describe),
    },
    { before, duplicates: duplicates.map((d) => d.urn) },
    { blocked, warnings },
  );
  return { plan: made, ops, target };
}

function readAddress(ctx: ToolContext, values: Parameters<Tool['run']>[1]) {
  const street = str(ctx, values, 'street')?.trim();
  const postalCode = str(ctx, values, 'postal-code')?.trim();
  const locality = str(ctx, values, 'locality')?.trim();
  const region = str(ctx, values, 'region')?.trim();
  const countryCode = str(ctx, values, 'country-code')?.trim().toUpperCase();
  if (!street && !postalCode && !locality && !region && !countryCode) return undefined;
  if (!street || !postalCode) throw new BaackMcpError('MISSING_ARGUMENT', 'An address needs at least --street and --postal-code.');
  return { street, postalCode, ...(locality ? { locality } : {}), ...(region ? { region } : {}), ...(countryCode ? { countryCode } : {}) };
}

function oneLine(address: { street?: string | null; locality?: string | null; region?: string | null; postalCode?: string | null; countryCode?: string | null }): string {
  return [address.street, address.locality, address.region, address.postalCode, address.countryCode].filter(Boolean).join(', ');
}

/** A write as the plan shows it: what's created or updated, without repeating contact details. */
function describe(op: Op): string {
  switch (op.op) {
    case 'create-identity':
      return 'create the identity';
    case 'update-identity':
      return 'update the identity';
    case 'create-person':
      return 'create the person';
    case 'create-personname':
      return 'create the name';
    case 'update-personname':
      return `update the name ${op.urn}`;
    case 'create-email':
      return 'add the email address';
    case 'update-email':
      return `change the email address ${op.urn}`;
    case 'create-telephone':
      return 'add the telephone number';
    case 'create-address':
      return 'add the address';
    case 'create-company':
      return 'create the company';
    case 'update-company':
      return `update the company ${op.urn}`;
  }
}

async function applyContact(ctx: ToolContext, planId: string, ops: Op[], target: { kind: string; urn: string | null }) {
  let identityUrn = target.kind === 'person' ? target.urn : null;
  let companyUrn = target.kind === 'company' ? target.urn : null;
  let personUrn: string | null = null;
  if (identityUrn) {
    const current = await ctx.client.read<Identity>(Endpoint.IDENTITY, identityUrn);
    personUrn = current.persons?.[0]?.urn ?? null;
  }
  const done: string[] = [];
  const entry = (action: 'create' | 'update', kind: string, urn?: string, before?: unknown) => ({ tool: 'save-contact', planId, action, endpoint: ENDPOINT[kind]!, urn, before });

  for (const [index, op] of ops.entries()) {
    try {
      switch (op.op) {
        case 'create-identity': {
          const created = await write(ctx, entry('create', 'identity'), () => ctx.client.create<Identity>(Endpoint.IDENTITY, op.body));
          identityUrn = created.urn;
          break;
        }
        case 'update-identity':
          await write(ctx, entry('update', 'identity', identityUrn!), () => ctx.client.update(Endpoint.IDENTITY, identityUrn!, op.body));
          break;
        case 'create-person': {
          const created = await write(ctx, entry('create', 'person'), () => ctx.client.create<Person>(Endpoint.PERSON, { identity: ref(identityUrn!) }));
          personUrn = created.urn;
          break;
        }
        case 'create-personname':
          await write(ctx, entry('create', 'personname'), () => ctx.client.create<PersonName>(Endpoint.PERSON_NAME, { ...op.body, person: ref(personUrn!) }));
          break;
        case 'update-personname':
          await write(ctx, entry('update', 'personname', op.urn), () => ctx.client.update(Endpoint.PERSON_NAME, op.urn, op.body));
          break;
        case 'create-email':
          await write(ctx, entry('create', 'email'), () => ctx.client.create(Endpoint.EMAIL, { ...op.body, identity: ref(identityUrn!) }));
          break;
        case 'update-email':
          await write(ctx, entry('update', 'email', op.urn), () => ctx.client.update(Endpoint.EMAIL, op.urn, op.body));
          break;
        case 'create-telephone':
          await write(ctx, entry('create', 'telephone'), () => ctx.client.create(Endpoint.TELEPHONE, { ...op.body, identity: ref(identityUrn!) }));
          break;
        case 'create-address':
          await write(ctx, entry('create', 'address'), () => ctx.client.create(Endpoint.ADDRESS, { ...op.body, identity: ref(identityUrn!) }));
          break;
        case 'create-company': {
          const created = await write(ctx, entry('create', 'company'), () => ctx.client.create<Company>(Endpoint.COMPANY, op.body));
          companyUrn = created.urn;
          break;
        }
        case 'update-company':
          await write(ctx, entry('update', 'company', op.urn), () => ctx.client.update(Endpoint.COMPANY, op.urn, op.body));
          break;
      }
      done.push(describe(op));
    } catch (error) {
      const notDone = ops.slice(index).map(describe);
      const urn = identityUrn ?? companyUrn;
      throw new BaackMcpError(
        'PARTLY_DONE',
        `Stopped at "${describe(op)}": ${error instanceof Error ? error.message : String(error)}. ` +
          (done.length ? `Done: ${done.join(', ')}. ` : 'Nothing was written. ') +
          (urn && !target.urn
            ? `To finish, plan save-contact again with --${target.kind === 'company' ? 'company' : 'contact'} ${urn} and the same details: it writes only what's missing.`
            : 'To finish, plan save-contact again with the same arguments: it writes only what is missing.'),
        { urn, done, notDone },
      );
    }
  }

  if (target.kind === 'company') {
    const after = companyUrn ? await ctx.client.read<Company>(Endpoint.COMPANY, companyUrn) : null;
    return { mode: 'applied', planId, kind: 'company', urn: companyUrn, written: done, after: after ? { urn: after.urn, name: after.name ?? null } : null };
  }
  const after = identityUrn ? await ctx.client.read<Identity>(Endpoint.IDENTITY, identityUrn) : null;
  const notApplied: string[] = [];
  const wanted = ops.find((op) => op.op === 'update-identity' || op.op === 'create-identity')?.body?.['companies'] as { urn: string }[] | undefined;
  if (after && wanted) {
    const has = new Set((after.companies ?? []).map((company) => company.urn));
    const missing = wanted.filter((company) => !has.has(company.urn)).map((company) => company.urn);
    if (missing.length) notApplied.push(`The company link didn't take (${missing.join(', ')}): the API ignores an identity's companies on update. Ask a person to link them in the console.`);
  }
  return {
    mode: 'applied',
    planId,
    kind: 'person',
    urn: identityUrn,
    written: done,
    after: after
      ? {
          urn: after.urn,
          name: nameOf(after),
          names: personNames(after),
          emails: (after.emails ?? []).map((email) => email.email),
          telephones: (after.telephones ?? []).map((telephone) => telephone.number),
          addresses: (after.addresses ?? []).map(oneLine),
          companies: (after.companies ?? []).map((company) => ({ urn: company.urn, name: company.name ?? null })),
        }
      : null,
    ...(notApplied.length ? { notApplied } : {}),
  };
}
