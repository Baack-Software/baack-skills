---
name: ops-launch
description: "Plan a product or campaign launch in Baack as one project: tasks in order with what blocks what, draft pages for the launch, and the lists they should appear in. One plan, reviewed with the person, before anything is written. Use when someone says \"plan the launch of…\", \"we're launching X on the 1st\", or \"set up the campaign\". Not for a single task (work-tasks), a single page (content-create), or publishing: pages stay drafts until a publisher publishes."
---

# Plan a launch

Read the `baack` skill first. You set up internal work (a project and its
tasks) and unpublished pages. Nothing goes live: a publisher publishes.

## Contract

- **Reads:** existing projects and tasks (`list-projects`, `list-tasks`),
  pages and lists (`list-pages`, `get-page`, `list-lists`, `get-list`).
- **Writes**, once the person agrees the whole plan: a project
  (`save-project`), its tasks with their blockers (`save-task`), new
  unpublished pages (`create-page`, through `content-create`), and their
  places in lists (`add-to-list`).
- **Never:** publishes; changes an existing page (that's `content-edit`, as
  drafts); invents launch dates, prices or claims; deletes.

## Steps

1. **Brief.** Ask what's launching, the launch date, who's involved, which
   pages it needs (a product page, a landing page, a news post) and where
   they should be listed. Check `list-projects` for a project that already
   covers it.
2. **Work back from the date.** Draft the tasks: title as the outcome, owner,
   due date, and what blocks each (copy before review, review before
   publish, publish before the announcement). Keep it to what this launch
   needs; ask about anything you're guessing.
3. **Pages.** For each new page, agree its path and the page to model it on
   (`content-create`). For each, the list and position it goes in
   (`get-list`).
4. **Show one plan**: the project, the tasks in order with their owners, due
   dates and blockers, the pages with paths, and the list places. Make it
   clear that pages are created unpublished and a publisher publishes them.
   Change it until the person agrees.
5. **Write, in order**, planning and applying each tool with the same
   arguments:
   - `baack work save-project --name <name> --due <date> <environment>`
   - each task with `baack work save-task --project <urn> --title …
     --assignee … --due … <environment>`, then again with `--blocked-by
     <task urn>` once the tasks it waits on exist;
   - each page with `content-create` (`baack content create-page`);
   - each list place with `baack content add-to-list <environment>`.
   Stop and say so if a step is refused; don't work around it.
6. **Report** the project, each task (owner, due, blocked by), each page
   (path, unpublished) and list place, and what's left for people: writing
   or reviewing the copy, the publisher's publish, the announcement. Offer
   `notify` for the task owners, showing the message first.
