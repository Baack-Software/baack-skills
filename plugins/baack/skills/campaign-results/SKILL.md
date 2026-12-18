---
name: campaign-results
description: Report which Baack pages bring leads and deals, and suggest what to change. Counts leads and deals by the page they link to, with conversion to deals, deals won and pipeline value, compares sector pages, and suggests changes for a person to decide. Read only. Use when someone asks "which pages bring leads?", "how is the dentists page doing?", "is the campaign working?" or "where do our deals come from?". Not for traffic analytics (Baack doesn't have them), turning sales feedback into content work (campaign-content-gaps), or changing pages (content-edit).
---

# Campaign results

Read the `baack` skill first. This reads and reports; it changes nothing.

**Unconfirmed:** the tools take a lead's or deal's `page` (its `entity`) as
the page it came from. Whether that's what the field means in Baack hasn't
been confirmed yet. Say so at the top of every
report, and treat the numbers as "leads linked to this page".

## Contract

- **Reads:** pages (`list-pages`, `get-page`), leads (`list-leads`), deals
  (`list-deals`), pipelines (`list-pipelines`).
- **Writes:** nothing. Suggestions become work only through other skills
  (`content-edit`, `content-owner-review`, `campaign-content-gaps`), once
  the person asks.
- **Never:** names a contact in the report (companies and counts only);
  claims a page caused a deal; reports visits or traffic, which Baack
  doesn't record; adds values across currencies.

## Steps

1. **Scope.** Which pages (all, `/sectors/*`, one campaign's) and which
   period (`--since`). Default: the last 90 days.
2. **Pages.** `baack content list-pages --path <prefix> <environment>`.
3. **Leads per page.** `baack crm list-leads --include-closed --since <date>
   <environment>`, grouped by `page`; or `--page <path>` for one page. Count
   leads, by source and outcome (converted, closed, in progress).
4. **Deals per page.** `baack crm list-deals --include-closed --page <path>
   <environment>` for each page with leads: open, won and lost, and value
   per currency.
5. **No page.** Count the leads and deals with no page: if most have none,
   the forms may not be tagging leads with their page; suggest `ops-forms`.
6. **Table**, one row per page: leads, converted, deals open, won, lost,
   open value, won value. Pages with no leads in the period too.
7. **Suggestions**, each with its evidence: a page with leads that rarely
   convert (check the lost and closed reasons), a sector page with none, a
   page whose leads come mostly from one source. Content changes go to a
   content owner (`content-owner-review`); gaps in what pages answer to
   `campaign-content-gaps`.
8. **Report** the table, the suggestions, and the caveat about `entity`.
