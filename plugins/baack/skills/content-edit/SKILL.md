---
name: content-edit
description: "Change the copy on an existing Baack page: rewrite a section, correct a fact, update a heading, a link, a price the person gives, or an image. Saves each change as a draft, so the live page is untouched until a publisher publishes. Use when someone asks to edit, update, fix, change or rewrite copy on a page that already exists in Baack. Not for a new page (content-create), not for one fact changed across many pages (ops-fact-change), and never publishes."
---

# Edit a page

Read the `baack` skill first. You change existing items as drafts. The live
page doesn't change until a publisher publishes.

## Contract

- **Reads:** the page (live and latest), each item's history, the company's
  other pages for facts and voice.
- **Writes:** new versions of existing items (`save-drafts`); new items only
  as below.
- **Never:** publishes; saves on top of a waiting draft without showing that
  draft first; adds an item to a published page without a publisher's
  yes; deletes.

## Steps

1. **Find** the page
   (`baack content get-page --path <path> --language <code> --latest <environment>`)
   and the items the change touches, by name
   and sort order. If the request is vague ("the pricing bit"), show the
   candidates and ask.
2. **Drafts waiting.** Items marked `draftWaiting` have a draft
   waiting already; read it with
   `baack content get-history --path <path> --language <code> --item <name:sortOrder> <environment>`.
   Show it, and who saved it when the API says. You can save a new draft on
   top: publishing takes the newest and skips the earlier one, which stays in
   the history. So build on its wording unless the person wants it replaced,
   and offer to tell whoever saved it.
3. **Write** the change with the `content-writing` skill. Keep names and sort
   orders; change values only.
4. **Plan** the drafts: one item with
   `baack content save-drafts --path <path> --language <code> --item <name:sortOrder> --value "<text>" <environment>`,
   several with `--input changes.json` (`changes`: `page`, `language`,
   `item`, `sortOrder`, `value`; a link's `value` is `{ "href", "text" }`).
   Show each item before (live and latest) and after, and the
   drafts already waiting (`overDrafts`). Apply with `--apply <planId>` once agreed.
5. **Say** what's waiting: the page now has drafts that a publisher needs to
   publish. Offer `content-approval` for the review task.

## Adding items

A change that needs a new item (a new FAQ entry, a fourth card):

- On an **unpublished** page,
  `baack content add-item --path <path> --language <code> --kind text --name <name> --sort-order <n> --value "<text>" <environment>`
  adds it (a link or money item through `--input`); it stays unpublished
  with the page.
- On a **published** page, a new item is **live at once**, and `add-item`
  refuses without `--allow-live`. Add that only when the person is allowed
  to publish and says yes, after you've said it goes live straight away. Otherwise create a task for a
  publisher with the proposed item (`content-approval`).

## Images

A new picture: `baack content upload-image --path <path> --language <code> --name <image item> --file <file> --alt-text "<text>" <environment>`
saves it as a new draft version of the image item, with that alt text. Alt
text alone, without a new file, can't be changed with these tools: put it in
a task for a publisher (`content-approval`).

## Undo

To put back an earlier value,
`baack content restore-version --path <path> --language <code> --item <name:sortOrder> [--version-urn <urn>] <environment>`
saves it as a new draft (the version before the newest, unless
`--version-urn` names one from `get-history`); the version it replaces stays
in history.
