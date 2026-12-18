---
name: content-seo
description: Give feedback on a site's Baack content against the company's keyword priorities, which the person provides from traffic and keyword volume reports (Search Console, a keyword research tool) and keeps in a keyword priorities file. Finds pages with no clear target, high-value terms no page covers, pages competing for one term, and titles, descriptions and headings that miss their term. Use when someone asks for SEO feedback, keyword targeting, search rankings help, a meta title review, or whether to use one term instead of another in Baack. Not for writing the copy (content-writing, content-edit), nor links (content-links). Writes nothing, or tasks; never swaps one term for another without comparing their value, and never stuffs keywords.
---

# SEO feedback

Read the `baack` skill first. Baack holds no search data: no rankings,
volumes or queries. A keyword's value comes only from reports the person
gives you, and every finding says which report it rests on.

A term that sounds better is not a better term. Replacing "content matrix"
with "schemaless CMS" can lose the traffic the old term brings, and change
the product's own language for people who already use it. So nothing is
suggested until the terms involved have been compared on evidence.

## Contract

- **Reads:** the keyword priorities file (below) and the reports behind it;
  the pages in scope (titles, descriptions, headings, body copy).
- **Writes:** nothing in Baack by default; when agreed, one task per page for
  its owner (`baack work save-task`). With the person's agreement, the
  keyword priorities file in the working directory.
- **Never:**
  - changes copy, here or by handing a list of swaps to another skill;
  - suggests replacing one term with another without both terms' figures side
    by side;
  - invents search volumes, rankings, clicks or queries, or estimates them
    "from experience";
  - adds keywords at the expense of the reader;
  - publishes, or sends the company's content to a tool the person didn't
    name.

## Keyword priorities

The priorities live in a file the person keeps in the working directory (the
folder with the env files): `seo/keyword-priorities.md`, or a `.csv` with the
same columns. Its format is in
[references/keyword-priorities.md](references/keyword-priorities.md). Look
for it first; it is the company's data, so read it, but don't copy it
anywhere else.

If there is no file, or it is more than three months old, or it doesn't cover
the terms in question, **stop and ask** for the evidence before any finding:

- **Search Console** (Performance, Queries, and Pages): clicks, impressions
  and average position for the last three months. This shows what each page
  is found for now: the traffic a change could lose.
- **A keyword research tool's export** (Semrush, Ahrefs, Google Keyword
  Planner or similar): monthly volume, difficulty and intent for each
  candidate term, for the markets the site serves.
- **The person's own priorities:** which terms matter to the business, which
  are the product's own names, and which audiences search for which.

Offer to write what they give you into the file, with each figure's source
and date, so the next review starts from it. Show the file's contents before
saving it. If they can't provide data, you can still check structure (step 4)
but make no keyword or wording suggestions, and say why.

## Steps

1. **Priorities.** Read the keyword priorities file, or gather it as above.
   Agree the priority of each term (high, medium, low) with the person; the
   figures inform the priority, they don't set it.
2. **Map.** Agree which page should win each high and medium term. Read the
   pages: `baack content list-pages --path <prefix> --status published <environment>`,
   then `baack content get-page --path <path> --language <code> <environment>`
   for each (`meta_title`, `meta_description`, headings in markdown, body).
3. **Compare before any swap.** When a page uses one term and a different
   term looks like a better target, put both side by side:

   | | Current term | Candidate |
   | --- | --- | --- |
   | Monthly volume (source, market) | | |
   | Clicks and impressions to this page, last 3 months (Search Console) | | |
   | Average position | | |
   | Difficulty, intent | | |
   | The person's priority | | |
   | A product or brand name? | | |

   - Missing a figure for either term: no recommendation. Say what's missing.
   - The current term brings traffic: recommend **adding** the candidate (a
     section, a heading, the description) before **replacing** anything.
   - A product or brand name: never a swap here. Renaming the product is the
     owner's decision, and then it is `ops-fact-change`.
4. **Check** each page against its target:
   - no clear target, or a high or medium term no page covers;
   - two pages competing for one term;
   - `meta_title` and `meta_description` missing, too long (60 and 155
     characters), or without the term or a natural variant;
   - the main heading and first paragraph don't say what the page is about
     in the reader's words;
   - with Search Console data: queries a page shows for but doesn't answer,
     and queries it already gets traffic from that a change would drop.
5. **Report** per page: target, its priority and source, the finding, and a
   suggested change written for a reader first. Order the findings by the
   priority of the term, not by how many there are. Mark each one as resting
   on data (and which report) or on the person's judgement alone.
6. **Tasks,** by default for findings the person wants acted on: one per
   page (`baack work save-task`: title `SEO: <path>`, the page linked, the
   owner the person names, the findings as a table with each keyword's
   priority and source). Check `baack work list-tasks` for an open one first
   and add to it (`baack work comment-on-task`) instead. Plan, show, apply
   once agreed.
7. **Report:** pages checked, findings, tasks created or updated, and any
   gaps in the evidence. Copy changes go through `content-edit`, one page at
   a time, as drafts a publisher publishes.
