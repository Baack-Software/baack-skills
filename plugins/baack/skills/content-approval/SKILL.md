---
name: content-approval
description: "Hand a drafted Baack page to a publisher for approval. Summarises what is new or changed, with the preview link, the persona and message it was written to, the source of every claim and the open questions, and creates a review task assigned to a publisher and linked to the page. Use when a draft is ready for review, when someone asks to send a page for approval or sign-off, or as the last step of campaign-sector-page. Also use when someone asks Claude to publish: Claude doesn't publish, and offers this instead. Never publishes."
---

# Hand a page to a publisher

Read the `baack` skill first. You create one task. A publisher decides and
publishes in Baack; you never do.

## Contract

- **Reads:** the page (latest drafts), its persona, the review's findings.
- **Writes:** one task, linked to the page, assigned to the publisher the
  person names; an inbox message to them, when agreed.
- **Never:** publishes; changes the page; assigns the task to someone the
  person didn't name.

## Steps

1. **Read** the page
   (`baack content get-page --path <path> --language <code> --latest <environment>`)
   and check its status. A new page is `DRAFT_UNPUBLISHED`; changes to a
   published page show as items with `draftWaiting`. If it's published with
   nothing waiting, there's nothing to review: stop.
2. **Summarise** (`references/handover.md`): what the page is, what's on it,
   where each claim comes from, the open questions, and what the publisher
   needs to check.
3. **Preview.** Include the preview URL if the site has a preview. If not, say
   how to see the draft in Baack.
4. **Publisher.** Ask who should review it, and when by. Don't guess. The
   task needs their Baack identity URN: find it with the person (for
   example `baack crm find-contacts`), and confirm the name it belongs to.
5. **Create** the task: plan
   `baack content request-approval --path <path> --language <code> --assignee <identity URN> --due <date> --title "Review new page: <path>" --description "<handover>" <environment>`,
   show the task as the publisher will see it (the tool adds what's waiting
   on the page to the description), and apply with `--apply <planId>` once
   agreed. If an open task with that title is already linked to the page,
   the plan says so and creates nothing: offer a comment on it instead
   (`baack work comment-on-task`).
6. **Tell the publisher,** if the person agrees: assigning the task doesn't
   notify them, so offer an inbox message (`baack work notify`) linking the
   task, showing the exact text first.
7. **Tell the person** the task was created, who it's assigned to, and that
   the page stays unpublished until the publisher publishes it.

## If someone asks you to publish

Say that publishing is done by a publisher in Baack, so a person checks what
goes live, and offer to create this review task. Don't look for another way.
