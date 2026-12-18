---
name: content-links
description: Check every link in a site's Baack content for broken, redirected or insecure addresses, and fix them as drafts. Covers link items and links inside markdown, internal paths and external sites. Use when someone asks to find broken links, check links, fix 404s or redirects, or update links after a page moved. Not for changing link wording (content-edit), nor vague link text (content-accessibility), and never publishes.
---

# Links

Read the `baack` skill first.

## Contract

- **Reads:** link items and markdown items on the pages in scope; each
  address, with a plain `HEAD` or `GET` request (`check-links` does this).
- **Writes:** only when asked: drafts of the link items and markdown items
  that need fixing (`save-drafts`, `replace-in-content`); tasks for the
  rest.
- **Never:** publishes; changes a link's text or purpose; sends anything but a
  plain request to the addresses it checks (no forms, no logins).

## Steps

1. **Scope:** a path prefix or the whole site, and the site's address if
   relative links (`/pricing`) should be checked too.
2. **Check:**
   `baack content check-links [--path <prefix>] [--language <code>] [--site https://www.example.com] <environment>`.
   It collects link items' `href` and links in markdown, checks each
   distinct address once, politely, and says where each is used (page,
   language, item). Without `--site`, relative links are `notChecked`, with
   whether Baack has a page at that path.
3. **Classify** what it answers: `broken` (4xx, 5xx, unreachable),
   `redirected` (with `finalUrl`), `insecure` (`http:`), `notChecked`. An
   unreachable or 5xx address may be a passing fault: check again later
   before reporting it as broken.
4. **Report** per page and per address, with a suggested fix: the redirect's
   target, the `https:` address, a page that replaced it, or "remove: ask the
   owner".
5. **Fix,** if asked, the clear cases (a permanent redirect, `https:`): one
   address everywhere with
   `baack content replace-in-content --find <old address> --replace-with <new address> [--path <prefix>] <environment>`,
   or single items with `baack content save-drafts`. Plan, show before and
   after, apply with `--apply <planId>` once agreed. An item with
   a draft already waiting gets the fix on top of that draft: say which, as
   publishing takes the draft's other changes live too.
6. **The rest** (removing a link, choosing a replacement) goes to the page's
   owner as a task (`baack work save-task`: title, the page linked, each
   address and where it is), as `content-owner-review` does.

Pages with fixes now have drafts waiting: say so, and offer
`content-approval`.
