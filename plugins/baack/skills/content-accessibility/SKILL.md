---
name: content-accessibility
description: "Check a site's Baack content for accessibility problems that copy can fix: images with missing or unhelpful alt text, headings out of order in markdown, and vague link text such as \"click here\" or \"read more\". Reports them, creates tasks for page owners, and fixes copy as drafts when asked. Use when someone asks for an accessibility check, alt text review, WCAG copy checks or link text review. Not for colour, contrast, keyboard or layout problems, which are in the site's code, nor for broken links (content-links), and never publishes."
---

# Accessibility

Read the `baack` skill first. You check what the content controls; the
site's code controls the rest, and you say so.

## Contract

- **Reads:** the pages in scope (live and latest): image items, markdown
  items, link items.
- **Writes:** tasks for page owners (`baack work save-task`) by default;
  when asked, drafts of text, markdown and link items (`save-drafts`).
- **Never:** publishes; guesses what an image shows without seeing it;
  changes a link's address or a heading's meaning.

## Steps

1. **Scope:** a path prefix or the whole site.
2. **Read** the pages:
   `baack content list-pages --path <prefix> <environment>`, then
   `baack content get-page --path <path> --language <code> --latest <environment>`.
3. **Check:**
   - **Alt text:** missing on an image that carries meaning; "image",
     "photo" or a file name; repeating the text beside it. Decorative images
     may have none: ask.
   - **Headings** in markdown: one level at a time (no `##` to `####`), no
     `#` when the page's template already has the title, headings used only
     for size.
   - **Link text:** "click here", "read more", "here", a bare address; the
     same text for different destinations on one page.
   - Text in the wrong language for the page.
4. **Report** per page: item, problem, suggested fix.
5. **Tasks,** by default: one per page with findings, for its owner
   (`baack work save-task`: title `Accessibility: <path>`, the page linked,
   the findings). Check `baack work list-tasks` for an open one first. Plan,
   show, apply once agreed.
6. **Drafts,** when asked, for headings and link text:
   `baack content save-drafts --input changes.json <environment>` (a link's
   `value` is `{ "text": "..." }`, which keeps its address). Plan, show
   before and after, apply. Alt text alone can't be changed with these tools
   (`upload-image` sets it only with a new file): it goes in the task.
7. **Report:** pages checked, findings, tasks and drafts. Offer
   `content-approval` for pages with drafts waiting.
