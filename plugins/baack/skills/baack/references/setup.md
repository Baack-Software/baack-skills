# Setting up a session

Before the first Baack call in a session, check the command, then agree with
the person which environment to work in. **The token never passes through
the conversation:** you never ask for it, read it, print it, or type it into
a command, and you never open an env file.

## 1. The command

```sh
command -v baack || echo "baack: not installed"
```

If it's missing: say the `baack` command isn't installed, and how to get it:
`npm install -g @baack-software/baack-tools`. If npm can't find the package
(before its first release), it's built from this repository's `tools/`:
`npm install`, `npm run build`, `npm link`. Stop until it's installed.

## 2. Choose the environment

An **environment** is an env file holding an API's URL and an API client's
token: one company on one API, such as staging or production. The person
picks which one you work in; you never pick it for them.

```sh
baack env list
```

Run it in the directory the session started in. It lists the environments
to choose from, never a token, and calls no API:

- **env files in that directory**, first, since that's where people keep
  them: `.env`, `.env.staging`, `staging.env` and so on, when they hold a
  Baack setting (`BAACK_API_URL`, `BAACK_API_TOKEN`);
- **profiles**, saved by `baack setup --profile <name>`;
- **default**: the shell's `BAACK_API_TOKEN`, or the file `baack setup` saved.

Each entry has a `name`, its `apiUrl`, whether a `token` is set, and the
`use` options that pick it.

**Ask the person which one to use.** Offer the entries as choices, each
with its name and API, such as "staging, on api.baack.co". Say which ones
have no token. If there's only one, still name it and ask before the first
write. If there are none, or none they want, help them set one up (step 3).

Then check the chosen one, and only that one:

```sh
baack env list --check --env .env.staging    # or --profile staging
```

`--check` signs in with each token it lists, so without `--env` or
`--profile` it would send every token in the folder, production's included,
to its API. With one, it answers that environment's `company` and whether
the API accepted the token.

Then pass the chosen entry's `use` options on **every** command for the rest
of the session: `--profile staging`, or `--env /path/.env.staging` (none for
`default`). A chosen file is read on its own: a token in the shell never
replaces it. Run `baack get-context` with those options and say the company
and API. If it's not the company they mean, stop.

**Switching.** When the person asks for another environment ("now do it in
production", "use the dev key"), run `baack env list` again, check the new
one with `--check` and its options, confirm
the new one by name and company, and from then on use its options. Say
which environment you're in whenever you show a plan or report a write.
Never switch between a plan and its apply: apply with exactly the options
you planned with. Never mix environments in one change unless the skill is
built for two, as `content-environments` is (`--from` and `--to` take an
entry's `ref`).

When the target is production, ask once more before applying, naming the
company.

## 3. Setting up an environment

If the one they want has no token, help them set one up. They do every step
that touches the token themselves.

1. **Get a token.** In Baack's console, an administrator creates an API
   client for this work and copies its token. Not the company token, which
   has admin rights. For these skills it needs the content labels without
   `CONTENT_PUBLISH`, and task creation (`references/rules.md`). One API
   client per environment. Give the API client an identity if the person
   wants inbox messages (`notify`), posts in threads (`post-message`) or
   `--assignee me`: they act as that identity, and answer `NO_IDENTITY`
   without one. You don't create API clients or change
   permissions; say what's needed and let them do it.
2. **Store it**, one of these. Recommend the first.
   - **An env file in the working directory**, one per environment, such as
     `.env.staging` and `.env.production`, each with `BAACK_API_URL=` and
     `BAACK_API_TOKEN=` lines, written by the person in their own editor.
     If the directory is a git repository, check the files are ignored first
     (`git check-ignore .env.staging`); if not, suggest adding `.env*` to
     `.gitignore`. Reading `.gitignore` is fine; reading the env file isn't.
   - **`baack setup --profile <name>`, in their own terminal** (not through
     you: it refuses to run without a terminal, so you can't), when they'd
     rather keep tokens out of the working directory. It asks for the API's
     URL and the token, shows nothing as they type, saves both in
     `~/.config/baack/<name>.env` readable only by them, and checks the
     token works.
3. **Check it:** `baack env list --check` with the new environment's
   options (`--env <file>` or `--profile <name>`) shows its company. Then choose it as in step 2.

`baack setup --check` (with `--profile` or `--env`) says whether one
environment has a token and where from, without calling the API.

## Never

- Open, `cat`, `grep`, copy or list the contents of an env file or the
  settings directory. `baack env list` says what you need.
- Ask for the token, or accept it if pasted. If they paste it into the chat,
  tell them it's now in the conversation history and they should replace it
  in Baack's console (revoke and create a new one), then store the new one as
  above.
- Suggest `! export …` or any command with the token in it: the command and
  its output stay in the conversation.
- Copy a token from one environment's file to another.
- Put the token in a file in a repository that isn't ignored, in Claude
  Code's settings, in a plugin's config, or in any file you can read.
- Put it in deploy configuration a site serves publicly.
- Use `--mock`. It's for developing and testing the command, and its
  companies are made up.
