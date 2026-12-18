---
name: content-drafts-waiting
description: "Find drafts waiting to be published in Baack: which pages have them, how old they are, who saved them, and whether anyone has been asked to review them. Reminds publishers by creating or commenting on a review task. Use when someone asks what's waiting to be published, what's stuck in draft, what changed but isn't live, or to chase approvals. Read only unless asked to remind; never publishes."
---

# Drafts waiting

Read the `baack` skill first. Drafts go live only when a publisher publishes
the page. This skill finds the ones waiting and reminds people.

## Contract

- **Reads:** pages and their statuses, item histories of the pages with
  drafts, open tasks linked to them.
- **Writes:** only when asked: a review task, a comment on an open one, or
  an inbox message to a publisher.
- **Never:** publishes; changes or discards a draft.

## Steps

1. **Scope:** all pages, a path prefix, or one person's drafts.
2. **Find:** `baack content list-drafts [--path <prefix>] [--language <code>] <environment>`.
   It searches all pages once and uses each page's status to find the ones
   with drafts; don't read every page's item histories to look for them.
   It answers each page with drafts waiting (oldest first), each item's
   draft age and who saved it (when the API says; otherwise say it's not
   known), the unpublished pages (each a whole page waiting), and items whose
   history couldn't be read.
3. **Review tasks:** for each page, an open task linked to it
   (`baack work list-tasks`).
4. **Report**, oldest first:

   | Page | Items waiting | Oldest | Saved by | Review task |
   | --- | --- | --- | --- | --- |

   Flag pages waiting more than two weeks with no task, and drafts on the same
   page by different people (publishing takes them all live together).
5. **Remind**, if asked: comment on the open task
   (`baack work comment-on-task`), or create one with `content-approval`
   (`baack content request-approval`) for a page with none, and leave the
   publisher one inbox message (`baack work notify`) listing their pages,
   rather than one per page. Plan, show, apply.

A publisher reading the report should see what each draft changes: offer the
live and draft values side by side for any page
(`baack content get-page --path <path> --language <code> --latest <environment>`
shows each draft with its `live` value).
