---
name: work-tasks
description: "Find, create, assign and update tasks in Baack, and summarise what's blocked or late. Handles one task or a few at a time: \"add a task to call the printer by Friday\", \"move the brochure task to Sam\", \"what's on my list?\", \"mark the logo task done\", \"tell Sam it's theirs now\". Use for everyday task requests in Baack. Not for re-ranking many tasks (work-reprioritise), untangling blockers (work-unblock), moving dates after a slip (work-replan), regular summaries (work-digest), planning a project (work-projects), or planning someone's work at a high level (assistant)."
---

# Tasks

Read the `baack` skill first, and `baack/references/tools-work.md`. Tasks
are internal: you change them when asked, then say what changed. You check
first only when it's unclear which task is meant, when one request changes
many tasks, or when it touches someone else's work in a way they'd want to
know about.

## Contract

- **Reads:** tasks, their log, comments and links, projects, workflows,
  people (`list-tasks`, `get-task`, `list-projects`, `list-workflows`).
- **Writes:** tasks (`save-task`), comments (`comment-on-task`), and inbox
  messages when the person agrees the text (`notify`).
- **Never:** deletes a task (close it); changes permissions; puts a
  customer's contact details in a task that doesn't need them.

## Finding

1. **Who is "me".** The API client isn't the person. The first time they say
   "my tasks", ask which identity they are in Baack, and use that URN as
   `--assignee`. (`--assignee me` is the token's own identity.)
2. **List:**

   ```sh
   baack work list-tasks --assignee <identity> <environment>
   baack work list-tasks --project "Launch" --overdue <environment>
   baack work list-tasks --link-page /sectors/vets --include-closed <environment>
   ```

   Other filters: `--status`, `--priority`, `--due-before`, `--due-after`,
   `--stage`, `--link-person`, `--link-company`.
3. **Show** a short table: title, assignee, priority, due (late ones
   marked), status, what blocks it.
4. **One task in full:** `baack work get-task --urn <task> <environment>`
   shows its comments, changes, blockers and workflow stage.

## Changing

1. **Which task.** If more than one matches, show them and ask.
2. **Plan:**

   ```sh
   baack work save-task --urn <task> --assignee <identity> --due 2026-12-18 \
     --reason "Sam has the brief; Kim is away until January." <environment>
   ```

   Show each changed field before and after, and the warnings.
3. **Apply** with the same arguments and `--apply <planId>`, without asking
   again when the request was clear and it's one or two tasks. Ask first
   when changing a task someone else owns in a way they'd notice, or more
   than a few tasks: then use one plan for all of them (`--input` with a
   `tasks` list).
4. **Say** what changed, in a line per task.
5. **Tell them?** Assigning doesn't notify anyone. When a task was assigned
   to someone else or changed under them, offer to leave them a message.
   Show the exact text and who it's to, then:

   ```sh
   baack work notify --recipient <identity> --task <task> \
     --text "The brochure task is yours now, due 18 Dec: Kim is away." <environment>
   ```

   Apply once the person says yes. One message per person, not one per task.

## Creating

1. Check `list-tasks` for an open task that already covers it, and offer
   that instead of a duplicate. (`save-task` treats a new task with an open
   task's exact title as that task.)
2. Title says the outcome ("Send the printer the final proofs"), not the
   topic. The API needs a **due date** on a new task: ask for one if the
   person didn't give it. Add an assignee only when they give one. Link the
   page, person or company it's about (`--link-page`, `--link-person`,
   `--link-company`), the project (`--project`) and stage (`--stage`) when
   known.

   ```sh
   baack work save-task --title "Send the printer the final proofs" --due 2026-12-12 \
     --project Launch --link-page /sectors/vets <environment>
   ```

3. Plan, show, apply as above.

## Reasons

When a change isn't obvious (a date moved, a priority changed, a task
reassigned), give `--reason`: it's saved as a comment with the change.
Baack's task log already records what changed and who changed it; the
comment says why, so whoever looks next can see it. To comment without a
change, or reply to a comment:

```sh
baack work comment-on-task --urn <task> --text "Prices are in the brief." \
  [--reply-to <log entry>] <environment>
```

"Done" is `COMPLETED`. `CLOSED` means closed without being done (dropped,
duplicate, no longer wanted): say which you're using.

## Report

What changed (task, field, before, after), any message left and to whom,
and what's left for a person.
