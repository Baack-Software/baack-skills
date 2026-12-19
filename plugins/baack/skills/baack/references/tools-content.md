# Content tools

Every tool here is `baack content <tool> [options] <environment>` (or
`baack <tool> ...`), where `<environment>` is `--profile <name>` or
`--env <file>` (`setup.md`). Output is JSON. Write tools plan by default and
write only with `--apply <planId>` and the same arguments (`tools.md`).

No tool here publishes, deletes, or changes permissions (`sync-environments`,
in `tools.md`, publishes only with `--publish`). Changes to a
published page's existing items are saved as **drafts**: the live page stays
as it is until a publisher publishes in Baack. A **new item** on a published
page is **live at once**, so the tools that create one refuse it without
`--allow-live` (only after a yes from someone allowed to publish).

| Tool | Does | Writes |
| --- | --- | --- |
| `list-pages` | Pages, filtered by path prefix, language, variant and status | Nothing |
| `get-page` | One page's items, live or newest (`--latest`), markdown as source. Exact match only: a miss is reported, never another language or variant | Nothing |
| `get-list` | An entity list's entries in order, with each entry's path, language and status | Nothing |
| `list-lists` | The company's entity lists, with how many entries each has | Nothing |
| `get-history` | An item's versions, newest first: which is live, which are drafts waiting, when each was saved and by whom (when the API says) | Nothing |
| `list-drafts` | Pages with drafts waiting to be published: per item, how old the draft is and who saved it; unpublished pages | Nothing |
| `check-links` | Every link item and link in markdown under a path: each distinct address checked once, politely; broken, redirected, insecure, not checked | Nothing (plain `HEAD`/`GET` requests to the addresses) |
| `page-weight` | Image items under a path: each file's size, whether it's WebP, the heaviest first | Nothing (`HEAD` requests to the image files) |
| `create-page` | Creates an unpublished page with all its items | New unpublished page |
| `save-drafts` | New versions of existing items, before and after for each | Drafts |
| `add-to-list` | Adds a page to an entity list, top or bottom, and checks no entry was lost | The list |
| `request-approval` | Creates a review task for a publisher, linked to the page, summarising what's waiting | One task |
| `add-item` | Adds one item to an existing page | New item (**live at once** on a published page) |
| `restore-version` | Saves an earlier version of an item as a new draft | Draft |
| `create-translation` | Creates an unpublished page in another language, with the source's item names and kinds | New unpublished page |
| `upload-image` | Resizes a local image to three WebP widths and saves it on an image item as a new draft version | Image draft (new image item: **live at once** on a published page) |
| `replace-in-content` | Changes one fact (a phrase, an address) across pages, as drafts | Drafts |
| `set-published-date` | Gives a page a `published` date-time item, so a publish doesn't move the date it shows | New item |
| `rename-page` | Moves an **unpublished** page to another path, keeping its URN, items, history and list places | The page's name |
| `compare-environments`, `sync-environments` | Between two environments (`tools.md`, "Environment tools") | In the target only |

## Choosing a page

The tools that work on one page take it in one of these ways:

- `--path <path> --language <code> [--variant <variant>]`: the exact page at
  that path, in that language and variant (none by default).
- `--page <path or URN>`: a path (with `--language`) or a URN.
- `--urn <urn>`: the page's URN.

Paths are as the site shows them: `/sectors/vets`, never with the company's
prefix. An item is `name` or `name:sortOrder` (sort order 0 by default), with
`--kind` when two kinds share a name.

## Reads

### `list-pages`

| Option | Value |
| --- | --- |
| `--path <prefix>` | Pages at or under this path (`/sectors` matches `/sectors` and `/sectors/vets`, not `/sectors-old`) |
| `--language <code>` | Only this language |
| `--variant <variant>` | Only this variant |
| `--status published\|unpublished` | `published` includes pages with drafts waiting |
| `--limit <n>` | At most this many (default 200) |

Answers `count`, `truncated` and `pages`: each page's `urn`, `path`,
`language`, `variant`, `status` (`PUBLISHED`, `PUBLISHED_WITH_DRAFTS`,
`DRAFT_UNPUBLISHED`) and `publishTimestamp`.

### `get-page`

Page options, and `--latest` for the newest version of each item (drafts
included) instead of the live one. Answers `found`; then the page (`urn`,
`path`, `language`, `variant`, `status`, `publishTimestamp`, other languages)
and `items`: each item's `kind`, `name`, `sortOrder`, value fields, and
`draftWaiting` (a newer version than the live one is waiting). With
`--latest`, `live` holds the live value of an item whose draft is shown. A
miss answers `found: false` and says whether the site would have shown
another language instead.

Value fields by kind: `value` (text, markdown, template, boolean, double,
long, dateTime, json); `href`, `text`, `rel`, `target`, `lang` (link);
`currencyCode`, `unitValue` in the smallest unit (money); `latitude`,
`longitude` (latLong); `entityReference` (reference); `src`, `mediumSrc`,
`largeSrc`, `altText` (image).

