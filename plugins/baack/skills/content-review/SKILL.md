---
name: content-review
description: Review a Baack page's copy as its reader would, before a publisher sees it. Rereads the page as the persona ("why wouldn't I get in touch?"), checks every claim traces to a source, and checks terms, gaps, alt text, links and metadata. Fixes what copy can fix on unpublished drafts when asked, and lists the rest. Use when someone asks to review, proofread, check or critique a draft page in Baack, or as step 6 of campaign-sector-page. Not for changing a published page's copy (content-edit), nor for reviewing many pages and sending findings to their owners (content-owner-review), and never publishes.
---

# Review a page

Read the `baack` skill first. By default you change nothing: you report.

## Contract

- **Reads:** the page (latest drafts), its persona if there is one, the
  pages its claims cite.
- **Writes:** only when asked, and only drafts of items on an **unpublished**
  page (`save-drafts`), each shown before and after.
- **Never:** changes a published page; adds items; publishes; fixes a gap by
  inventing a fact.

## Steps

1. **Read** the page
   (`baack content get-page --path <path> --language <code> --latest <environment>`)
   and its persona (`/personas/...`, from the brief or the handover). If there
   is no persona, ask who the reader is.
2. **As the reader.** Read the page top to bottom as the persona. For each
   section, ask: do I recognise my problem, in my words? Do I believe it?
   What would stop me getting in touch? Note each answer.
3. **Checks** (`references/checklist.md`): claims and their sources, terms,
   gaps, links, images, metadata, language. For links,
   `baack content check-links --path <path> --language <code> <environment>`
   (add `--site <address>` to check relative links).
4. **Report**, as a table: item, finding, suggested change, and whether copy
   can fix it or it needs a fact or a decision from the company.
5. **Fix**, if the person asks and the page is unpublished:
   `baack content save-drafts --input changes.json <environment>` for the
   items copy can fix (`changes`: `page`, `language`, `item`, `sortOrder`,
   `value`); plan, show before and after, apply with `--apply <planId>`.
   Then reread once more as the reader.

## Stop when

Only missing facts or strategy remain: a customer quote, a price, whether to
offer something. Those go to the publisher as open questions, through
`content-approval`. Don't keep rewriting to work round them.
