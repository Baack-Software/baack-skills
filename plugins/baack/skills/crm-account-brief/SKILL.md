---
name: crm-account-brief
description: "One page on a company in Baack, before a meeting or a review: who we know there, the deals and their stages, open tasks, invoices and what's owed, community threads, and pages they came from. Read only. Use when someone asks \"brief me on Acme\", \"what's going on with Bright Dental?\" or \"account summary for Harbour\". Not for one deal before a call (crm-deals), or changing anything."
---

# Account brief

Read the `baack` skill first, with its rules on customers and people. This
reads and reports; it changes nothing.

## Contract

- **Reads:** the company and its people (`find-contacts`, `get-contact`),
  its deals (`get-deal`), open tasks, invoices (`list-invoices`), threads
  (`list-threads`), and the pages its leads and deals came from.
- **Writes:** nothing.
- **Never:** looks the company or its people up outside Baack unless the
  person asks; puts more contact detail in the brief than the reader needs;
  guesses at what was said in calls the records don't show.

## Steps

1. **Which company.** `baack crm find-contacts --kind company --query <name>
   <environment>`. If several match (or `likelyDuplicates` shows two
   records), ask which, or brief on both and say so.
2. **The account.** `baack crm get-contact --company <urn> <environment>`:
   people, leads, deals, open tasks, invoices.
3. **Deals.** For each open deal, `baack crm get-deal --deal <urn>
   <environment>`: stage in its pipeline, value, close date, days since the
   last update.
4. **Money.** `baack billing list-invoices --company <urn> <environment>`:
   what's invoiced, paid, owed and overdue.
5. **Conversations.** `baack community list-threads --company <urn>
   <environment>`: recent threads and any waiting for a reply from the team.
6. **Pages.** The pages its leads and deals came from (`page` on each). Say
   that a lead's page being its source is unconfirmed. Baack doesn't record
   visits, so "pages visited" is only what the leads show.
7. **Write the brief**, one page: who they are to us (people and roles),
   the deals (stage, value, next step), what's promised (open tasks),
   money, recent conversations, and three things worth raising. Every
   point comes from a record; say what's missing.