### `get-list`

`--urn <urn>` or `--name <name>`. Answers the list's `urn`, `name` and
`entries` in order: `sortOrder`, the page's `urn`, `path`, `language`,
`variant`, `status`.

### `list-lists`

No options. Answers each list's `urn`, `name` and `entries` (a count).

### `get-history`

Page options, `--item <name[:sortOrder]>` (repeatable; every item when left
out), `--kind <kind>`. Answers per item: `key` (`kind name:sortOrder`),
`waitingDrafts` (how many), and `versions`, newest first: `urn`,
`savedAt`, `savedBy` (`null` when the API doesn't say), `live`
(the version the page shows), `waiting` (newer than the live one: a publish
takes it live), and the value.

### `list-drafts`

`--path <prefix>`, `--language`, `--variant`, `--limit <n>` (pages with
drafts, default 200). One search finds every page, and its status is read once; only pages marked
`PUBLISHED_WITH_DRAFTS` have their items' histories read, so it's quick on a
large site. Answers `pagesFound`, `pagesWithDrafts` and
`pages`, oldest draft first: `path`, `language`, `variant`, `status`,
`oldestDraft`, `ageDays`, `savedBy` (everyone who saved a waiting draft, when
the API says), and `items`: `key`, `savedAt`, `ageDays`, `savedBy`. A page
with no `items` and a `problem` is marked as having drafts that couldn't be
found: say so, and ask a person to look at it in Baack.
`unpublished` lists the unpublished pages (the whole page waits for a
publish), `unknown` the items whose history couldn't be read.

### `check-links`

| Option | Value |
| --- | --- |
| `--path <prefix>` | The pages to check (default: every page) |
| `--language`, `--variant` | Only these pages |
| `--site <url>` | The site's address, such as `https://www.example.com`, to check relative links (`/pricing`) against. Without it they're reported as not checked, with whether Baack has a page at that path |
| `--limit <n>` | At most this many distinct addresses (default 500) |

Reads each page's live content: link items' `href`, and links in markdown
(`[text](url)`, `<url>`, `href="url"`). Checks each distinct address once,
one at a time with a pause between, with a `HEAD` (a `GET` when the server
refuses `HEAD`), a 10 second timeout and a plain user agent. `mailto:`,
`tel:` and `#anchor` links aren't checked. Answers `checked`, `ok`, and lists
of addresses, each with `where` (page, language, item):

- `broken`: 4xx or 5xx, or unreachable (`error`).
- `redirected`: with `finalUrl`, and `status` of the final address.
- `insecure`: `http:` addresses.
- `notChecked`: relative links without `--site`, and why.

### `page-weight`

`--path <prefix>`, `--language`, `--variant`, `--limit <n>` (how many of the
heaviest to list, default 20). For every image item on the pages' live
content, asks each file (`src`, `mediumSrc`, `largeSrc`) for its size with a
`HEAD`. Answers `images` (count), `totalBytes`, and `heaviest`: page, `key`,
`altText`, each file's `bytes` and type, `largestBytes`, `webp` (every file is
WebP), and `missing` (sizes with no file). `notWebp` lists the images with a
file that isn't WebP, `noFiles` the image items with no file at all, and
`unknownSize` the files that gave no size.

## Writes

### `create-page`

`--input <file>`: `{ "path": "/sectors/vets", "language": "en-GB",
"variant": "", "items": [ { "kind": "text", "name": "hero_title",
"sortOrder": 0, "value": "..." }, ... ] }`. `--path`, `--language` and
`--variant` on the command line win. Each item takes its kind's value fields
(above); a reference takes `entityPath` (in the same language and variant)
or `entityUrn`. Images aren't created here: `upload-image`, after.

