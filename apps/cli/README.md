# @rocketflare/cli

The app's command-line client. It signs in through the browser, keeps an API key under
`~/.rocketflare/`, and works in one organisation at a time.

```bash
pnpm cli --help                 # every command (runs src/cli.ts with tsx, from the repository root)
pnpm cli login                  # browser → API key
pnpm cli whoami
pnpm cli members list --page 1 --page-size 25
pnpm cli --json members list    # raw JSON on stdout, nothing else
pnpm cli integrations list [--integration <id>] [--owner org|mine|all]   # connections, with their status
pnpm cli integrations status [<id>]       # each integration, whether it is on, its connections by status
pnpm cli integrations settings <id> [name=value …]   # its settings, or change them
pnpm cli integrations endpoints [<id>]    # the address each integration sends updates to
pnpm cli integrations test <connectionId> # check one connection now (exit 1 when it is not working)
pnpm cli integrations tools <id> [--allow|--ask|--off <tool…>] [--mine]   # each tool's choice
pnpm cli integrations products <id> [--on|--off <product…>]   # the products of an integration that has several
pnpm cli integrations share <id> on|off   # the organisation's account for people without their own
pnpm cli config get | set <key> <value> | path
```

Each command has its own `--help`. Global options: `--server <url>` and `--json`.

- Data goes to stdout, status and errors to stderr: `error: <message> (<code>)`
- Under `--json` a failure also prints `{ error, statusCode?, code?, details? }` on stdout, so
  `… --json … | jq .code` says why it failed
- Exit codes: `0` ok · `1` error (network, 4xx/5xx, bad usage) · `2` not logged in, or 401 · `3` 403

## Config

`login` writes `~/.rocketflare/config.json` (file `0600`, directory `0700`): `serverUrl`, `apiKey`,
`tenantId`, `tenantName`, `user`. `logout` removes everything but `serverUrl`. A key is only ever printed
as its prefix and four more characters.

| Variable | Effect |
|---|---|
| `ROCKETFLARE_API_KEY` | used instead of the file's key |
| `ROCKETFLARE_URL` | the server |
| `ROCKETFLARE_CONFIG_DIR` | the directory of `config.json` (default `$HOME/.rocketflare`) |
| `ROCKETFLARE_DEBUG` | debug lines and stack traces on stderr |

The server is the first of `--server`, `ROCKETFLARE_URL`, the file's `serverUrl`, then
`http://localhost:3000`. No production URL is built in: tell people to pass `--server`, or run
`config set serverUrl <url>`.

**CI, agents, no browser**: skip `login`. Create an API key in Settings → API keys, export
`ROCKETFLARE_API_KEY` and `ROCKETFLARE_URL`, and check with `pnpm cli whoami`.

The command's name, the env prefix, the config directory and the key prefix are the `NAMES` literal in
`src/cli.ts`; the rename writes them.

## How login works

`login` listens on `127.0.0.1`, on the first free port of 8765 to 8770, for the browser's callback, and exits 1
after 5 minutes without one. The server makes an API key named `cli:<hostname>`. The whole flow: the header of
`packages/kit-cli/src/auth.ts`.

## Adding a command

A command belongs to the domain it serves: its folder under `src/`, listed in `src/app.ts` (a worked one:
`packages/kit-examples/src/example-sales/cli/`, which `pnpm examples add` copies in). The rules load
with the files: `.claude/rules/kit/cli.md`. An app's test may not import a package's test files.

## Build and test

- `pnpm --filter @rocketflare/cli build` bundles `src/cli.ts` into `dist/cli.js` with esbuild. Check it with
  `node apps/cli/dist/cli.js --help`
- `pnpm --filter @rocketflare/cli test` needs no server and no database. The kit's commands are tested in
  `packages/kit-cli/tests/cli/`
