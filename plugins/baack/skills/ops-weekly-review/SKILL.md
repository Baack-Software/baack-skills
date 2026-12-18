---
name: ops-weekly-review
description: "One weekly report across Baack: content waiting for review, the sales pipeline, late tasks and overdue invoices, ending with the three things most worth doing next. Reads only, so it can run unattended on a schedule. Use when someone asks for \"the weekly review\", \"how are we doing this week?\", \"what needs attention?\" or a Monday-morning summary across the business. Not for a summary of tasks alone (work-digest), chasing drafts (content-drafts-waiting), chasing invoices (billing-chase), or changing anything."
---

# Weekly review

Read the `baack` skill first. This skill reads and reports; it changes
nothing.

## Contract

- **Reads:** drafts waiting for review (`list-drafts`), pipelines and deals
  (`list-pipelines`, `list-deals`), late tasks (`list-tasks --overdue`),
  overdue invoices (`list-invoices --overdue`).
- **Writes:** nothing in Baack. It gives the report to the person, or when
  scheduled, where the job's settings say.
- **Never:** changes a page, task, deal or invoice, even one that's clearly
  wrong: it says so instead; puts customers' contact details in the report.

## Steps

1. **Period:** the last seven days unless the person says otherwise. When
   unattended, from the job's settings.
2. **Content waiting:** `baack content list-drafts <environment>`. Pages with
   drafts waiting, how long, and who saved them. Oldest first.
3. **Pipeline:** `baack crm list-pipelines <environment>` for the stages,
   then `baack crm list-deals <environment>` for open deals. Per stage: how
   many and their value. Deals won and lost in the period. Deals past their
   target close date, or with no change in a month.
4. **Late tasks:** `baack work list-tasks --overdue <environment>`. How late,
   who has them, and which block other work.
5. **Overdue invoices:** `baack billing list-invoices --overdue
   <environment>`. Owed and overdue in all, by currency; the three most
   overdue.
6. **Write the report**, a short section each, numbers first. If a read
   fails (an area the API client can't see), say which in the report rather
   than leaving it out silently.
7. **End with the three things most worth doing next**: one line each, why
   it matters (money, a customer waiting, work blocked), and the skill that
   would do it (`content-drafts-waiting`, `crm-followups`, `work-unblock`,
   `billing-chase` and so on).

## Unattended

Runs on a schedule with its own read-only API client. It reports where the
job says: a file, or the notification inbox of the people its settings name
(`notify`, the only write it makes). It never creates or changes tasks,
deals, pages or invoices. Names of the team, yes; customers' contact
details, no.
