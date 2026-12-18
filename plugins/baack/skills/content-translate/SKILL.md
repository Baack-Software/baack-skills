---
name: content-translate
description: Create or update a language version of a Baack page, and find language versions that are missing or out of date. Translates item by item into the company's voice in that language, with the same item names, and saves as unpublished drafts. Use when someone asks to translate a page, add a language, localise content, or check which pages are missing or behind in a language. Not for a different wording in the same language (that is a variant, not a translation), and never publishes.
---

# Translate

Read the `baack` skill first. A language version is its own entity: same
path and variant, another language, same item names.

## Contract

- **Reads:** the source page (live), the target language's version if it
  exists, item histories (to see what changed since), other pages in the
  target language for voice and terms.
- **Writes:** a new unpublished entity (`create-translation`), or drafts of
  its items (`save-drafts`).
- **Never:** publishes; translates names, URLs or product names the company
  keeps in one language; machine-translates without reading the result as a
  native reader would.

## Find what's missing or stale

1. List pages in the source language and in the target:
   `baack content list-pages --language <source> [--path <prefix>] <environment>`,
   then the same with `--language <target>`.
2. **Missing:** a source page with no target version.
3. **Stale:** for each pair, compare item histories
   (`baack content get-history --path <path> --language <code> <environment>`,
   for each language): a source item saved after its target item, or a
   source item with no target item.
4. Report as a table: page, missing or stale items, last source change.

## Translate

1. **Glossary.** Read the target language's existing pages for the company's
   terms there. Agree a short glossary with the person for terms that matter
   (product names, the offer). Keep it in the handover.
2. **Write** each item with the `content-writing` skill, in the target
   language and its conventions (spelling, formality, dates, currency
   formats). Keep markdown structure, item names and sort orders.
3. **Facts that differ by market** (prices, phone numbers, legal text,
   addresses): don't translate them; ask, or list as gaps.
4. **Save.** A new language version:
   `baack content create-translation --path <path> --language <source> --target-language <target> --input translation.json <environment>`,
   with the translated items in `items` (same `kind`, `name`, `sortOrder`).
   Any text, markdown, template or link item you don't give is copied from
   the source and listed in `untranslated`: translate it, or say so. Prices
   (money items) you don't give are copied in the source's currency and
   listed in `pricesCopied`, with a warning: ask the person for the target
   market's prices, or have them confirm the copied ones. Images
   are left out (`upload-image` after); references point at the target
   language's page at the same path, or are left out. Changes to an existing
   version: `baack content save-drafts --input changes.json <environment>`,
   with `language` the target. Plan, show source and translation side by
   side, apply with `--apply <planId>` once agreed.
5. Offer `content-approval`, naming a reviewer who reads the language.
