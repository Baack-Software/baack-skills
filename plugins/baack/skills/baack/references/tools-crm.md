# CRM tools

```sh
baack crm <tool> [options] <environment>
```

| Tool | Does | Writes |
| --- | --- | --- |
| `find-contacts` | People and companies matching a query over name, email, telephone and company, each with its likely duplicates; or, with `--all`, only the groups of likely duplicates | Nothing |
| `get-contact` | One person or company with their leads, deals, open tasks and invoices; a company also lists the people at it | Nothing |
| `save-contact` | Creates or updates a person (identity, person, name, email, telephone, address, company link) or a company. Refuses a likely duplicate unless `--allow-duplicate` | Identity, person, person name, email, telephone, address, company (plan, then `--apply`) |
| `list-leads` | Leads by status, outcome, source, assignee, date or page, newest first, with counts by status and source | Nothing |
| `save-lead` | Creates or updates leads, one or many in one plan. Closing needs a reason | Lead (plan, then `--apply`) |
| `convert-lead` | Makes a deal from a lead, in a stage of the workflow you name, and marks the lead `CONVERTED` | Deal, lead (plan, then `--apply`) |
| `list-deals` | Deals (open by default) with their stage and workflow names, by workflow, stage, assignee, stalled days, closing date or page | Nothing |
| `get-deal` | One deal: its stage among its workflow's stages, contacts, lead, page, open tasks and invoices | Nothing |
| `save-deal` | Creates or updates deals, one or many in one plan: stage, outcome, probability, value, close date, assignee | Deal (plan, then `--apply`) |
| `list-pipelines` | The workflows deals use, each with its stages in order and the count and value of open deals at each | Nothing |

**Personal data.** Lists name people and companies only; contact details
(emails, telephones, addresses) come from `find-contacts`, `get-contact` and
`get-deal`, when the task needs them. Never copy them anywhere but Baack.

**Pipelines.** A deal links to its workflow through its stage
(`workflowStage`). Deals and tasks each select their own workflow, and can
share one. So a company's pipelines are the workflows its deals use, and a
deal's stages are its own workflow's: `list-pipelines` shows them, and the
tools refuse a stage from another workflow. There is no default pipeline.

**Values** are an amount and a currency code: `1200 GBP`, `GBP 1200.50`.
Baack stores them in the smallest unit (pence); the tools answer them as
`1200.00 GBP`. Totals are per currency, never added across currencies.
**Dates** are `2026-12-31` (taken as 17:00 UTC) or a date and time.

## find-contacts

