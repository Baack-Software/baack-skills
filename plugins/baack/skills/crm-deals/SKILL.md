---
name: crm-deals
description: Work the sales pipeline in Baack. Moves deals between stages of their own workflow, marks them won or lost with a reason, updates value, probability, close date and owner, prepares a brief before a call, and finds stalled deals or ones closing soon. Use when someone says "move the Acme deal to negotiation", "we lost Harbour", "what's in the pipeline?", "prep me for my call with Jo" or "which deals are stuck?". Not for leads (crm-leads), making follow-up tasks (crm-followups), forecasting (crm-forecast), or editing a workflow's stages (work-projects).
---

# Deals

Read the `baack` skill first, with its rules on customers and people. Deals
are internal: "move the Acme deal to negotiation" is enough to do it. Check
first when it isn't clear which deal, before many at once, and before
marking a deal won or lost.

## Contract

- **Reads:** deals (`list-deals`, `get-deal`), pipelines
  (`list-pipelines`), contacts (`get-contact`).
- **Writes:** deals (`save-deal`).
- **Never:** moves a deal to a stage of another workflow; marks a deal lost
  without the person's reason; changes a workflow's stages (that's
  `work-projects`, and may affect tasks too); deletes; sends anything to a
  customer.

## The pipeline

A deal's stages are its own workflow's, and a company can have several
pipelines. `baack crm list-pipelines <environment>` shows each workflow
deals use, its stages in order, and the open deals and value at each.
`baack crm list-deals [--workflow <name>] [--stage <name>] [--assignee …]
<environment>` lists the deals: show title, company, stage, value, close
date and owner.

## Steps: changing a deal

1. **Which deal.** `list-deals` or `get-deal`. If two match, ask.
2. **Plan** `baack crm save-deal --deal <urn> --stage <name> <environment>`
   (or `--outcome WON`, `--outcome LOST --reason "<reason>"`, `--value`,
   `--probability`, `--close-date`, `--assignee`). The stage must be one of
   the deal's own workflow's; the plan shows each field before and after.
   Several deals go in one plan with `--input` (`{"deals": [...]}`).
3. **Apply.** A clear request about one deal needs no second yes; won,
   lost, or many deals do.
4. **Say** what changed. After a win, offer `billing-invoices` to draft the
   invoice. A lost reason is worth recording well: `campaign-content-gaps`
   reads them.

## Steps: before a call

1. `baack crm get-deal --deal <urn> <environment>`: the stage and the
   stages ahead, contacts with email and telephone, the lead and page it
   came from, open tasks and invoices.
2. Give a short brief: where it stands, what was promised (open tasks),
   what's next, questions to ask. Facts only from the records; say what's
   missing.

## Steps: stalled and closing

1. `list-deals --stalled-days 14`: open deals not updated in two weeks.
2. `list-deals --closing-before <date>`: deals due to close soon, or with a
   close date already past.
3. Show them with days since the last update, and offer `crm-followups` to
   give each a next step.

## Report

Deals changed (before and after), and what's left for a person: deals with
no owner, close dates passed, deals lost without a recorded reason.
