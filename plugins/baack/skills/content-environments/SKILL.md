---
name: content-environments
description: Compare and sync Baack content between two environments, each with its own API key, such as a staging or development company and production. Matches pages by path, language and variant, and items by type, name and sort order; reports what's new, changed, the same, or only in the target; and copies what the person picks into the target as new unpublished pages, new items and drafts. Use when someone asks to promote content from staging to production, compare staging and live, find what's changed between environments, refresh staging from production, or sync two Baack companies. Never publishes or deletes in either.
---

# Environments

Read the `baack` skill first, and `references/matching.md`. Each environment
is an env file with its own API client's token: a profile
(`baack setup --profile staging`) or a file such as `.env.staging`. You
compare from a **source** to a **target**; the target is usually production.

## Contract

- **Reads:** both environments: pages, items, item histories, lists.
- **Writes:** only in the target, only what the person picked from the
  comparison: new pages (unpublished), new items, drafts of changed items,
  and pages added to lists of the same name.
- **Never:** writes to the source; publishes or deletes in either; removes
  anything from a list or creates a list; saves
  on top of a draft waiting in the target without saying so; copies
  a token between environments; opens an env file.

## Steps

1. **Environments.** Run `baack env list` and ask the person which entry
   is the source and which the target. Check the two chosen, one at a time
   (`baack env list --check` with each one's `--env` or `--profile`), for
   their companies and APIs. Pass each one's `ref` as `--from` and `--to` (a profile's name,
   or an env file's path). If one has no token, help them set it up
   (`baack` skill, `references/setup.md`).
2. **Who they are.** Say both companies and APIs, from the list. **If
   they're the same company, stop**: there's nothing to sync, and a mix-up
   here writes to the wrong place. The tools refuse it too.
3. **Scope.** A path prefix (`/sectors`), languages, variants, and item names
   if only some matter. Default: all pages, but say how many first.
4. **Compare**, read only:
   `baack content compare-environments --from <source ref> --to <target ref> [--path <prefix>] [--language <code>] [--variant <variant>] [--item <name>]`. Show the summary
   (`references/matching.md`, "The report"): per page, new, changed, same,
   only in the target, and anything that can't be copied as it is. Lead with
   what changed; collapse what's the same.
5. **Pick.** The person chooses what to copy: whole pages, sections (item
   names), or single items. Say for each choice what it does in the target:
   a new unpublished page, items added to an unpublished page, drafts on a
   published page, or **items live at once** (new items on a published page).
6. **Plan**
   `baack content sync-environments --from <source ref> --to <target ref> --select <path>[#<item>] ...`
   with exactly that selection, one `--select` per page or item (`/sectors/vets`, `/sectors/vets#hero_title`,
   `/sectors/*`). Show the plan in words: per target page, what's created and
   what becomes a draft, with before and after for each changed value, and
   what's skipped and why, the drafts already waiting in the target that new
   ones would go on top of, and the lists each whole page is in. Add
   `--confirm` only for the items the person named,
   `--add-to-lists` or `--list <name>` only for the lists they agreed to,
   and `--allow-live` only after a publisher's yes.
7. **Apply** once agreed (`--apply <planId>`, with the same arguments).
   If it answers `PLAN_CHANGED`, something changed in either environment:
   show the new plan from the error's details and ask again. When the target is production, ask once more,
   naming the company. New items on a published target page need a yes from
   someone allowed to publish, as with `add-item`.
8. **Report:** what was created and drafted in the target, what was skipped
   and why, and what's left for a person: publishing (a publisher, in the
   target), images to upload (`baack content upload-image`, in the target),
   references to fix. Offer `content-approval` for
   a review task in the target.

## Direction

Usually staging to production. Refreshing staging from production is the
same skill the other way round, under the same rules: drafts, not
overwrites, and no deletes. Content that's only in the target is reported and
left alone in both directions.
