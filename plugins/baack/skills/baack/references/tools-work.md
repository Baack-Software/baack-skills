# Work tools

```sh
baack work <tool> [options] <environment>
```

| Tool | Does | Writes |
| --- | --- | --- |
| `list-tasks` | Tasks filtered by assignee, project, status, priority, due date, stage, or linked page, person or company; with who has each, its project, stage, what blocks it and what it blocks | Nothing |
| `get-task` | One task with its log (comments and changes, who and when), what blocks it, what it blocks, and its workflow's stages | Nothing |
| `save-task` | Creates or updates one task, or many from `--input`, in one plan: each field before and after; a `reason` saved as a comment in the same apply | Tasks, comments |
| `comment-on-task` | A comment on a task, or a reply to one of its log entries | Comment (task log entry) |
| `list-projects` | Projects with their due dates and counts of open, overdue, blocked and finished tasks | Nothing |
| `save-project` | Creates a project, or changes its name or due date | Project |
| `list-workflows` | Workflows and their stages in order; with `--used-by`, how many tasks and deals are in each stage | Nothing |
| `save-workflow` | Creates a workflow, or adds, renames and reorders its stages. Never removes a stage tasks or deals are in | Workflow |
| `notify` | Leaves a message in people's Baack notification inboxes, on a thread linked to the task or page | Group (once), thread, post, notifications |
| `get-inbox` | An identity's notification inbox, newest first, with each thread's last post | Nothing |

Every write plans first and writes only with `--apply <planId>` and the same
arguments. Tasks are internal: apply when the person asked for the change,
but show a plan that changes many tasks first.

## Values

- **Priority:** `NONE`, `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`.
- **Status:** `UNDEFINED`, `PENDING`, `IN_PROGRESS`, `BLOCKED`, `COMPLETED`,
  `CLOSED`. Open means the first four. Done is `COMPLETED`; `CLOSED` is
  closed without being done.
- **Dates:** `2026-12-31` (taken as 17:00 UTC) or a date and time,
  `2026-12-31T09:30`. Answered as the API's UTC time, `2026-12-31T17:00:00`.
- **People:** an identity URN, or `me` for the token's identity. "My tasks"
  means the person you work with: ask which identity they are.
- **Projects, workflows and stages:** a URN, or a name (case ignored). A
  stage name several workflows have needs `--workflow`.
- **Pages:** a path (`/sectors/vets`, every language at that path) or an
  entity URN.

A task and a deal each select their own workflow, through the stage they're
in (`workflowStage`); they can select the same one. So a workflow's users are
the tasks and deals in its stages, which is what `list-workflows --used-by`
counts.

## list-tasks

| Option | Value |
| --- | --- |
| `--assignee` | Identity URN, `me`, or `none` (unassigned) |
| `--project` | Project URN or name |
| `--status` | One or several with commas (`PENDING,BLOCKED`). Default: open |
| `--priority` | One or several with commas |
| `--due-before`, `--due-after` | A date |
| `--overdue` | Open and past due |
| `--link-page`, `--link-person`, `--link-company` | Linked to this page, identity or company (repeatable) |
| `--stage` | A stage (URN or name); with `--workflow` for a name several workflows have |
| `--workflow` | Alone: tasks in any of the workflow's stages |
| `--include-closed` | Include `COMPLETED` and `CLOSED` |
| `--limit` | At most this many (default 200); `count` is always the full number |

Each task: `urn`, `title`, `status`, `priority`, `due`, `overdue`,
`assignee` (urn, label), `project` (urn, name), `stage` (urn, name,
workflow), `blockedBy` and `blocking` (urn, title, status), `links` (pages,
people, companies, tasks). Earliest due first.

## get-task

`--urn <task>`. Answers `task` (as above, plus description, created,
updated, and the assignee and due date of each blocker and blocked task),
`workflow` (its stages in order, the current one marked), `comments` and the
whole `log`: each entry's `urn`, `at`, `activity` (`COMMENT_ADDED`,
`STATUS_COMPLETED`, `PRIORITY_HIGH`, `ASSIGNED`, `WORKFLOW_STAGE_SET`,
`DUE_DATE_UPDATED` and so on), `by`, and for comments `comment` and
`replyTo`. Time in a stage is the gap between `WORKFLOW_STAGE_SET` entries
for different stages: an `UNSET` then `SET` of the same stage within seconds
is an update to the task, not a move.

## save-task

One task from options:

