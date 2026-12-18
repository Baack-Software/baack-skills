---
name: work-workflow-review
description: Review how a company's task and deal workflows in Baack are designed and used. Reads the workflows, which tasks and deals select each, and the task log to see how long work sits in each stage, which stages are skipped, and where work piles up; suggests changes to stages for a person to make. Changes nothing itself. Use when someone asks "is our workflow working?", "where does work get stuck?", "do we need this stage?", or "review our stages". Not for making the change (work-projects), stuck individual tasks (work-hygiene), or the sales pipeline's numbers (crm-forecast).
---

# Workflow review

Read the `baack` skill first, and `baack/references/tools-work.md`. This
skill reads and reports. Changing stages affects everyone's work, so
changes go through `work-projects`, with the person's agreement.

## Contract

- **Reads:** workflows and their stages, which tasks and deals are in each
  (`list-workflows --used-by all`), tasks (`list-tasks --include-closed`)
  and their logs (`get-task`).
- **Writes:** nothing.
- **Never:** changes a workflow or a task; reads more task logs than it
  needs (it samples, and says so).

## Steps

1. **Read the workflows:**

   ```sh
   baack work list-workflows --used-by all <environment>
   ```

   For each: its stages in order, how many open and finished tasks and
   deals are in each, and whether tasks, deals or both select it. A task
   and a deal each select their own workflow; they can share one.
2. **Read tasks' histories.** For each workflow, take the tasks in its
   stages (`baack work list-tasks --workflow <name> --include-closed
   <environment>`), up to 50 finished in the last three months and the open
   ones, and read each log (`get-task --urn <task>`). From the
   `WORKFLOW_STAGE_SET` entries (and `STATUS_*`), work out:
   - **Time in each stage:** median and longest.
   - **Skipped stages:** tasks that went past a stage without entering it.
   - **Backwards moves:** a task returning to an earlier stage (rework).
   - **Pile-ups:** stages holding many open tasks, or tasks sitting longer
     than the stage's median by far.
   - **Unused:** stages no task or deal has entered.
3. **Compare** workflows: projects using different workflows for the same
   kind of work; stages with the same meaning but different names.
4. **Suggest**, each with its evidence in a line: merge, split, rename,
   reorder or drop a stage (dropping only once nothing is in it); add a
   stage where work waits on someone (a review, a sign-off). Say which
   suggestions would also change a sales pipeline (deals use it).
5. **Hand over:** the agreed suggestions go to `work-projects` to plan with
   `save-workflow`.

## Report

Per workflow: stages with counts and time in each, the findings, and the
suggestions with their evidence. Say how many task logs you read.
