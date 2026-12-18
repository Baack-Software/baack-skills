---
name: crm-followups
description: Make sure every open deal in Baack has a next step. Finds deals with no recent activity or no open task, proposes a follow-up task for each (linked to the deal's contacts and company, for its owner), and creates them once agreed, so work-reprioritise can rank them with the rest of the week's work. Use when someone asks "which deals need chasing?", "make sure nothing's dropped", "follow-ups for the pipeline" or "what should sales do next?". Not for changing the deals themselves (crm-deals), sending messages to customers, or ranking tasks (work-reprioritise).
---

# Follow-ups

Read the `baack` skill first, with its rules on customers and people. Tasks
are internal; you create them once the person agrees the list. Nothing here
reaches a customer.

## Contract

- **Reads:** open deals (`list-deals`, `get-deal`), their open tasks, the
  pipelines (`list-pipelines`).
- **Writes:** follow-up tasks (`save-task`), one per deal, once agreed.
- **Never:** emails, messages or calls anyone; changes a deal's stage,
  value or outcome (that's `crm-deals`); duplicates an open follow-up; puts
  more contact detail in a task than the owner needs to act.

## Steps

1. **Scope.** All open deals, one person's (`--assignee`), or one pipeline
   (`--workflow`). Agree what "no recent activity" means; 14 days is a
   sensible default.
2. **Find** `baack crm list-deals --stalled-days <n> <environment>` for the
   quiet ones, and for every open deal in scope, `baack crm get-deal --deal
   <urn> <environment>` to see its `openTasks`. A deal needs a follow-up
   when it's quiet, or has no open task, or its close date has passed.
3. **Propose** one task per deal, in a table: deal, stage, value, days
   quiet, why it needs one, the task title, owner (the deal's assignee) and
   due date. Titles say the action: "Call Jo at Bright Dental about the
   proposal". Base the action on the deal's stage and what the records
   show; don't invent what was said.
4. **Agree.** The person edits the list. Deals with no owner: ask who.
5. **Create** with `baack work save-task --title … --assignee <deal owner>
   --due <date> --description "<deal, stage, value, why now>" --link-person
   <contact urn> --link-company <company urn> <environment>`, all in one
   plan through `--input`, then apply. The links are what let
   `work-reprioritise` rank each task by its deal.
6. **Report** the tasks created, by owner, and the open value they cover.
   Offer `work-reprioritise` to rank them with the rest of the week's work,
   and `notify` to tell owners, since assigning notifies no one.

## Content and sales

What these follow-ups turn up (the same question from several prospects, an
objection, a reason deals stall) is content work as much as sales work.
`campaign-content-gaps` turns it into tasks for content owners, and tells
deal owners when a page relevant to their deal is published.
