# @rocketflare/kit-cli

The CLI framework and the generic commands, as factories the app's `apps/cli/src/cli.ts`
assembles: a command context (config file, API client, output, logger, the app's names and
contracts), the browser sign-in handoff, the error-to-exit-code rule, and one `run<Command>`
function per command the kit ships (`login`, `whoami`, `status`, `members`, `keys`, `activity`,
`agents`, `docs`, `facts`, `traces`, `evals`, `feedback`, `features`, `groups`, `config`,
`logout`).

**Not here:** the program itself and its names (the app's `apps/cli/src/cli.ts`: the commander
wiring, the bin name, the env prefix, the config directory, the API-key prefix); the app's own
commands (a domain's folder under `apps/cli/src/`, listed in `apps/cli/src/app.ts`) and a
plugin's (its folder under `apps/cli/src/plugins/`, named by its id); the request and response shapes, which are `kit-contracts`' route
contracts. How to use the CLI: `apps/cli/README.md`. The rules for CLI code:
`.claude/rules/kit/cli.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`.

Imported by: `@rocketflare/kit-testkit` (its CLI fixture, `fixtures/cli`, builds a command's
context from this package's parts). The app imports it: `apps/cli/src/cli.ts` (every command, the
context, the errors), `apps/cli/src/app.ts` and the plugin barrel (`plugins/types`), and the stubs
`apps/cli/src/plugins/api.ts` and `types.ts`.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app. kit-cli runs in Node and reaches the server over HTTP only.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the program’s parts: context, config file, API client, auth, routes, errors, output, names |
| `commands/` | one file per command, named like the command |
| `plugins/` | the API and types a plugin’s CLI commands are written against |

The root modules:

| Module | What |
|---|---|
| `context.ts` | `createContext({ names, server, json, contracts })` → `{ store, config, log, out, fetch, open, names, contracts }`; `requireClient` (throws `NotLoggedInError`, exit 2) and `publicClient`. `contracts` is the app's, handed in by `cli.ts`; a command parses a closed set with its slice of it |
| `cli-names.ts` | `CliNames` (the bin, env prefix, config directory, API-key prefix and version) and `envNames`; the values are the app's `NAMES` literal in `cli.ts`, handed to every context as `ctx.names` |
| `config.ts` | the config file (`~/.<configDir>/config.json`, directory `0700`, file `0600`), `DEFAULT_SERVER_URL`, `CONFIG_KEYS`, `redactKey` |
| `api.ts` | `createApiClient` → `request` / `get` / `post` / `del`; the error envelope becomes `CliApiError { status, code, body }` (private; a plugin reaches it through `plugins/api`) |
| `routes.ts` | `callRoute(client, route, call)` and `routeLines`: every kit command's request, built from its contract in `@rocketflare/kit-contracts`'s `routes/`; no kit command holds a path literal (private) |
| `auth.ts` | the login handoff: a loopback server on `127.0.0.1`, first free port in 8765–8770, `/callback`; `/auth/cli?redirect_uri=&state=` (a callback without this login's `state` is ignored); a 5-minute timeout; then `/api/me` (private) |
| `errors.ts` | `CliError`, `NotLoggedInError`, the exit codes (`0` ok, `1` error, `2` not logged in, `3` forbidden) and `exitCodeFor`, the one mapping `cli.ts` applies |
| `logger.ts`, `output.ts` | status and errors to stderr (`createLogger`); data to stdout (`createOutput`, `renderTable`, `formatJson`), with in-memory versions for tests |

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. The app's
  `cli.ts`, a domain's commands or a plugin's import it by name, `@rocketflare/kit-cli/<subpath>`
  (`@rocketflare/kit-cli/commands/members`). The kit records every public name and its signature,
  and changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder. kit-cli has none.
- **Private:** not listed in `exports`, so it does not resolve by name: `api.ts`, `auth.ts` and
  `routes.ts`. Only this package's own files import them.

An app or a plugin imports public subpaths only. A plugin's commands import
`@rocketflare/kit-cli/plugins/api` (the client, the context, the errors and the output helpers, in
one module) and `plugins/types`. A published plugin built against an older kit imports `'../api'`
and `'../types'` from its folder under `apps/cli/src/plugins/`: those two app files are stubs over this
package's `plugins/` modules, kept until each plugin has its next major.

## How it works

The app's `cli.ts` owns the commander program. For each command it calls `action(...)`, which
builds a `CommandContext` from the global options (`--server`, `--json`) and the app's names and
contracts, runs the command's `run<X>(ctx, opts)` from here, and maps a thrown error to an exit
code with `exitCodeFor`. A command is a thin function: get a client (`requireClient(ctx)` or
`publicClient(ctx)`), call its route contract through `callRoute`, print with
`ctx.out.data(raw, human)`. The plugins' commands register last, each under its plugin id, so a
plugin's command can never shadow a kit one; then the domains' commands (`APP_COMMANDS`).

`login` starts the loopback server, opens the browser at the server's `/auth/cli`, waits for the
callback with an API key (minted by the server as `cli:<host>`), checks it with `GET /api/me` and
writes the config file. The key is never printed in full.

## Where a new thing goes

- **A kit command:** `commands/<command>.ts` exporting `run<Command>(ctx, options)`, its request
  built from a route contract (`routes.ts`'s `callRoute`), then registered in the app's `cli.ts`.
  A new route contract goes in kit-contracts first.
- **An app's own command:** not here. A domain's commands are a `CliPlugin` in the
  `index.ts` of its folder under `apps/cli/src/`, listed in `apps/cli/src/app.ts`; a plugin's are
  in the `index.ts` of its folder under `apps/cli/src/plugins/`.
- **A helper every command needs:** the root module of its concept (`output.ts` for printing,
  `config.ts` for the file, `context.ts` for what a command receives), exported through
  `plugins/api.ts` if a plugin needs it too.
- **A new field a plugin's CLI half declares:** `plugins/types.ts` (`CliPlugin`).

## Rules you must not break

- **Data to stdout, everything else to stderr.** `ctx.out.data(raw, human)` for data;
  `ctx.log` for status and errors; `--json` prints the server's raw body and nothing else.
- **Never print the API key in full** (`redactKey`). Never `process.exit` in a command: throw
  `CliError`; `cli.ts` maps it.
- **Everything is injected**: `open`, `fetch`, the config store and the environment
  (`ContextOptions`; the config directory also through the `*_CONFIG_DIR` variable), so tests never touch the real home directory or a server.
- **No path literal in a command.** Every request comes from a route contract. Tests:
  `packages/kit-cli/tests/cli/route-pins.test.ts`, `packages/kit-cli/tests/cli/route-pins-examples.test.ts`.
- **The app's names come from `ctx.names`**, never a literal: the bin, the env variables, the
  config directory, the `User-Agent` and the key prefix are state on someone's machine. Test:
  `packages/kit-cli/tests/cli/names.test.ts`.
- **Contracts by subpath only** (`@rocketflare/kit-contracts/<module>`): a barrel would drag every
  contract into the bundle.

## Testing it

The package's tests live in it, under `tests/cli/` , and run in the app's CLI
(`apps/cli/vitest.config.ts` collects them beside its own): vitest, Node environment, no server
needed (mocked `fetch`, a temporary config directory, a real loopback server for the login). A
test reaches the package's private modules by a relative path; the entry tests run the app's
`apps/cli/src/cli.ts` as a process. In the kit repository,
`apps/web/tests/kit-only/test-imports.test.ts` holds the import rule.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app, a
sealed package's tests are not collected: they ran when the kit released it. They join the
app's gate once the app patches or ejects the package (`.rocketflare.json` `ownership`,
`docs/CONCEPTS.md` §13). To run them over an
app anyway: `TEST_SEALED_PACKAGES=kit-cli pnpm --filter ./apps/cli test` (`all` names every
package); a host test of a unit the app removed can then fail.
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them, with the app's own: `pnpm --filter ./apps/cli test`.
- One file: `pnpm --filter ./apps/cli exec vitest run ../../packages/kit-cli/tests/cli/login.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-cli typecheck`.
