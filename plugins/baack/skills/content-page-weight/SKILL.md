---
name: content-page-weight
description: Find the images that make a site's Baack pages heavy, and replace them with scaled WebP versions saved as drafts, so a publisher reviews the change before pages get lighter. Reports each image's file sizes and format, the heaviest first, and each page's weight before and after. Use when someone asks why pages are slow or heavy, to compress, shrink or convert images, or to move images to WebP. Not for alt text (content-accessibility), not for storage or CDN usage across the account (ops-usage), and never publishes.
---

# Page weight

Read the `baack` skill first. You measure image items and, when the person
agrees, save lighter versions as drafts. A publisher publishes them.

## Contract

- **Reads:** image items on the pages in scope, and the size of each image
  file (a plain `HEAD` request, through `page-weight`).
- **Writes:** only when agreed, a new draft version of an image item with
  resized WebP files (`upload-image`); tasks for what needs a person.
- **Never:** publishes; changes an image's name or meaning; changes alt text
  without asking; creates a new image item on a published page (it would be
  live at once).

## Steps

1. **Scope:** a path prefix or the whole site, and a language if it matters.
2. **Measure:**
   `baack content page-weight [--path <prefix>] [--language <code>] [--limit 20] <environment>`.
   It answers the heaviest images (each file's bytes and type, whether all
   are WebP, sizes with no file), `notWebp`, `unknownSize` and `totalBytes`.
3. **Report** as a table, heaviest first: page, image item, largest file,
   WebP or not, missing sizes. Say what the tool can't see: how large each
   image is shown on the page. Ask the person or a developer if that
   matters for a choice.
4. **Pick.** The person chooses which images to replace. Each needs a source
   file: the original, from them or the site's repository. A smaller copy of
   the current file loses quality: say so, and ask first.
5. **Plan** each:
   `baack content upload-image --path <path> --language <code> --name <image item> --sort-order <n> --file <file> --alt-text "<current alt text>" <environment>`.
   It makes 960, 1,600 and 2,880 wide WebP files (never enlarged) and saves
   them as a new **draft** of the existing image item. Keep the alt text as
   it is unless the person changes it. If a draft is already waiting on the
   item, the new one goes on top of it and the plan warns: say so. Show the plan (source size, the sizes made), apply with
   `--apply <planId>` once agreed.
6. **What can't be done here**, such as an image built into the site rather
   than Baack, or one needing a new crop: a task for the page's owner
   (`baack work save-task`: title, the page linked, the image and why).
7. **Report:** each page's image weight before, and the new files' bytes
   (from the apply) after; drafts now waiting. Offer `content-approval` for
   the publisher's review task.
