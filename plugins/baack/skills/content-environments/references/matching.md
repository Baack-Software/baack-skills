# Matching content between environments

Two environments are two Baack companies, so nothing shares a URN. Content is
matched by what it's called, not by its URN.

## Keys

- **A page:** its short path, language and variant: `/sectors/veterinary`,
  `en-GB`, `default`. Baack stores names under each company
  (`/<company urn>/content/sectors/veterinary`); the tools compare the short
  form.
- **An item:** its page's key, then its type, name and sort order:
  `text hero_title:0`. Type is part of the key: a text and a markdown item
  both named `intro:0` are different items, and a type change is reported,
  not copied.
- **A list:** its short name (`/<company>/entitylist/sectors/` is
  `sectors`), with entries matched by their pages' keys.

## Which value is copied

- **From the source:** the live (published) value by default, so only what
  someone approved there moves on. With the person's say-so, the latest
  version, drafts included; the report then says which items carry drafts.
- **In the target:** compared with both the live and the latest value, so a
  waiting draft in the target is seen.

Values are read from item histories, which hold markdown source; the entity
view renders markdown to HTML and must not be compared or copied.

## The report

Per page, then per item:

| State | Meaning | What sync can do |
| --- | --- | --- |
| New page | Only in the source | Create it in the target, unpublished, with its items |
| New item | Page in both, item only in the source | Add it. Live at once if the target page is published |
| Changed | Both, values differ | Save the source value as a draft in the target |
| Changed, draft waiting | Both differ, and the target has a draft waiting | Save the source value as a new draft on top of it, with a warning; the earlier draft stays in the history |
| Same | Both, values equal | Nothing |
| Only in the target | Not in the source | Nothing: reported, never deleted |
| Can't copy as is | See below | Listed with what a person needs to do |

Equal means equal after the API's normal forms: blanks equal to missing,
date-times as instants in UTC, trailing whitespace ignored in markdown, and
references equal when they point at the same page key. Images compare by
alt text only: their files live in each company's own storage.

Unchanged items are left out of the report unless `--include-same` is given;
the summary still counts them.

## What can't be copied as it is

- **References** point at a URN in the source company. Map each to the page
  with the same key in the target; if there isn't one, the item is blocked
  until that page is copied first (copy referenced pages first).
- **Images** aren't copied: their files live in each company's own storage.
  Sync lists each one to upload in the target (`upload-image`, as a draft).
- **JSON, link and template items** may hold URNs or addresses of the source
  environment. A value naming the source's company URN or API is flagged and
  copied only with `--confirm '<path>#<item>'`, once the person has checked
  it.
- **Links** to the source environment's own site (a staging domain) are
  flagged; ask whether to rewrite them to the target's.
- **`published` dates** are copied only when asked (`--published-dates`): a date in staging is
  rarely the date a page goes live in production.
- **List membership:** adding a page to a target list is a separate choice,
  and the list is shared, so ask (as `content-create` does). Sync's plan
  shows, for each whole page picked, the source lists it's in and, for each,
  `add`, `already there`, `not asked` or `no such list in target`. With
  `--add-to-lists` (or `--list <name>` for some), the page joins the target
  list of the same name, at the top unless `--list-position bottom`. Nothing
  is removed from a list, and no list is created. An unpublished page in a
  list is named there before it's live: say so.

## Safety

- Same company in both environments: stop.
- The target is production: ask again before applying, naming the company.
- The plan is tied to what both environments held when it was made; if
  either changed, apply is refused: compare again.
