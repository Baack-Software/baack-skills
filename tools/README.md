# baack tools

The `baack` command: the tools the `baack` plugin's skills (`../plugins/baack/`)
run against Baack's API, through `@baack-software/baack-ts-client`.

Status: **beta** (0.1.0). It has: `setup` (with profiles), `env list`,
`get-context`, `content compare-environments` and `content sync-environments`,
and 49 tools across six areas: content (19), work (10), crm (10), community (6),
billing (3) and ops (1). `baack <area> --help` lists them; each tool's options
are in `../plugins/baack/skills/baack/references/tools-<area>.md`. Every write
plans first and writes only with `--apply <planId>`; writes are logged in
`~/.config/baack/log/` (or `BAACK_LOG_DIR`). The tests run
against a fake API. The skills were also tried on a test company in December
2026; the fixes that followed have so far been tested against the fake API
only.

## Install

Needs Node 22.18 or later.

```sh
npm install -g @baack-software/baack-tools
```

If npm can't find it (before its first release), or to work on it, build it from this repository:

```sh
cd tools
npm install
npm test
npm run build
npm link            # puts `baack` on your PATH; `npm unlink -g @baack-software/baack-tools` removes it
```

Then:

```sh
baack setup --profile staging   # in your own terminal: asks for the API URL and a token
baack env list                  # the environments to choose from (calls no API)
baack env list --check --profile staging   # the company that one's token is for
baack get-context --profile staging
baack get-context --env .env.staging   # an env file works too: read on its own, never the shell
```

Without building: `node <this repository>/tools/src/cli.ts <command>`.

## Settings

Two settings, `BAACK_API_URL` and `BAACK_API_TOKEN`. With `--env <file>` or
`--profile <name>`, they come from that file only. Without either, from the
first place that has each:

1. the environment;
2. the file `baack setup` writes: `~/.config/baack/env`, or `BAACK_CONFIG_FILE`,
   readable only by you.

**Profiles** are environments side by side, such as staging and production,
each with its own API client: `baack setup --profile staging` saves to
`~/.config/baack/staging.env`, and any command takes `--profile staging`. A
profile's settings come from its own file only, never the environment or
`--env`, so a token in the shell can't make two profiles the same company.

The token is sent to the API and nowhere else: no command prints it, and
`baack setup` asks for it with nothing echoed. `setup` runs only in a
terminal, so an agent or a pipe can't hand it a token.

Use a token for an API client made for this work, without `CONTENT_PUBLISH`,
and a test company first: this is a beta.

## Environments

An environment is an env file with `BAACK_API_URL` and `BAACK_API_TOKEN`:
a profile (`~/.config/baack/<name>.env`, from `baack setup --profile <name>`)
or a file given with `--env`. A chosen file is the only place its settings
come from, so a token in the shell never replaces it. `baack env list` shows
profiles, the default settings and env files in the current directory (or
`--dir`) that hold a Baack setting, never a value; the skills ask the person
which to use and pass its options on every command.

## Mock

For developing and testing the command only; the skills don't use it.
`--mock` (or `BAACK_MOCK=1`) answers from made-up companies:

- `get-context --mock`: one company, from `mock/baack.json`.
- The environment tools, `--mock --from staging --to production`: two
  companies from `mock/environments.json`, showing every case the comparison
  reports. Their content is kept in `~/.config/baack/mock/` (or
  `BAACK_MOCK_DIR`) between commands, so a plan and its apply work as they
  would for real; `baack mock reset` starts them again from the fixture.

The mock's engine (`src/mock-api.ts`) is the same fake the tests use.

## Layout

- `src/cli.ts`: the command.
- `src/config.ts`: where settings come from, and the settings file.
- `src/environments.ts`: `env list`, the environments to choose from.
- `src/mock.ts`, `mock/`: the mock API.
- `src/core/`: the library every tool calls, with no CLI or MCP types.
- `test/`: the tests, against a fake API.
