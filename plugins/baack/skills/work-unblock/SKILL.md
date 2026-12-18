---
name: work-unblock
description: Untangle blocked work in Baack. Follows each task's blockers to the root, finds loops and tasks still marked as blocked by finished work, and shows which single task would free the most. Use when someone asks what's blocked, why something can't start, what's holding a project up, or what to do first to get things moving. Not for re-ranking everything (work-reprioritise), moving dates (work-tasks, work-replan) or finding who's overloaded (work-workload).
---

# Unblock

Read the `baack` skill first, and `baack/references/tools-work.md`.

## Contract

- **Reads:** tasks, their `blockedBy` and `blocking` links, statuses,
  assignees (`list-tasks`, `get-task`).
- **Writes:** only when asked: taking a finished task off another's
  blockers, with a reason saved as a comment (`save-task`).
- **Never:** takes off an unfinished blocker; closes tasks; changes
  priorities (offer `work-reprioritise`).

## Steps

1. **Scope:** a project, a person's tasks, or one task ("why can't this
   start?").
2. **Read** the open tasks in scope, and the finished ones they point to:

   ```sh
   baack work list-tasks --project "Launch" --include-closed <environment>
   baack work get-task --urn <task> <environment>
   ```

   Each task lists `blockedBy` and `blocking` with their titles and
   statuses.
3. **Walk** each blocked task's `blockedBy` chain to tasks with no open
   blockers: the roots. Keep the path.
4. **Find:**
   - **Root blockers:** for each, how many open tasks it holds up, directly
     and through chains, and who has it.
   - **Finished blockers:** tasks still listed as blocking that are
     `COMPLETED` or `CLOSED`.
   - **Status out of step:** tasks marked `BLOCKED` with no open blocker, and
     tasks with open blockers not marked `BLOCKED`.
   - **Loops:** A blocks B blocks A. Nothing in a loop can start.
     (`save-task` refuses to make a new one.)
   - **Unassigned roots:** a root blocker nobody has.
5. **Report**, most freeing first: root, held-up count, assignee, due, the
   chain to the tasks that matter most. Then finished blockers, loops,
   unassigned roots.
6. **Tidy,** if asked: one plan taking the finished blockers off, each with
   a reason:

   ```json
   { "tasks": [ { "urn": "<blocked task>", "removeBlockedBy": ["<finished task>"],
                  "reason": "\"Agree the brief\" was completed on 3 Dec." } ] }
   ```

   ```sh
   baack work save-task --input unblock.json <environment>
   ```

   If the plan warns that a blocker is unfinished, take it out of the input:
   that needs a decision. Apply with `--apply <planId>`. A task that's now
   free can move from `BLOCKED` to `PENDING` if the person says so. Loops
   and unassigned roots go to the person.

Suggest the one task to do first: the root that frees the most work that
matters now.
