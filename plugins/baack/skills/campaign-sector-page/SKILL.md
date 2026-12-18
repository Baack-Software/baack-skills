---
name: campaign-sector-page
description: Go from "we want to sell to this sector" to a drafted landing page in Baack waiting for a publisher's approval, in one session. Agrees the brief, researches a persona, matches its problems to what the company really offers, drafts the page from an existing sector page's structure, reviews it as the persona, and hands it to a publisher with a preview link. Use when someone wants to target a new sector, industry, vertical or audience with a page, or asks for a landing page for a sector. Not for changing an existing page's copy, and never publishes.
---

# A landing page for a new sector

Read the `baack` skill first. This skill runs the others in order; read each
one's `SKILL.md` when you reach its step. The person decides at three points:
the persona, the message, and (as publisher) whether the page goes live.

## Contract

- **Reads:** the company's pages and lists, the persona's research sources.
- **Writes, through other skills:** a persona entity, one unpublished page,
  its place in the `sectors` list if the person agrees, and a review task.
- **Never:** publishes, changes an existing page, invents proof, or puts a
  real person's details in a persona or page.

## Steps

| # | Step | How | The person decides |
| --- | --- | --- | --- |
| 1 | **Brief** | Agree the sector, region, offer and call to action, and the page's path (`/sectors/<slug>`: settle it now). Ask only what Baack's pages don't say. Find an existing sector page to model on (`baack content list-pages --path /sectors <environment>`, `baack content get-list --name sectors <environment>`). | The brief |
| 2 | **Research** and 3 **Persona** | `campaign-persona`. Reuse an existing persona for this audience if there is one. | **Approves the persona**, and any Clay credits |
| 4 | **Positioning** | Match each of the persona's problems to something the company really does, citing the page and item where it says so. List problems nothing matches; don't invent an answer. | **Approves the message** |
| 5 | **Draft** | `content-create`, from the model page's structure, the persona and the approved message. | Whether to add it to `sectors` |
| 6 | **Review** | `content-review`, as the persona. Fix what copy can fix, as drafts; list the rest. | |
| 7 | **Preview** | Ask for the site's preview address, and give the page's preview URL. If the site has no preview, say so: the publisher reviews in Baack instead. | |
| 8 | **Hand over** | `content-approval`: a review task for a publisher, with the preview link, persona, positioning, evidence and open questions. | **The publisher publishes** |

Don't move to the next step until the person has decided the one before.

## Positioning

A short table, shown before drafting:

| Problem (persona) | What the company does | Where it says so |
| --- | --- | --- |
| `problem_title:0` | In the company's words | `/features` `feature_body:2` |

Problems with no match go in the handover as open questions, not on the page.

## The site

The page needs the site to have, once: a route that renders any sector page
(such as `/sectors/[slug]`) from the `sectors` list, production showing
published pages only, and a preview that shows drafts. If `get-list --name sectors`
finds no list, or there is no model page, stop and say a developer needs to
set this up first; offer to describe what's needed.

## Done when

- A review task exists, assigned to a publisher, linking the page.
- Nothing is published, and no existing page changed.
- Every claim on the page traces to an existing page or to the person.
