# @rocketflare/cli

The app's command-line client. It signs in through the browser, keeps an API key under
`~/.rocketflare/`, and works in one organisation at a time.

```bash
pnpm cli --help                 # every command (runs src/cli.ts with tsx, from the repository root)
pnpm cli login                  # browser → API key
pnpm cli whoami
pnpm cli members list --page 1 --page-size 25
pnpm cli --json members list    # raw JSON on stdout, nothing else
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

1. The CLI listens on `127.0.0.1`, on the first free port of 8765 to 8770, and opens
   `<server>/auth/cli?redirect_uri=http://127.0.0.1:<port>/callback&state=<random>`
2. The person signs in, picks an organisation and confirms on a page that names both
3. The server makes an API key named `cli:<hostname>` and sends the browser to the callback with it. A
   request without this login's `state` gets a 400 and is ignored
4. The CLI reads `GET /api/me` with the key and writes the config. After 5 minutes with no callback it
   exits 1

## Adding a command

A command belongs to the domain it serves: a `CliPlugin` in the `index.ts` of the domain's folder under
`src/`, listed in `src/app.ts`. Copy `src/example-sales/`. The kit's own commands are
`packages/kit-cli`; the rules for both are `.claude/rules/kit/cli.md`.

1. Write `run<Thing>(ctx, options)`, importing the context, client and output helpers from
   `@rocketflare/kit-cli/plugins/api`. `requireClient(ctx)` gives a signed-in client, or exits 2
2. Call `client.request('GET', '/api/<thing>', { schema, query })` with the zod contract from the domain's
   `@rocketflare/shared/<domain>` entry. It returns `{ raw, data }`
3. Print with `ctx.out.data(raw, () => renderTable(data.items, columns))`; status lines with `ctx.log`
4. Register it in `register(program, action)`. Throw `CliError`; never call `process.exit`
5. Test it beside the domain (`src/example-sales/index.test.ts`) or in `tests/`, with a mocked `fetch`. An
   app's test may not import a package's test files

## Build and test

- `pnpm --filter @rocketflare/cli build` bundles `src/cli.ts` into `dist/cli.js` with esbuild. Check it with
  `node apps/cli/dist/cli.js --help`
- `pnpm --filter @rocketflare/cli test` needs no server and no database. The kit's commands are tested in
  `packages/kit-cli/tests/cli/`
