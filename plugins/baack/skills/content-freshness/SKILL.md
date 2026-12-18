---
name: content-freshness
description: "Find Baack pages that may be out of date: not changed for a long time, mentioning past years or old dates, old prices, or products and offers that are retired. Sends what it finds to each page's owner as tasks. Use when someone asks for stale, old or outdated content, pages not touched in a year, or \"what needs a refresh\". Not for checking facts against sources (content-fact-check), and never changes or publishes content."
---

# Freshness

Read the `baack` skill first. You find pages that look stale and give them to
their owners. You don't rewrite them.

## Contract

- **Reads:** the pages in scope (live) and their items' histories.
- **Writes:** tasks for each page's owner (`baack work save-task`), once
  agreed.
- **Never:** changes copy; publishes; calls a page stale on age alone
  without saying so.

## Steps

1. **Scope and thresholds.** Agree the pages (a path prefix, or the whole
   site), how old is old (default: not changed for 12 months), and what's
   retired: product names, offers or prices the person lists.
2. **Read** the pages:
   `baack content list-pages --path <prefix> --status published <environment>`,
   and each one's items with
   `baack content get-page --path <path> --language <code> <environment>`.
3. **When last changed.** For pages that may be old,
   `baack content get-history --path <path> --language <code> <environment>`:
   the newest version's save date across its items. A page's publish time
   alone isn't a change to its copy.
4. **Look for:** past years and dates ("in 2024", "this autumn", "new for
   2025"); prices and figures the person says have changed; retired products
   and offers; events that have happened; "coming soon".
5. **Report** per page: last changed, each finding with the item and
   wording, and why it looks stale. Oldest and most visible first.
6. **Tasks:** one per page with findings, for its owner
   (`baack work save-task`: title `Refresh: <path>`, the page linked, the
   findings). Check `baack work list-tasks` for an open one and comment on it
   instead (`baack work comment-on-task`). Plan, show, apply once agreed.
7. **Report:** pages checked, pages with findings, tasks per owner. A known
   change to one fact across pages is `ops-fact-change`.
