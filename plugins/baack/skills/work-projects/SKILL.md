---
name: work-projects
description: Plan a project in Baack as tasks with owners, dates and what blocks what, and set up or change the workflow stages its tasks move through. One plan, agreed with the person, before anything is written. Use when someone says "set up a project for…", "break this down into tasks", "add a review stage to our workflow", or "rename the stages". Not for a launch with pages and lists (ops-launch), a single task (work-tasks), reviewing how workflows are used (work-workflow-review), or deal pipelines alone (crm-deals).
---

# Projects and workflows

Read the `baack` skill first, and `baack/references/tools-work.md`. Projects
and tasks are internal, but a project creates many tasks at once and a
workflow's stages affect everyone who uses it, so you always show the whole
plan first.

## Contract

- **Reads:** projects, tasks, workflows and which tasks and deals use each
  stage (`list-projects`, `list-tasks`, `list-workflows --used-by all`).
- **Writes**, once the person agrees: a project (`save-project`), its tasks
  with blockers, owners and dates (`save-task`, one plan), and workflow
  stages (`save-workflow`).
- **Never:** removes a stage tasks or deals are in (the tool refuses; move
  them first); changes a workflow deals use without saying it changes the
  sales pipeline; assigns people without the person naming them; deletes.

## Plan a project

1. **Brief.** The outcome and its date, who's involved, and anything that
   must happen in order. Check `baack work list-projects <environment>` for
   a project that already covers it.
2. **Workflow.** `baack work list-workflows --used-by tasks <environment>`:
   which workflow the team's tasks use. Reuse one; propose a new one only if
   none fits (below).
3. **Draft the tasks:** title as the outcome, owner, due date (the API needs
   one), stage, and what blocks each. Only the next few weeks in detail; the
   rest as one task per milestone. Show them as a table with the chain.
4. **Agree**, then plan the project:

   ```sh
   baack work save-project --name "Winter campaign" --due 2027-01-31 <environment>
   ```

   Apply it, then plan the tasks as one input:

   ```json
   { "tasks": [
     { "title": "Agree the brief with Sales", "due": "2026-12-15", "assignee": "<identity>",
       "project": "Winter campaign", "stage": "To do", "workflow": "Delivery" },
     { "title": "Draft the landing page copy", "due": "2026-12-20", "assignee": "<identity>",
       "project": "Winter campaign", "stage": "To do", "workflow": "Delivery" }
   ] }
   ```

   ```sh
   baack work save-task --input tasks.json <environment>
   ```

5. **Apply**, then link the blockers in a second plan, now the tasks have
   URNs (`"blockedBy": ["<task>"]` on each). A plan that would make a loop
   is refused.
6. **Tell people.** Assigning notifies no one: offer one `notify` message per
   person with their tasks, the text shown first.

## Change a workflow

1. **Read** it with its users:
   `baack work list-workflows --workflow Delivery --used-by all <environment>`.
2. **Propose** the change: new stages, renames, a new order. Say how many
   tasks and deals are in each stage, and who'd notice.
3. **Plan:**

   ```sh
   baack work save-workflow --workflow Delivery --add-stage "Legal check" \
     --stage-order "To do" --stage-order Doing --stage-order "Legal check" \
     --stage-order Review --stage-order Done <environment>
   baack work save-workflow --workflow Delivery --rename-stage "Doing=Writing" <environment>
   baack work save-workflow --name Hiring --add-stage Applied --add-stage Interview --add-stage Offer <environment>
   ```

   If the plan is blocked because a stage to remove is in use, show the
   tasks and deals it lists: they move first (`save-task --stage`, or
   `crm-deals` for deals), or the stage stays. If it warns that deals use the
   workflow, say plainly that the sales pipeline changes too, and get a yes
   for that.
4. **Apply.** If it answers `notApplied: ["stages"]`, the API didn't take
   the stage change: say so, and that a person makes it in Baack's console.

## Report

The project, each task created (title, owner, due, blockers), any workflow
change, messages left, and what's left for a person.
