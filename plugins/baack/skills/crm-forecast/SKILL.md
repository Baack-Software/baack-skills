---
name: crm-forecast
description: The sales pipeline in Baack, per pipeline and stage, with the deals at risk and what changed since last week. Read only. Use when someone asks for a forecast, "what's the pipeline worth?", "what will close this month?", "which deals are at risk?" or "what moved this week?". Not for changing deals (crm-deals), follow-up tasks (crm-followups), or one company (crm-account-brief).
---

# Forecast

Read the `baack` skill first. This reads and reports; it changes nothing.

## Contract

- **Reads:** pipelines (`list-pipelines`) and deals (`list-deals`,
  `get-deal`).
- **Writes:** nothing.
- **Never:** adds values across currencies; adds pipelines together as if
  they were one; changes a deal's probability or date to make the numbers
  work (suggest it, and point to `crm-deals`).

## Steps

1. **Pipelines.** `baack crm list-pipelines <environment>`: each workflow
   deals use, its stages in order, open deals and value per stage. Report
   each pipeline on its own. Mention open deals in no pipeline.
2. **By stage.** A table per pipeline: stage, deals, value. If deals have a
   probability, add a weighted value (value × probability ÷ 100) and say
   it's only as good as the probabilities.
3. **Closing.** `baack crm list-deals --closing-before <end of month or
   quarter> <environment>`: what's expected to close, and the total.
4. **At risk.** Open deals with any of: a close date passed, no update in
   14 days (`--stalled-days 14`), no open task (`get-deal`), no owner, or
   an early stage with a close date soon. One line each, with the reason.
5. **What changed since last week.** Baack keeps no history of a deal's
   fields, so compare what the records can show: deals created, won or lost
   in the last 7 days (`list-deals --include-closed`, by `created` and
   `closed`), and deals updated in that time. Stage moves since last week
   show only if the person has last week's report: compare with it if they
   do, and say so if they don't.
6. **Report**: the totals per pipeline and currency, what's closing, the
   at-risk list, and what changed. Offer `crm-followups` for the at-risk
   deals.
