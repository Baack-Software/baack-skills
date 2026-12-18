# Ops tools

```sh
baack ops <tool> [options] <environment>
```

| Tool | Does | Writes |
| --- | --- | --- |
| `get-usage` | The company's storage, CDN traffic, API calls and seats over recent days, with totals and trends | Nothing |

## get-usage

| Option | Value |
| --- | --- |
| `--days` | How many days back to summarise (default 30) |

Reads Baack's usage stats for the token's company: `storage`, `cdn` (CDN
storage and traffic for assets such as images), `api` (API calls) and
`seats` (the company and its child companies). Each answers `series`, one
per value the stats chart, each with:

- `label`, `points`, `from`, `to`;
- `first`, `latest`, `change`, `changePercent`: for levels (storage, seats);
- `total`, `min`, `max`: for flows (traffic, API calls);
- `trend`: `up`, `down`, `flat` (the second half of the period against the
  first, 5% either way) or `unknown`.

A stat that can't be read has an `error` instead (often the API client lacks
the permission), and `notes` lists those and any with no data. Units aren't
documented: give the numbers as they are, and a unit only when the label
names one.
