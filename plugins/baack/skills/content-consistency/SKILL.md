---
name: content-consistency
description: Find one fact stated differently on different Baack pages, such as two prices for one plan, two phone numbers, an old and a new product name, or different opening hours, and ask the content owner which is right. Use when someone asks whether the site contradicts itself, for inconsistencies, or to check a fact is the same everywhere. Not for checking a fact against outside sources (content-fact-check), nor for changing a fact the person knows has changed (ops-fact-change). Creates tasks; never changes or publishes content.
---

# Consistency

Read the `baack` skill first. You find contradictions; a person decides
which version is right.

## Contract

- **Reads:** the pages in scope, live, in each language.
- **Writes:** tasks for the content owner (`baack work save-task`), once
  agreed.
- **Never:** picks the right value itself; changes copy; publishes.

## Steps

1. **Scope:** a path prefix or the whole site, and the facts to compare
   (prices, contact details, product names, figures, dates), or all of them.
2. **Read** the pages:
   `baack content list-pages --path <prefix> --status published <environment>`,
   then `baack content get-page --path <path> --language <code> <environment>`
   for each.
3. **Collect** each fact with where it appears (page, item, wording).
   Compare like with like: a plan's price with the same plan's price, in the
   same currency. Language versions should agree on figures and contact
   details unless the market differs: ask.
4. **Report** each contradiction: the fact, each version, and where each
   appears. Say which version is most common or most recent (from
   `baack content get-history`), but not which is right.
5. **Task:** one task per contradiction, or one per owner listing several
   (`baack work save-task`: title `Inconsistent: <fact>`, every page
   involved linked, each version and where it is). Check
   `baack work list-tasks` for an open one first. Plan, show, apply once
   agreed.
6. **Report:** facts compared, contradictions found, tasks created. Once the
   owner decides, `ops-fact-change` changes it everywhere as drafts.
