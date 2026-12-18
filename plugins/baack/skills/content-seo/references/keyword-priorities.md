# The keyword priorities file

Kept by the company in the working directory, at `seo/keyword-priorities.md`
(or `seo/keyword-priorities.csv` with the same columns). It holds the
company's own search data, so check it isn't published with a site's code,
and review it every three months.

## Format

The figures below are made up, to show the shape.

```markdown
# Keyword priorities

Updated: 2026-12-12 by <name>
Markets: GB, US (English)

## Sources

| Id | Source | Covers | Date range or export date |
| --- | --- | --- | --- |
| gsc | Search Console, www.example.com | Clicks, impressions, position by query and page | 2026-09-01 to 2026-11-30 |
| semrush | Semrush keyword export | Volume, difficulty, intent | Exported 2026-12-10 |

## Terms

| Term | Priority | Monthly volume | Difficulty | Intent | Clicks / impressions (3 months) | Position | Target page | Kind | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| content matrix | high | 90 (semrush, GB) | 12 | navigational | 410 / 6,200 (gsc) | 3.1 | /en-GB/platform | product name | What customers call it; keep |
| schemaless cms | medium | 720 (semrush, GB+US) | 48 | commercial | 0 / 35 (gsc) | 61 | /en-GB/platform | category | Add alongside, don't replace |
```

## Columns

- **Priority:** high, medium or low, decided by the person. Figures inform
  it; they don't set it.
- **Monthly volume, difficulty, intent:** from a keyword research tool, with
  the source id and market.
- **Clicks / impressions, position:** from Search Console for the target
  page: the traffic a change could lose.
- **Target page:** the one page that should win the term.
- **Kind:** product name, brand, category, problem (what people search for
  before they know the category), or competitor. Product and brand names
  aren't swapped for search reasons.
- **Notes:** the decision and why.

Leave a figure blank rather than guess it: a blank means the skill can't
compare that term.
