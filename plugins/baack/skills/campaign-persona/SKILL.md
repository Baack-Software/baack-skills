---
name: campaign-persona
description: Research and write a persona for a sector or audience in Baack, such as independent veterinary practices or regional logistics firms. Finds typical companies, sizes and job titles, then the problems and words they use, and saves one page with evidence for each point as an internal, never-published Baack entity. Use when someone asks for a persona, an ideal customer profile, an audience profile or "who are we selling to" for a sector. Not for finding or importing individual contacts or leads, and not for writing the page itself (campaign-sector-page and content-create).
---

# Persona

Read the `baack` skill first, with its rules (`references/rules.md` in that
skill): research is about patterns, not people, and every point has evidence
or is marked as an assumption.

## Contract

- **Reads:** the company's Baack pages (what it offers, how it talks), the
  web, and Clay when it is connected and the person agrees.
- **Writes:** one internal entity, `/personas/<audience>`, unpublished, once
  the person approves it.
- **Never:** names, emails, phone numbers or employers of real people; claims
  about a named company; publishing the persona; spending Clay credits without
  asking.

## Steps

1. **Brief.** Agree the audience, region and what the company wants to offer
   them. Ask only what you can't find in its Baack pages. Agree the path
   (`/personas/veterinary-independent`): settle it now. Check it doesn't
   exist (`baack content get-page --path /personas/<audience> --language <code> <environment>`
   answers `found: false`); if it does, read it and offer to work from it.
2. **What the company does.** Read its main pages and any similar persona
   (`baack content list-pages --path /personas <environment>`). Note what it offers in the company's own words,
   with paths, for `campaign-sector-page` to match problems against.
3. **Who they are.** Typical size, structure, job titles of buyers and users,
   regions, tools in use, how they buy. With Clay: ask first, say what it
   costs, take counts and distributions, and drop individual records.
   Without Clay: web research and what the person knows, and say so.
4. **What they say.** Their problems and the words they use for them, from
   trade bodies, trade press, forums, job ads, reviews of tools they use,
   conference agendas. Quote short phrases, with a source for each.
5. **Write it** (`references/persona.md`): who they are, problems in their
   words, vocabulary, likely objections, and the evidence for each point.
   Mark every point without a source as an assumption.
6. **Approve.** Show it to the person and ask them to approve or correct it.
   Their corrections count as evidence ("the person, 5 December 2026").
7. **Save.** `baack content create-page --input persona.json <environment>`
   with the items in `references/persona.md`, as an unpublished entity;
   plan, show, apply with `--apply <planId>`. Never add it to a list a site
   reads.

## Stop when

The remaining gaps are facts only the company has (its customers, its
results, prices) or strategy (whether to target this audience at all). List
them; don't fill them.
