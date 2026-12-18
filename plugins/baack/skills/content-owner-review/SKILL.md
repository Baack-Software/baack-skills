---
name: content-owner-review
description: Review a site's existing content in Baack and turn what's found into tasks for each page's content owner, rather than changing the copy. Checks claims, stale facts, terms, gaps, links, alt text and metadata across many pages, groups findings per page, and creates one task per page without duplicating open tasks on a rerun. Use when someone asks for a content audit, a review of the whole site or a section, or to send content issues to the people who own the pages. Not for reviewing one new draft before approval (content-review), and never changes or publishes content.
---

# Content owner review

Read the `baack` skill first. You find problems and give them to the people
who own the pages. You don't fix them.

## Contract

- **Reads:** the pages in scope (live), their histories, open tasks linked to
  them.
- **Writes:** tasks, one per page with findings, assigned to its owner;
  comments on open review tasks it made before; one inbox message per owner,
  when agreed.
- **Never:** changes copy; publishes; assigns to someone not agreed as an
  owner; creates a second open task for the same page.

## Steps

1. **Scope.** Agree which pages (a path prefix, a list, the whole site) and
   which checks (the `content-review` checklist, or a subset such as stale
   facts only). List them:
   `baack content list-pages --path <prefix> --status published <environment>`,
   or `baack content get-list --name <list> <environment>`.
2. **Owners.** Agree who owns which pages: one person for all, one per path
   prefix, or the last person to save each page (`baack content get-history`,
   when it says who saved each version; often it doesn't). Record it
   as a table and show it. Don't guess an owner.
3. **Review** each page against the checks
   (`baack content get-page --path <path> --language <code> <environment>`;
   links with `baack content check-links --path <prefix> <environment>`). Keep each finding to the item,
   what's wrong, why it matters, and a suggested change.
4. **Rank.** Per page, high first: wrong or unsupported claims, broken links,
   missing metadata, then wording.
5. **Existing tasks.** `baack work list-tasks`, linked to each page, with the
   review title. If one is open, add new findings as a comment
   (`baack work comment-on-task`) instead of a new task; skip findings it
   already lists.
6. **Plan** the tasks (`baack work save-task`, all in one plan): title
   `Content review: <path>`, linked to the page, assigned to its owner, with
   the findings as a table. Show the plan: how many tasks, to whom, and a
   sample. Apply once agreed.
7. **Tell the owners,** if the person agrees: one inbox message per owner
   (`baack work notify`), saying how many pages and findings, linking their tasks.
   Assigning alone tells no one.
8. **Report:** pages reviewed, pages with findings, tasks created and updated,
   per owner.

## Unattended

May run on a schedule only with the scope and owners already agreed and
recorded, creating and commenting on tasks, and messaging only the owners
its settings name. It never changes copy, and it
reports what it did.
