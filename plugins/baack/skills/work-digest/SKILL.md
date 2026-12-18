---
name: work-digest
description: "Summarise work in Baack for a person, project or team, daily or weekly: what's late, blocked, finished and newly assigned, and what's due next. It changes nothing, so it can run unattended on a schedule and leave the digest in people's Baack notification inboxes. Use when someone asks for a standup summary, a weekly update, \"what happened on the project\", \"what's late\", or a regular report of tasks. Not for changing tasks (work-tasks), re-ranking them (work-reprioritise), or a report across content, deals and invoices (ops-weekly-review)."
---

# Work digest

Read the `baack` skill first, and `baack/references/tools-work.md`. This
skill reads, and delivers a digest.

## Contract

- **Reads:** tasks in scope, their log since the last digest, comments,
  blockers (`list-tasks`, `get-task`, `list-projects`).
- **Writes:** nothing in Baack's records. It delivers the digest to the
  person, or, when scheduled, to the inboxes its settings name (`notify`).
- **Never:** changes a task, even one that's clearly wrong; it says so
  instead.

## Steps

1. **Scope and period:** a person, project or team; since yesterday, since
   last week, or since a date. When unattended, both come from the job's
   settings.
2. **Read** open tasks in scope, and recently finished ones:

   ```sh
   baack work list-tasks --project "Launch" <environment>
   baack work list-tasks --assignee <identity> --include-closed <environment>
   ```

   For what changed in the period, read each task's log
   (`baack work get-task --urn <task> <environment>`): entries such as
   `STATUS_COMPLETED`, `ASSIGNED` and `DUE_DATE_UPDATED`, with when and by
   whom. Read logs only for tasks updated in the period; for a big scope,
   say how many you read.
3. **Write the digest**, short, most urgent first:
   - **Late:** past due (`overdue`), with how late and who has it.
   - **Blocked:** what's blocked and by what (the root, from `work-unblock`'s
     approach).
   - **Due next:** in the coming period (`--due-before`).
   - **Finished:** in the period.
   - **New or reassigned:** in the period, to whom.
   - **Worth a look:** tasks with no assignee or date, high priority but
     blocked, open for a long time with no change. One line each, no more
     than five.
4. End with the one or two things most worth doing next, and which skill would
   do them.

## Delivering it

To the person in the conversation, or to inboxes:

```sh
baack work notify --recipient <identity> --text "<the digest>" <environment>
```

Show the plan's recipients and text first, then apply with `--apply
<planId>`. The first time, the plan says it creates the internal "Team
notifications" group; that's expected.

## Unattended

Runs on a schedule with its own API client. It reports where the job says:
the notification inbox of the people its settings name (`notify`, the only
write it makes; it applies its own plan only for those recipients, and
never for anyone outside the team), or a file. It never creates or changes
tasks or comments. If it can't read something, it says what in the digest
rather than failing silently. Personal data stays out: names of assignees,
yes; customers' contact details, no.