| Option | Value |
| --- | --- |
| `--query` | Part of a name, email address, telephone number (digits; spaces and `+44`/`0` don't matter) or company name |
| `--kind` | `person` or `company` (default both) |
| `--all` | Without `--query`: only the groups of likely duplicates across every contact, for tidying |
| `--limit` | At most this many of each kind (default 25) |

Answers `people` (urn, name, emails, telephones, companies) and `companies`
(urn, name, how many people are at it), each with `likelyDuplicates`: other
records with `why` (`same email`, `same telephone`, `very similar name at the
same company`; for companies, `very similar name`, ignoring Ltd, Limited and
the like). Telephones match on their last nine digits.

## get-contact

| Option | Value |
| --- | --- |
| `--contact` | A person's URN (an identity) |
| `--company` | A company's URN |

One of the two. Answers the person (names, label, emails, telephones,
addresses, companies) or company (name, parent, people), then `leads`,
`deals` (with stage and workflow), `openTasks` (tasks linked to them that
aren't `COMPLETED` or `CLOSED`), and `invoices`. If tasks or invoices can't
be read (the API client lacks the permission), they're `null` and `notes`
says why.

## save-contact

| Option | Value |
| --- | --- |
| `--contact` | The person to update (identity URN). Without it or `--company`, creates one |
| `--company` | The company to update (company URN) |
| `--kind` | For a new record: `person` (default) or `company` |
| `--name` | A person's full name (the first word is the given name, the rest the family name), or a company's name |
| `--given-name`, `--family-name` | A person's names, instead of `--name` |
| `--label` | The person's label, as Baack lists them |
| `--email-address` | An email address to add, beside any they have |
| `--replace-email-address` | The existing address that `--email-address` replaces (changed in place) |
| `--telephone` | A telephone number to add |
| `--street`, `--postal-code` | An address to add (both needed), with `--locality`, `--region`, `--country-code` (`GB`) |
| `--link-company` | A company (URN) the person is at; repeatable |
| `--allow-duplicate` | Create even though it looks like an existing contact, once the person says it's someone else |

Nothing is removed: old emails, telephones and addresses stay. The plan
shows `changes` (each field before and after), `likelyDuplicates`, and
`writes` (the records it creates or updates, in order: identity, person,
name, email, telephone, address). A likely duplicate blocks the plan.
Adding an email or telephone another contact has is a warning.

The spec marks an identity's companies as ignored on update: linking an
existing person to a company is tried, checked after, and reported in
`notApplied` if it didn't take. A new person's companies are set when the
identity is created.

If an apply stops part way, the error `PARTLY_DONE` lists what was written
and what wasn't, and for a new person names the identity it created: plan
again with `--contact <that urn>` and the same details, which writes only
what's missing.

## list-leads

| Option | Value |
| --- | --- |
| `--status` | `NEW`, `CONTACTED`, `QUALIFIED` |
| `--outcome` | `IN_PROGRESS` (the default), `CONVERTED`, `CLOSED` |
| `--include-closed` | Every outcome |
| `--source` | `UNKNOWN`, `ADS`, `CALL`, `EMAIL`, `EVENT`, `REFERRAL`, `SOCIAL`, `WEBSITE` |
| `--assignee` | An identity URN, part of a name, or `none` for unassigned |
| `--since` | Created on or after this date |
| `--page` | Leads from this page: a path (every language) or an entity URN |
| `--limit` | At most this many (default 50) |

Each lead: urn, title, status, outcome, closed reason, source, assignee,
contact and company (names only), value, page (urn and path), created,
updated. Plus `count`, `byStatus`, `bySource` and `value`.

A lead's `page` is its `entity`. That this is the page the lead came from is
**not yet confirmed** with the API: say so when it matters.

## save-lead

| Option | Value |
| --- | --- |
| `--lead` | The lead to update (URN). Without it, creates one (needs `--title`; starts `NEW`, `IN_PROGRESS`) |
| `--title` | Title |
| `--status` | `NEW`, `CONTACTED`, `QUALIFIED` |
| `--outcome` | `IN_PROGRESS` or `CLOSED`. `CLOSED` needs `--reason` (refused with `REASON_REQUIRED`). `CONVERTED` is refused: use `convert-lead` |
| `--reason` | Why it was closed (`closedReason`) |
| `--source` | As in `list-leads` |
| `--assignee` | Who works it (identity URN) |
| `--contact` | The person it's from (identity URN) |
| `--company` | Their company (company URN) |
| `--value` | `1200 GBP` |
| `--page` | The page it came from: a path (one language only) or entity URN |

Many leads in one plan go in `--input`:
`{"leads": [{"lead": "<urn>", "outcome": "CLOSED", "reason": "Not a fit"}, ...]}`
with the same names. The plan lists each lead's `changes`, before and after.

## convert-lead

| Option | Value |
| --- | --- |
| `--lead` | The lead (URN) |
| `--workflow` | The deal's pipeline: a workflow's name or URN. Required: without it the error lists the workflows deals use |
| `--stage` | A stage of that workflow (default its first) |
| `--title` | The deal's title (default the lead's) |
| `--value` | The deal's value (default the lead's) |
| `--assignee` | Who owns the deal (default the lead's assignee) |
| `--probability` | 0 to 100 |
| `--close-date` | Expected close date |

The deal copies the lead's contact, company and page, and names the lead as
its `leadSource`. The plan shows the deal and the lead's change (`outcome`
to `CONVERTED`). Apply creates the deal first, then updates the lead. If the
lead's update fails, the error `PARTLY_DONE` names the deal it made: plan
`convert-lead --lead <urn>` again and apply it, which finds that deal and
only sets the lead's outcome. If Baack marks the lead converted itself when
the deal is made, the second write is skipped and `notes` says so. Refused:
a closed lead (`LEAD_CLOSED`: reopen it with `save-lead` first), an already
converted one (`ALREADY_CONVERTED`), a stage of another workflow
(`STAGE_NOT_IN_WORKFLOW`).

