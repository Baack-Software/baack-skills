---
name: content-writing
description: "Draft and revise copy in a company's own voice for its Baack pages: headings, body copy, calls to action, link text, alt text and page titles and descriptions. Learns the voice from the company's existing pages and keeps every claim traceable. Used by content-create, content-edit and content-translate, and directly when someone asks to write, rewrite, tighten or improve a piece of copy. Writes nothing to Baack itself: the skill that called it saves the result. Not for checking a finished page (content-review)."
---

# Writing copy

Read the `baack` skill first. This skill writes text; it saves nothing. Hand
the result back to the skill or person that asked, who saves it as a draft.

## Contract

- **Reads:** the company's pages, for voice and facts; the persona, when
  there is one.
- **Writes:** nothing in Baack.
- **Never:** invents proof; claims anything about competitors or named
  companies; changes what a page offers or promises without being asked.

## Steps

1. **Voice.** If you haven't this session, read three or four of the
   company's main pages (`baack content list-pages --status published <environment>`,
   then `baack content get-page --path <path> --language <code> <environment>`)
   and note its voice (`references/voice.md`): how it
   addresses the reader, sentence length, formality, words it uses and avoids.
2. **Purpose.** Agree what the copy is for, who reads it, and what they
   should do next.
3. **Draft**, item by item, following `references/voice.md`. For each claim,
   note its source: a page and item, or the person.
4. **Show** each item as before and after (or new), with its sources. Mark
   anything that needs a fact you don't have as a gap; don't fill it.
5. **Revise** with the person until they're happy, then hand back.
