---
name: content-lists
description: "Check Baack entity lists, the lists a site reads to show sectors, posts, products or team members: entries that are unpublished, missing pages that should be there, entries out of order, and pages in the wrong language. Adds missing pages when asked; reordering and removing go to a person as a task. Use when someone asks to tidy, check or audit a list, why a page isn't showing in a list, or what order a list is in. Not for adding one new page to a list as part of creating it (content-create), and never publishes."
---

# Lists

Read the `baack` skill first. A list is shared: every page the site builds
from it changes when it does.

## Contract

- **Reads:** the company's lists, their entries, and the pages they name.
- **Writes:** only when agreed: a page added to a list (`add-to-list`);
  tasks for reordering or removing entries.
- **Never:** removes or reorders entries (no tool does: a person does it in
  Baack); creates a list; publishes.

## Steps

1. **Which list.** `baack content list-lists <environment>`, and agree which
   to check.
2. **Read** it: `baack content get-list --name <list> <environment>`. Each
   entry has its sort order, path, language, variant and status.
3. **Compare** with the pages that could belong:
   `baack content list-pages --path <prefix> <environment>` (such as
   `/sectors` for the `sectors` list).
4. **Find:**
   - entries that are unpublished (production may skip them; ask how the
     site treats them);
   - published pages under the prefix that aren't in the list;
   - entries in another language or variant than the rest;
   - the order: say how it's sorted now and ask whether it's what the person
     wants.
5. **Report** as a table: entry or page, finding, suggested action.
6. **Add** missing pages the person picks:
   `baack content add-to-list --list <list> --path <path> --language <code> --position top|bottom <environment>`.
   Plan, show (the list is shared, and an unpublished page is named before
   it's live), apply with `--apply <planId>` once agreed. It checks no entry
   was lost.
7. **Reorder or remove:** a task for a person who edits lists in Baack
   (`baack work save-task`: title `Tidy list: <list>`, the pages linked, the
   order wanted or the entries to remove, and why). Plan, show, apply.
8. **Report:** what was added, and the task for the rest.
