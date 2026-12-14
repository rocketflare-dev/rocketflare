# @rocketflare/cli

Command-line interface for the Rocketflare kit server. Signs in through the browser (a loopback handoff), stores
an API key under `~/.rocketflare/`, and exposes a few tenant-scoped commands as the pattern to copy.

```bash
pnpm cli --help                 # from the repo root (runs src/cli.ts with tsx)
pnpm cli login                  # browser → API key
pnpm cli whoami
pnpm cli status                 # GET /api/health on the configured server
pnpm cli members list --page 1 --page-size 25
pnpm cli keys list
pnpm cli activity list --type member.invited      # admin+
pnpm cli config get | set <key> <value> | path
pnpm cli --json members list    # raw JSON on stdout, nothing else
```

Global options: `--server <url>` (overrides everything below), `--json` (print the server's raw JSON
body to stdout; status lines still go to stderr). A failure prints `error: <message> (<code>)` on
stderr; under `--json` its error envelope `{ error, statusCode?, code?, details? }` also goes to
stdout, so `… --json … | jq .code` reads why it failed.

Exit codes: `0` ok · `1` error (network, 4xx/5xx, bad usage) · `2` not logged in / 401 · `3` 403.

## Config file

`~/.rocketflare/config.json` — directory `0700`, file `0600`, written by `login`:

```json
{
  "serverUrl": "http://localhost:3000",
  "apiKey": "rocketflare_…",
  "tenantId": "uuid",
  "tenantName": "Acme",
  "user": { "email": "alice@example.com", "name": "Alice" }
}
```

`config get` and `whoami` print the key **redacted** (first 8 characters); nothing ever prints it in
full. `logout` removes `apiKey`, `tenantId`, `tenantName`, `user` and keeps `serverUrl`.

### Environment variables (CI)

| Variable          | Effect                                                                 |
| ----------------- | ---------------------------------------------------------------------- |
| `ROCKETFLARE_API_KEY`    | Use this key instead of the config file's                              |
| `ROCKETFLARE_URL`        | Server URL (below `--server`, above the config file)                   |
| `ROCKETFLARE_CONFIG_DIR` | Directory of `config.json` (default `$HOME/.rocketflare`) — tests use this    |
| `ROCKETFLARE_DEBUG`      | Print debug lines and stack traces to stderr                           |

Precedence: `--server` flag > `ROCKETFLARE_URL` > config `serverUrl` > `DEFAULT_SERVER_URL`
(`http://localhost:3000`, the kit's one dev port (`pnpm dev`), defined in kit-cli's `config.ts`; the
default is not one of the app's `NAMES`, so a real app points people at its production URL with
`--server`, `ROCKETFLARE_URL` or `config set serverUrl`). Key: `ROCKETFLARE_API_KEY` > config `apiKey`.

**ADAPTING** renames the bin (`package.json` → `bin`) and the `NAMES` literal in `src/cli.ts` (the
command, the env prefix, the config directory, the API-key prefix). The prompt prefix and
`User-Agent` follow the command name.

## How the login handoff works

1. `rocketflare login` starts a loopback HTTP server on `127.0.0.1`, first free port in **8765–8770**, and
   listens on `/callback`.
2. It opens the browser at `${serverUrl}/auth/cli?redirect_uri=http%3A%2F%2F127.0.0.1%3A<port>%2Fcallback&state=<random>`.
3. The server has the user sign in, pick a tenant and confirm on a page naming the port and the
   organisation, mints a tenant API key (named `cli:<hostname>` server-side) and sends the browser
   to the callback with `?key=<api key>&tenant_id=<uuid>&tenant_name=<name>&state=<random>` — or
   `?error=<code>&state=<random>` on failure. A request without this login's `state` gets a `400`
   and is otherwise ignored.
4. The callback page replies with a tiny self-closing "You can return to the terminal" HTML page
   (`400` for errors or missing `key`/`tenant_id`, `404` for other paths).
5. The CLI calls `GET /api/me` with `Authorization: Bearer <key>` to learn the user's email/name
   (a 401 fails the login; a missing route only warns), writes the config, and prints the key prefix.
6. Nothing arrives within **5 minutes** → the command fails with exit `1`.

`whoami` uses `GET /api/me` → the flat `meResponseSchema` user (with `preferences`) and `GET /api/tenant` → tenant (both parsed tolerantly with
the `@rocketflare/shared` schemas' `.partial()`); a forbidden/missing `/api/tenant` falls back to the stored
tenant name.

## Adding a command

The kit's own commands are the kit package `@rocketflare/kit-cli` (`packages/kit-cli/README.md`).
An app's own command belongs to the domain it serves: a `CliPlugin` in the `index.ts` of the
domain's folder under `src/`, listed in `src/app.ts` (`src/example-sales/` is the example).

1. Write `run<Thing>(ctx: CommandContext, options)` in the domain's folder, importing the context,
   client and output helpers from `@rocketflare/kit-cli/plugins/api`. Get a client with
   `requireClient(ctx)` (throws `NotLoggedInError` → exit 2) or `publicClient(ctx)`.
2. Call `client.request('GET', '/api/<thing>', { schema, query })` with the zod contract imported from
   the domain's own `@rocketflare/shared/<domain>` entry or `@rocketflare/kit-contracts/<module>` —
   always the subpath, never a barrel. `request` returns `{ raw, data }`.
3. Print with `ctx.out.data(raw, () => renderTable(data.items, columns))`; footers/status via
   `ctx.out.text()` / `ctx.log.*` (stderr).
4. Register it in the domain's `register(program, action)` — `action(...)` builds the context from
   the global options, and `src/cli.ts` maps thrown errors to exit codes. Commands never call
   `process.exit`.
5. Test it under `tests/`. kit-cli's own tests show the pattern (a mocked `fetch` and a test
   context, `packages/kit-cli/tests/cli/helpers.ts`), but an app's test may not import a package's
   test files: write the few lines it needs beside it.

## Build

`pnpm --filter @rocketflare/cli build` bundles `src/cli.ts` into `dist/cli.js` with **esbuild** (shebang
kept; `chalk`, `commander`, `open`, `zod` stay external). Why not plain `tsc`: the workspace
packages it imports (`@rocketflare/kit-cli`, `@rocketflare/kit-contracts`, `@rocketflare/shared`)
are consumed as TypeScript source (`exports` → `./src/*.ts`, extensionless relative imports), which
Node cannot load from `tsc` output at runtime — bundling inlines them. `tsx src/cli.ts` (`pnpm
cli …`) needs no build. Run `node apps/cli/dist/cli.js --help` to check the bundle.

## Tests

`pnpm --filter @rocketflare/cli test` — vitest, Node environment, no server needed. The app's own
tests are in `tests/` (the example commands' `example-commands.test.ts`, which `pnpm examples remove
example-cli-commands` deletes with them). kit-cli's tests (config, the API client, the login
handoff, the commands' tables and `--json`) live in its package, `packages/kit-cli/tests/cli/`, and
run over the test kit's fixture app, not here: always in the kit, in an app only when asked
(`pnpm test --kit kit-cli`; `docs/CONCEPTS.md` §13.6).
