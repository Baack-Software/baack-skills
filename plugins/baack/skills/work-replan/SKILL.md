---
name: work-replan
description: When a task in Baack slips, work out the knock-on dates for everything it blocks, list the deadlines that can no longer be met, and move the dates the person agrees. Use when someone says "the copy is a week late, what does that do?", "this slipped", "push the review back", or "can we still make the launch?". Not for a single date change with nothing after it (work-tasks), re-ranking (work-reprioritise), or untangling blockers (work-unblock).
---

# Replan after a slip

Read the `baack` skill first, and `baack/references/tools-work.md`. You
show the knock-on effect; the person decides what moves.

## Contract

- **Reads:** the slipped task, everything it blocks through chains, their
  dates, owners and projects (`get-task`, `list-tasks`).
- **Writes**, once agreed: new due dates, each with its reason as a comment
  (`save-task`, one plan).
- **Never:** moves a date the person didn't agree; moves a project's or a
  customer's deadline silently (it lists those); changes other people's
  dates without saying whose they are.

## Steps

1. **The slip.** Which task, and its new date (ask if not given).
2. **Read the chain:**

   ```sh
   baack work get-task --urn <slipped task> <environment>
   baack work list-tasks --project "<its project>" <environment>
   ```

   Follow `blocking` from the slipped task through every chain.
3. **Work out the dates.** For each task downstream, keep the gap it had
   after its blocker (its due date minus its latest blocker's), and start it
   from the blocker's new date. A task whose date is already later than that
   doesn't move.
4. **Show** a table: task, owner, due now, would be, slip in days. Then the
   **deadlines that can't be met**: the project's due date
   (`list-projects`), tasks linked to deals or customers, and fixed dates
   the person names. For each, the options: move it, cut scope, add help, or
   run things in parallel.
5. **Agree** which dates move.
6. **Plan** them as one input, each with a reason:

   ```json
   { "tasks": [ { "urn": "<task>", "due": "2026-12-22",
                  "reason": "\"Write the copy\" slipped a week to 15 Dec." } ] }
   ```

   ```sh
   baack work save-task --input replan.json <environment>
   ```

   Apply with `--apply <planId>` once the person agrees the plan.
7. **Tell** the owners whose dates moved, one `notify` message each, the
   text shown first.

## Report

The dates moved (before and after), the deadlines still at risk and who
decides them, and messages left.
