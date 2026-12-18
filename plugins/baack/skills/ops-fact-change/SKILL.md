---
name: ops-fact-change
description: When a fact changes (a price, an address, a phone number, a product name), draft the change across every Baack page that states it, list the open deals and invoices it may affect, and create tasks for what can't be changed here. Use when someone says "our price is going up", "we've moved office", "the product has a new name", or asks to update a fact everywhere. Not for one edit on one page (content-edit), nor for finding contradictions without a known answer (content-consistency). Saves drafts and tasks; never publishes, and never changes deals or invoices.
---

# A fact changes

Read the `baack` skill first. The content changes as drafts a publisher
publishes. Deals and invoices are listed for a person to decide on.

## Contract

- **Reads:** pages in every language; open deals (`baack crm list-deals`) and
  invoices (`baack billing list-invoices`).
- **Writes:** drafts of the items that state the fact (`replace-in-content`);
  tasks for what can't be changed here (`baack work save-task`).
- **Never:** publishes; changes a deal, an invoice or a price already agreed
  with a customer; saves on top of a waiting draft without saying so;
  changes a fact the person hasn't confirmed.

## Steps

1. **The change.** Agree the old wording and the new, exactly ("£40 a
   month" to "£45 a month"), when it applies, and in which languages and
   markets. Each language's wording is its own change.
   A fact is something the company has changed: a price, an address, a
   product name the owner has decided on. Using a different term to be found
   in search is not a fact change: that goes to `content-seo`, which compares
   the terms' value first. If the person asks to swap a term for search
   reasons, say so and stop here.
2. **Find and plan** the content:
   `baack content replace-in-content --find "<old>" --replace-with "<new>" [--path <prefix>] [--language <code>] <environment>`.
   For an address, give the whole old address: it matches whole, so
   `/pricing` won't match `/en-GB/pricing`. Narrow with `--item` or `--kind`
   if the phrase also means something else. The plan shows each page and
   item before and after, a warning for each item whose draft is already
   waiting (the change goes on top of that draft), and items `skipped` because the phrase is there more than once, or is live but gone from the
   waiting draft.
3. **Show** the plan and agree it, naming the drafts it builds on: publishing
   takes those drafts' other changes live too. Apply with `--apply <planId>` and the
   same arguments. If it stops part way, plan and apply again: what's done
   stays done.
4. **The rest of the content:** skipped items, other wordings of the same
   fact ("forty pounds"), images or PDFs that show it: list them; change
   wording with `content-edit` if the person asks, or put them in a task.
5. **Deals and invoices.** `baack crm list-deals` for open deals and
   `baack billing list-invoices` for draft and unpaid invoices that may use
   the old fact (a price, a product name, an address). List them: record,
   customer company, what it says, owner. Change none.
6. **Tasks** for what a person must decide: one per owner
   (`baack work save-task`: title `Fact change: <fact>`, the deals, invoices
   or pages linked, what changed and what to check). Plan, show, apply once
   agreed.
7. **Report:** pages with drafts waiting (offer `content-approval`), what
   was skipped, the deals and invoices listed, and the tasks made.
   Nothing is live until a publisher publishes.