| Option | Value |
| --- | --- |
| `--urn` | The task to change. Without it, a new task |
| `--title`, `--description` | Text |
| `--assignee` | Identity URN, `me`, or `none` |
| `--priority`, `--status` | As above |
| `--due` | A date, or `none`. **A new task needs one** (the API requires it) |
| `--project` | URN, name, or `none` |
| `--stage` (`--workflow`) | URN, name, or `none` |
| `--link-page`, `--link-person`, `--link-company` | Adds a link (repeatable). Links are only added |
| `--blocked-by` | Adds a task this one waits on (repeatable) |
| `--remove-blocked-by` | Takes a blocker off (repeatable); warns if it's unfinished |
| `--reason` | Why: saved as a comment on the task in the same apply |

Many tasks: `--input tasks.json` with

```json
{ "tasks": [
  { "urn": "<task>", "priority": "HIGH", "reason": "Blocks 4 tasks for the launch on 12 Dec." },
  { "title": "Send the printer the proofs", "due": "2026-12-18", "assignee": "<identity>",
    "project": "Launch", "stage": "To do", "workflow": "Delivery",
    "blockedBy": ["<task>"], "links": { "pages": ["/sectors/vets"], "people": [], "companies": [] } }
] }
```

The plan lists each task's `action` (`create`, `update`, `unchanged`), its
`changes` (field, before, after) and `reason`, `counts`, and warnings: a
bulk change, a task assigned to someone else (assigning notifies no one), an
unfinished blocker taken off. A blocker that would make a loop, or a task
that doesn't exist, blocks the plan. A new task whose title an open task
already has is that task: change the title if a second one is meant. A
reason already among a task's comments isn't added again, so a stopped apply
can be planned and applied again. Apply answers `notApplied` for any field
the API didn't keep: tell the person. The API clears a task's stage on every
update that doesn't move it, so apply puts the stage back and answers
`stageRestored` (the task's log shows it unset and set again). It answers
`commentNotShown` when the reason was saved but isn't in the task's log: say
so, give the person the text, and don't apply it again. A new task can't be a blocker in the same plan: create
it, then link it.

## comment-on-task

`--urn <task> --text "<comment>"`, and `--reply-to <log entry urn>` (from
`get-task`) for a reply. The same comment already on the task is not added
twice. `applied: false` with `commentNotShown` means the API saved the
comment without its task (seen in December 2026): no one will see it, so
give the person the text to add in Baack, and don't apply it again.

## list-projects, save-project

`list-projects [--query <text>]`: each project's `urn`, `name`, `due`, and
`tasks` (open, overdue, blocked, completed, closed); and how many open tasks
have no project.

`save-project --name "<name>" [--due <date>]` creates one; with `--urn` it
renames it or moves its date (`--due none` clears it). A new project with an
existing project's name is that project.

## list-workflows, save-workflow

`list-workflows [--workflow <urn|name>] [--used-by tasks|deals|all]`: each
workflow's stages in order. With `--used-by`, each stage's and the
workflow's `tasks` and `deals` (open and total), and `selectedBy` (which
kinds of record use it).

`save-workflow`:

| Option | Value |
| --- | --- |
| `--workflow` | The workflow to change (URN or name). Without it, a new one called `--name` |
| `--name` | A new workflow's name, or a new name |
| `--add-stage` | A stage added at the end (repeatable, in order) |
| `--rename-stage` | `"Old=New"` (repeatable) |
| `--stage-order` | Stage names in the order wanted (repeatable); others follow in their order |

Or `--input` with `{ "stages": ["To do", "Doing", "Review", "Done"] }`, the
whole list in order (stages matched by name or `urn`). A stage left out is
removed only if no task or deal is in it; otherwise the plan is blocked and
lists them. When deals use the workflow, the plan says it changes the sales
pipeline too. **Unconfirmed:** the API's spec says stages are ignored when a
workflow is updated; apply reads it back and answers `notApplied: ["stages"]`
if so. Then the change is for a person in Baack's console.

## notify

| Option | Value |
| --- | --- |
| `--recipient` | Identity URN or `me` (repeatable) |
| `--text` | The exact message |
| `--task` | The task it's about (one) |
| `--page` | Or the page it's about (path or URN) |
| `--confirm-outward` | At apply, when a recipient is outside the team |

It posts the text (as the token's identity) on a thread linked to the task
(`TASK_DISCUSSION`) or page (`ENTITY_DISCUSSION`), or a general
`Notifications` thread, and adds a notification to each recipient's inbox.
A thread needs a group: it uses the company's internal group **"Team
notifications"**, and the first plan creates it, with no members, so only
the recipients named are told; the plan says so. A group of that name with
members outside the team blocks the plan. Planned again after an apply, it
reuses the thread, doesn't post the same text twice, and skips recipients
already notified. One message per person, saying what changed and why; not
one per task.

## get-inbox

`get-inbox [--identity <urn|me>] [--limit <n>]`: `count` and each
notification's `count`, `at`, `thread` (name, purpose, links) and
`lastPost` (at, by, text).