Refused when a page is at that path in that language and variant already,
unless it's an unpublished page this tool started that holds nothing
different (then the apply finishes it: an apply that stopped part way is
planned and applied again, and creates only what's missing). The page is
`DRAFT_UNPUBLISHED`. Answers the page and the items created.

### `save-drafts`

One change: page options, `--item <name[:sortOrder]>`, `--value <value>`,
`--kind` when needed. Several: `--input <file>` with
`{ "changes": [ { "page": "/sectors/vets", "language": "en-GB",
"item": "hero_title", "sortOrder": 0, "value": "..." } ] }` (`language`
and `variant` default to the options'). A `value` is the item's value, or an
object of its value fields (`{ "href": "...", "text": "..." }` for a link):
fields not given keep their current value.

Only existing items (a missing one is refused: `add-item`). An item with
a draft already waiting gets the new version on top of that draft (fields not
given keep the draft's values), with a warning, and is listed in `overDrafts`
with that `draft` and the `live` value. Publishing takes the newest version
and skips the earlier draft, which stays in the history. Answers per item `before` (`live` and `latest`) and
`after`; items already as asked are `unchanged`.

### `add-to-list`

`--list <name or URN>`, page options, `--position top|bottom` (default
top). Refuses nothing in the list: a page there already is reported. Warns
when the page is unpublished (the list names it before it's live) and that
the list is shared. Checks after that every earlier entry is still there.

### `request-approval`

| Option | Value |
| --- | --- |
| Page options | The page to review |
| `--assignee <identity URN>` | The publisher the person named (required) |
| `--due <date>` | When by, `2026-12-31` or a date and time (required: the API needs one) |
| `--title <text>` | Default `Review and publish: <path> (<language>)` |
| `--description <text>` | The handover: what it's for, sources, open questions |
| `--priority NONE\|LOW\|MEDIUM\|HIGH\|CRITICAL` | Optional |

The task's description is the given text, then what's waiting on the page
(unpublished, or the items with drafts and when each was saved). Links the
task to the page. If an open task with the same title is already linked to
the page, nothing is created and the plan says which task it is.

### `add-item`

Page options, `--kind <kind>`, `--name <name>`, `--sort-order <n>`
(default 0), `--value <value>`; for kinds with several fields, `--input`
with `{ "item": { "kind": "link", "name": "cta", "href": "...",
"text": "..." } }`. `--value` is read by kind: `true`/`false`, a whole
number, a number, JSON. Refused when the item exists (`save-drafts`).

On a **published** page, refused without `--allow-live`: the plan says in
capitals that the item goes live at once. On an unpublished page it stays
unpublished with the page.

### `restore-version`

Page options, `--item <name[:sortOrder]>`, `--kind`, `--version-urn <urn>`
(from `get-history`; default the version before the newest). Saves the old
value as a new version (a draft on a published page), on top of a waiting
draft if there is one, with a warning; the version it replaces stays in
history.

### `create-translation`

Page options for the source page, `--target-language <code>`; the new page
has the same path and variant. `--input` with `{ "items": [ ... ] }` gives
translated values, as for `create-page`; every other text, markdown, template
and link item is copied from the source's live value and listed in
`untranslated`. Other kinds (numbers, dates, money, JSON) are copied as they
are; a reference points at the target language's page at the same path, or
is left out when there's none; images are left out (`upload-image`). Refused
when the target language has that page already (`save-drafts` to change it).

### `upload-image`

Page options, `--name <image item name>`, `--sort-order <n>`,
`--file <local image>`, `--alt-text <text>` (required), `--allow-live`.
Needs `sharp`. Resizes to 960, 1,600 and
2,880 wide (never enlarged), WebP at quality 82, at new addresses.

- An existing image item gets a new version with the new files: a **draft**
  on a published page. Its alt text is the one given. Where a draft is already
  waiting, the new one goes on top of it, with a warning.
- No image item by that name: one is created, which is **live at once** on a
  published page, so refused there without `--allow-live`.

### `replace-in-content`

One fact across pages:

| Option | Value |
| --- | --- |
| `--find <text>` | The exact phrase or address to replace |
| `--replace-with <text>` | What replaces it |
| `--path <prefix>`, `--language`, `--variant` | The pages to look in (default every page) |
| `--item <name>` (repeatable) | Only items with these names |
| `--kind text\|markdown\|template\|link` | Only items of this kind |
| `--allow-live` | With `--input` `set`s that create items on published pages |

Looks in each item's newest version: text, markdown and template values,
link texts, and link addresses (an address matches whole, or followed by
`#` or `?`, so `/pricing` never matches inside `/en-GB/pricing`). An item
where the phrase is there more than once is listed in `skipped`, to change
by hand with `save-drafts`. An item with a draft already waiting gets the
change on top of that draft, with a warning. Where the phrase is live but the
waiting draft has taken it out, the item is in `skipped` too, with the reason.

Or exact changes with `--input`: `{ "pages": [ { "page": "/pricing",
"language": "en-GB", "changes": [ { "kind": "text", "name": "price",
"field": "value", "from": "£40", "to": "£45" } ] } ] }` (`field` is
`value`, or `text` or `href` for a link; `set` gives an exact value instead
of `from` and `to`). Answers per page the changes, `from` and `to`, and items
already done. A change with `"overDraft": false` leaves an item whose draft is
waiting, and lists it in `left`. Saves drafts; an
item already replaced is done, so a stopped apply can be run again.

### `set-published-date`

Page options, `--date <UTC date-time>` (such as `2026-11-26T09:00:00`), or
`--source publish-time|first-item-created` (default `publish-time`). Creates
a `dateTime` item named `published`; a page that has one keeps it. On a
published page the new item is live at once (the plan warns): it holds the
date the page already shows.

### `rename-page`

Page options, `--to-path <path>`. Unpublished pages only: a published page
is refused (renaming it would take it offline and publish it again; a
person does that in Baack). Refused when the new path has a page in that
language already. The plan reminds you that links to the old path need
changing (`replace-in-content`) and the site may need a redirect.
