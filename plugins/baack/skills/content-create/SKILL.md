---
name: content-create
description: Create a new page in Baack from an existing page's structure, such as a new sector, product or location page modelled on one that exists. Writes the copy in the company's voice from a brief or persona, and saves it as an unpublished entity with the same item names, ready for review. Use when someone asks for a new page, a page like an existing one, or a landing page draft in Baack. Not for changing copy on a page that exists (content-edit), not for moving a site's hard-coded copy into Baack (a developer's job, in the site's code), and never publishes.
---

# Create a page

Read the `baack` skill first. You create a new, unpublished entity. You never
change an existing one.

## Contract

- **Reads:** the model page, the company's other pages (voice, facts), the
  persona and approved message when there is one.
- **Writes:** one new unpublished entity with all its items; its place in a
  list when the person agrees.
- **Never:** changes an existing page; publishes; invents proof; copies the
  model page's specific claims (customers, figures) into the new page.

## Steps

1. **Model.** Agree the page to model on, and read it
   (`baack content get-page --path <model path> --language <code> <environment>`;
   `baack content list-pages --path /sectors <environment>` to find one). Its item
   names and sort orders are the new page's structure: same names, new
   values. List them for yourself, including `meta_title`,
   `meta_description`, links and images.
2. **Path.** Agree the new page's path, language and variant. Check it doesn't
   exist (`get-page` answers `found: false`). Only an unpublished page can be
   renamed (`rename-page`), so settle it now.
3. **Write.** Fill every item, following the `content-writing` skill. Keep the model's
   number of entries unless the content needs more or fewer: an entry is the
   fields sharing a sort order. Note, for each claim, where it comes from (a
   page and item, or the person).
4. **Images.** Reuse images the company already has, by their item values, or
   leave the model's image items with a note for the publisher. Ask before
   anything else.
5. **Links.** Only to pages that exist or to the call to action agreed. Check
   each internal path exists (`get-page`).
6. **Show it.** As a table: item, value, source. Mark gaps (`[needs: a
   customer quote]`) rather than filling them; ask the person to supply or
   drop each one.
7. **Create.** Write the page as JSON (`path`, `language`, `variant`,
   `items`: each `kind`, `name`, `sortOrder` and value fields,
   `references/tools-content.md` in the `baack` skill) and plan:
   `baack content create-page --input page.json <environment>`. Show the
   plan, then apply once agreed, with the same arguments and
   `--apply <planId>`. The page stays `DRAFT_UNPUBLISHED`. If the apply
   stops part way, plan and apply again: it creates only what's missing.
   Images come after, with `baack content upload-image` (`--name`,
   `--file`, `--alt-text`): on an unpublished page they stay unpublished.
8. **List.** If the site finds pages through a list (such as `sectors`), ask
   before `baack content add-to-list --list sectors --path <path> --language <code>
   --position top|bottom <environment>` (plan, then apply). Say production skips unpublished entries, if the
   site was set up that way, and that the list is shared.

Then hand over to `content-review`, or say what's left.

## Placeholders for gaps

A gap stays out of the page's copy. Put it in the handover, not in an item a
visitor could see if the page went live by mistake. If an item can't be
written without it, leave the item out and say so.
