# Tools, and how to run them

The tools below are the `baack` command (`@baack-software/baack-tools`). If
a tool answers in a way its reference doesn't describe, stop and report it
rather than working round it. Never call the API another way (no `curl`, no
ad hoc scripts): the command is what holds the rules.

Each tool is a `baack` command. Run the command, even if a Baack MCP server
is connected: the server isn't ready to depend on yet. When it is, its MCP
tools will have the same names and arguments.

"Tool" here means one of these commands. A **task** is always a Baack task: a
piece of work for a person.

```sh
baack get-context <environment>
baack <area> <tool> [arguments] <environment>
```

`<environment>` is the options of the environment the person chose
(`setup.md`): `--profile <name>` or `--env <file>`, on every command. The
API's URL and the token come from that file only. With neither, they come
from the shell (`BAACK_API_URL`, `BAACK_API_TOKEN`), then the file
`baack setup` saved. Never read those files yourself.

Output is JSON; a failure is JSON with an `error` and exit code 1.

`notify`, `post-message` and `--assignee me` act as the API client's own
identity. An API client without one gets `NO_IDENTITY`: say so, and that an
administrator can give the API client an identity in Baack's console
(`setup.md`). Everything else works without one.

Three commands set things up rather than doing work (`setup.md`):

- `baack env list [--check] [--env <file> | --profile <name>] [--dir <dir>]`:
  the environments to choose from, with each one's API, whether it has a
  token, the options that pick it, and with `--check` its company. Never a
  token. `--check` signs in with every token it lists: give the chosen
  environment's `--env` or `--profile` with it.
- `baack setup --check`: whether one environment has a token and where
  from, never the token.
- `baack setup [--profile <name>]`: the person runs it in their own
  terminal. It refuses to run through you.

Don't use `--mock`: it's for developing the command, and its companies are
made up.

## Writes: plan, then apply

Every write runs twice with the same arguments:

1. **Plan** (the default): writes nothing, and prints what would change and a
   `planId`. Show it to the person, in words they can check.
2. **Apply** (`--apply <planId>`, or `mode: "apply"` with the tool): makes the
   changes. It is refused if the arguments or the content changed since the
   plan; plan again.

If an apply stops part way, run the same plan and apply again: it creates only
what is missing, and says what was already there.

## Tools by area

Each area's tools, their options and the values their fields take are in
their own file. Read the one for the area you're working in.

| Area | Tools | Reference |
| --- | --- | --- |
| Content | `list-pages`, `get-page`, `get-list`, `list-lists`, `get-history`, `list-drafts`, `check-links`, `page-weight`; writes: `create-page`, `save-drafts`, `add-to-list`, `request-approval`, `add-item`, `restore-version`, `create-translation`, `upload-image`, `replace-in-content`, `set-published-date`, `rename-page` | `tools-content.md` |
| Work | `list-tasks`, `get-task`, `list-projects`, `list-workflows`, `get-inbox`; writes: `save-task`, `comment-on-task`, `save-project`, `save-workflow`, `notify` | `tools-work.md` |
| CRM | `find-contacts`, `get-contact`, `list-leads`, `list-deals`, `get-deal`, `list-pipelines`; writes: `save-contact`, `save-lead`, `convert-lead`, `save-deal` | `tools-crm.md` |
| Community | `list-groups`, `list-members`, `list-threads`, `get-thread`; writes: `save-membership`, `post-message` | `tools-community.md` |
| Billing | `list-invoices`, `get-invoice`; writes: `draft-invoice` | `tools-billing.md` |
| Operations | `get-usage` | `tools-ops.md` |

Run any of them as `baack <area> <tool> [options] <environment>`, for
example `baack work list-tasks --assignee me --overdue --profile staging`.
`baack <area> <tool> --help` lists a tool's options. Arguments too long for
the command line (many items, many tasks) go in a JSON file passed with
`--input <file>`; write it somewhere outside the site's repository, such as
a temporary folder, and never put a token in it.

## Environment tools

For comparing and syncing two environments (`content-environments`). Each
takes two: `--from` and `--to` are each a profile's name or an env file's
path, the `ref` of an entry in `baack env list`.

| Tool | Does | Writes |
| --- | --- | --- |
| `content compare-environments --from <env> --to <env>` | Matches pages by path, language and variant, and items by type, name and sort order; reports new, changed, the same, only in the target, and what can't be copied as is. A first pass lists both environments' pages and reads items and histories only for pages published later in the source than in the target, only in the source, or with drafts waiting in the source; the rest count as `unchanged` (`summary.firstPass`, listed with `--include-same`). `--full` reads every page. A page that can't be read is reported `unreadable` and the rest go on. Filters: `--path`, `--language`, `--variant`, `--item`. `--source-version match\|live\|latest` (default `match`: live values on a published page, the newest on an unpublished one). Refuses the same company on the same API | Nothing |
| `content sync-environments --from <env> --to <env> --select <path>[#<item>]` | Copies the selection into the target: a page it lacks is created unpublished with its items; changed items get new versions (drafts on a published page): the source's published value, then its latest draft on top if one is waiting. `--source-version live\|latest` copies one of the two. `--publish`, after a publisher's yes, publishes pages that are published in the source, before saving that draft. Plan, then `--apply <planId>`; refused if either environment changed since the plan. `--select` repeats, and takes `/path/*` for the pages under a path. Without `--allow-live`, refuses new items on a published target page. Saves on top of a draft already waiting in the target, with a warning. Leaves a value naming the source environment unless `--confirm <path#item>`. Never copies images, or `published` dates without `--published-dates`. Shows the source lists each whole page is in; `--add-to-lists` (or `--list <name>`) adds it to the target's list of the same name, `--list-position top\|bottom` | In the target only |

## Errors

Report what failed, what was already done, and what the person can do. Don't
retry a write that failed with anything but a rate limit, and don't work
round a refusal: a refused plan or apply is a rule doing its job.