## list-deals

| Option | Value |
| --- | --- |
| `--outcome` | `OPEN` (the default), `WON`, `LOST` |
| `--include-closed` | Every outcome |
| `--workflow` | A workflow's name or URN |
| `--stage` | A stage name (with `--workflow`) or a stage URN |
| `--assignee` | An identity URN, part of a name, or `none` |
| `--stalled-days` | Only deals with no update in this many days |
| `--closing-before` | Only deals expected to close before this date |
| `--page` | Deals from this page: a path or entity URN |
| `--limit` | At most this many (default 50) |

Each deal: urn, title, workflow and stage (names and URNs), outcome, lost
reason, assignee, value, probability, target close, companies, contacts
(names), lead, page, created, updated, `daysSinceUpdate`. Soonest closing
first. Plus `count` and `value`. "Stalled" is the deal's own last update:
tasks and calls about it don't count.

## get-deal

| Option | Value |
| --- | --- |
| `--deal` | The deal (URN) |

The deal as in the list, plus `stages` (its workflow's stages in order, the
current one marked), `contacts` with their emails and telephones (for a
call), `lead` (title, source, created), `openTasks` linked to its contacts
or companies, and `invoices`.

## save-deal

| Option | Value |
| --- | --- |
| `--deal` | The deal to update (URN). Without it, creates one (needs `--title` and `--workflow`) |
| `--title` | Title |
| `--workflow` | A new deal's workflow. For an existing deal, only its own (another is refused: `WORKFLOW_MISMATCH`) |
| `--stage` | A stage of the deal's workflow (name or URN); a new deal starts at the first |
| `--outcome` | `OPEN`, `WON`, `LOST`. `LOST` needs `--reason`. Closing sets the close date to now; reopening clears it |
| `--reason` | Why it was lost (`lostReason`) |
| `--probability` | 0 to 100 |
| `--value` | `12000 GBP` |
| `--close-date` | Expected close date |
| `--assignee` | Who owns it (identity URN) |
| `--company` | A company (URN) to add to the deal |
| `--contact` | A new deal's contact (identity URN). The API ignores contacts on update, so this is refused for an existing deal |

Many deals in one plan go in `--input`:
`{"deals": [{"deal": "<urn>", "stage": "Negotiation"}, {"deal": "<urn>", "outcome": "LOST", "reason": "Price"}]}`.
The plan lists each deal's `changes`, before and after.

## list-pipelines

No options. Answers `pipelines`, the workflows deals use, each with `stages`
in order (name, open deals, open value), and the workflow's open deals,
value, won and lost; `otherWorkflows`, which no deal uses (task workflows,
or pipelines without deals yet); and any open deals whose stage is in no
workflow found.

## Errors

`MISSING_ARGUMENT`, `BAD_ARGUMENT`, `NOT_FOUND`, `PAGE_NOT_FOUND`,
`AMBIGUOUS_PAGE`, `UNKNOWN_WORKFLOW`, `AMBIGUOUS_WORKFLOW`,
`STAGE_NOT_IN_WORKFLOW`, `WORKFLOW_MISMATCH`, `REASON_REQUIRED`,
`USE_CONVERT_LEAD`, `LEAD_CLOSED`, `ALREADY_CONVERTED`, `SEVERAL_DEALS`,
`PARTLY_DONE` (with `details.done` and `details.notDone`), and the plan
errors `PLAN_REQUIRED`, `PLAN_CHANGED`, `PLAN_BLOCKED`.
