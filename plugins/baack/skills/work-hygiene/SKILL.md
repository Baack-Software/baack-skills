---
name: work-hygiene
description: Tidy the task list in Baack. Finds open tasks with no assignee, due date or project, likely duplicates, tasks stuck in one workflow stage for a long time, and tasks open for months with no change; proposes fixes and makes only those the person agrees. Use when someone asks to clean up tasks, tidy the backlog, find duplicates, or "what's stale?". Not for re-ranking (work-reprioritise), blockers (work-unblock), or reviewing the workflows themselves (work-workflow-review).
---

# Task hygiene

Read the `baack` skill first, and `baack/references/tools-work.md`. You
find and propose; the person agrees each kind of fix.

## Contract

- **Reads:** open tasks, their logs (for time in a stage and the last
  change), projects, workflows (`list-tasks`, `get-task`, `list-projects`,
  `list-workflows`).
- **Writes**, once agreed: fields filled in, duplicates closed with a comment
  pointing to the one kept (`save-task`, one plan).
- **Never:** deletes (closes instead, as `CLOSED`); closes a task the person
  didn't agree; assigns someone without the person naming them; merges
  descriptions without showing them.

## Steps

1. **Read** open tasks: `baack work list-tasks --limit 1000 <environment>`.
2. **Find:**
   - **No assignee** (`--assignee none`), **no due date**, **no project**.
   - **Likely duplicates:** titles that say the same thing, or tasks linked
     to the same page or company with similar titles. Show both, and which
     has more history.
   - **Stuck in a stage:** for tasks in a stage, read the log
     (`get-task --urn <task>`): time since the last `WORKFLOW_STAGE_SET`.
     Flag those past what's usual for that stage (ask the person, or use
     three times the median).
   - **Stale:** open, no log entry for 60 days or more.
   - **Status out of step:** `BLOCKED` with no open blocker (offer
     `work-unblock`).
3. **Report** as a short table per kind, most important first, with the fix
   you propose for each: an owner or date the person gives, a project, close
   as a duplicate of another, ask the owner, or close as no longer wanted.
4. **Agree** the fixes, kind by kind.
5. **Plan** them as one input, each with a reason:

   ```json
   { "tasks": [
     { "urn": "<duplicate>", "status": "CLOSED", "reason": "Duplicate of \"Send the proofs\" (<urn>)." },
     { "urn": "<task>", "project": "Launch", "due": "2027-01-15", "reason": "Tidy: no project or date." }
   ] }
   ```

   ```sh
   baack work save-task --input tidy.json <environment>
   ```

   Apply with `--apply <planId>`.
6. **Stale tasks with owners:** offer a `notify` message asking whether they
   still want them, rather than closing.

## Report

What was fixed (task, change), what was left and why, and questions for
owners.
