---
name: crm-contacts
description: Find, add and tidy people and companies in Baack's CRM without creating duplicates. Looks someone up by name, email, telephone or company, adds a new contact or company, corrects a name, email, telephone or address, links a person to their company, and lists likely duplicates for a person to merge. Use when someone says "add this contact", "who do we know at Acme?", "update Jo's email", "find duplicates" or "tidy the contacts". Not for leads (crm-leads), deals (crm-deals), or importing people from research (never from Clay).
---

# Contacts

Read the `baack` skill first, with its rules on customers and people
(`references/rules.md`). Contacts are internal records about people outside
the team: you change them when asked, then say what changed, and you show
only as much of anyone's details as the job needs.

## Contract

- **Reads:** people and companies (`find-contacts`, `get-contact`).
- **Writes:** people and companies (`save-contact`): identity, person, name,
  email, telephone, address, company link.
- **Never:** deletes or merges records (a person merges in the console);
  creates a likely duplicate without the person saying it's someone else;
  sends contact details to research tools, web search or any service but
  Baack; adds contacts from research or Clay records.

## Finding

`baack crm find-contacts --query <name, email, telephone or company>
<environment>`. Show a short table: name and company, and an email or
telephone only if the person asked for it. If there are `likelyDuplicates`,
say so in a line. For one person's or company's full picture (leads, deals,
open tasks, invoices): `baack crm get-contact --contact <urn>` or
`--company <urn>`.

## Steps: adding

1. **Look first.** `find-contacts` with the name, then the email. If a match
   comes back, show it and ask: update that one, or is this someone else?
2. **The company.** If they work at a company, find it (`find-contacts
   --kind company --query <name>`). If it's new, create it first:
   `baack crm save-contact --kind company --name <name> <environment>`.
3. **Plan** `baack crm save-contact --name "<given family>"
   [--email-address …] [--telephone …] [--street … --postal-code …
   --locality … --country-code …] [--link-company <urn>] <environment>`. If
   the plan is blocked as a likely duplicate, show why and ask. Add
   `--allow-duplicate` only when the person says it's a different person.
4. **Apply** with the same arguments once the details are right.

## Steps: changing

1. **Which record.** If more than one matches, show them and ask.
2. **Plan** `save-contact --contact <urn>` with only what changes. A new
   email is added beside the old one; to correct one, add
   `--replace-email-address <old>`. Show each field before and after.
3. **Apply** without asking again for a clear request about one person.
4. If the answer has `notApplied` (a company link the API didn't take), say
   it needs doing in the console.

## Steps: tidying duplicates

1. `baack crm find-contacts --all <environment>` lists the groups of likely
   duplicates and why (same email, same telephone, very similar name at the
   same company; companies with very similar names).
2. Show them for a person to check. You can't merge or delete.
3. Offer to correct details on the record they keep, and a task for whoever
   looks after the CRM to merge the rest in the console (`baack work
   save-task`).

## Report

What you created or changed, by name and company, and what's left for a
person: duplicates to merge, a company link to make in the console. If an
apply stopped part way (`PARTLY_DONE`), say what was written and finish it
as the error says, with `--contact <urn>`.
