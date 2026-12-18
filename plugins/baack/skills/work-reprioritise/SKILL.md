---
name: work-reprioritise
description: Re-rank a person's, project's or team's tasks in Baack, and set their priorities to match. Weighs due dates, what each task blocks, what's overdue, and the deals, pages and launches tasks are linked to, then shows every priority before and after with a reason. Use when someone asks to reprioritise, re-rank, sort out priorities, decide what matters most this week, or rebalance a backlog. Not for moving due dates (work-tasks, work-replan), reassigning work (work-workload), or planning goals (assistant).
---

# Reprioritise

Read the `baack` skill first, `baack/references/tools-work.md` and
`references/ranking.md`. You propose a new order; the person agrees it; then
you set the priorities.

## Contract

- **Reads:** the tasks in scope, what they block and are blocked by, their
  links (pages, deals, companies), projects (`list-tasks`, `get-task`;
  deals with `baack crm list-deals` when tasks link to them).
- **Writes:** task priorities, each with its reason as a comment
  (`save-task`, one plan for all).
- **Never:** changes due dates, assignees or status (say what you'd change
  and point to the right skill); reranks someone else's tasks without the
  person saying they may.

## Steps

1. **Scope.** Whose tasks, or which project, and open tasks only. Ask what
   matters most right now if it isn't clear (a launch, a deal closing, a
   date); it's the strongest input.
2. **Read:**

   ```sh
   baack work list-tasks --assignee <identity> <environment>
   baack work list-tasks --project "Launch" <environment>
   ```

   Open tasks are the default. Each task already lists what blocks it and
   what it blocks; follow chains with `get-task --urn <task>` where needed.
3. **Rank** (`references/ranking.md`). Give each task a one-line reason.
4. **Show** the result as a table: task, priority now, proposed, reason,
   ordered by proposed rank. Put tasks whose priority doesn't change below,
   collapsed. Call out what this pushes down.
5. **Agree.** The person adjusts. Re-rank if they change what matters most.
6. **Plan** the changed priorities as one plan, each with its reason:

   ```json
   { "tasks": [
     { "urn": "<task>", "priority": "HIGH", "reason": "Blocks 4 tasks for the Acme launch on 12 Dec." },
     { "urn": "<task>", "priority": "LOW", "reason": "Nothing depends on it, and it's due in March." }
   ] }
   ```

   ```sh
   baack work save-task --input priorities.json <environment>
   ```

   Changing many tasks at once is a bulk change: always show the plan first,
   even if the request was clear.
7. **Apply** with `--apply <planId>` and the same input. Baack's task log
   records each change; the comment says why.
8. **Say** what changed, and anything you noticed but didn't change: overdue
   tasks whose dates are now unrealistic (`work-replan`), blocked tasks with
   a finished blocker (`work-unblock`), someone overloaded (`work-workload`).
   If tasks changed under someone else, offer `notify` with the exact text.
