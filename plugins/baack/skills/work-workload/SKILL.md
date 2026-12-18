---
name: work-workload
description: Show each person's open tasks in Baack against their due dates, find who's overloaded or idle, and suggest reassignments, which are made only once the person confirms them. Use when someone asks "who's overloaded?", "who has capacity?", "balance the team's work", or "how much is on Sam's plate?". Not for re-ranking (work-reprioritise), one reassignment (work-tasks), or handing over everything when someone leaves (ops-handover).
---

# Workload

Read the `baack` skill first, and `baack/references/tools-work.md`.
Reassigning changes someone else's work, so every reassignment is
confirmed first.

## Contract

- **Reads:** open tasks by assignee, due dates, priorities, blockers
  (`list-tasks`).
- **Writes**, only once confirmed: new assignees, each with a reason as a
  comment (`save-task`, one plan), and messages to the people affected
  (`notify`, the text shown first).
- **Never:** reassigns without a yes; judges people's performance; guesses
  task sizes (asks for the big ones).

## Steps

1. **Scope:** the team, a project, or named people.
2. **Read** open tasks: `baack work list-tasks --limit 1000 <environment>`
   (or `--project`). Group by `assignee`.
3. **Show** a table per person: open tasks, overdue, due this week, due next
   week, `HIGH` or `CRITICAL`, blocked. Then unassigned tasks.
4. **Find:** people with more due this week than others by a clear margin,
   or many overdue; people with little due; high-priority tasks that are
   unassigned. Ask the person about time off and part-timers: the API
   doesn't know.
5. **Suggest** reassignments: task, from, to, why (in a line). Prefer moving
   tasks that aren't started and don't need the current owner's knowledge.
6. **Confirm**, then plan the agreed ones as one input:

   ```json
   { "tasks": [ { "urn": "<task>", "assignee": "<identity>",
                  "reason": "Sam has 9 tasks due this week; Kim has 2." } ] }
   ```

   ```sh
   baack work save-task --input reassign.json <environment>
   ```

   Apply with `--apply <planId>`.
7. **Tell** both people for each move: one `notify` message per person,
   listing their changes, the text agreed first.

## Report

Who had what before and after, the moves made, messages left, and anything
still overloaded.
