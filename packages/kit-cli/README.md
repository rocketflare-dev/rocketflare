# @rocketflare/kit-cli

The CLI framework and the kit's commands, as functions the app's `apps/cli/src/cli.ts` assembles.

**Not here:** the program, its names and the app's commands (`apps/cli/KIT.md`). The rules for CLI code
(output, exit codes, secrets, a unit's commands): `.claude/rules/kit/cli.md`. Using the CLI:
`apps/cli/README.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`.

A plugin's commands import `plugins/api` and `plugins/types` only.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the program’s parts: context, config file, API client, auth, routes, errors, output, names |
| `commands/` | one file per command, named like the command |
| `plugins/` | the API and types a plugin’s CLI commands are written against |

## How it works

`cli.ts` builds a `CommandContext` from the global options and the app's names and contracts, calls
`run<Command>(ctx, options)` from here, and turns a thrown error into an exit code. Plugins' commands
register after the kit's, each under its own id, so none can shadow a kit command.

## Where a new thing goes

- **A kit command:** its route contract in kit-contracts, `commands/<command>.ts`, then a line in the app's
  `cli.ts`
- **A helper every command needs:** the root module of its concept, exported through `plugins/api.ts` if a
  plugin needs it too
- **A field a plugin's CLI half declares:** `plugins/types.ts`

## Rules you must not break

- **No path literal in a command**: every request is `callRoute` with a route contract
- **The bin, the env prefix, the config directory and the key prefix come from `ctx.names`**: they are state
  on someone's machine, and an app has its own
- `open`, `fetch`, the config store and the environment are injected, so no test touches the real home
  directory or a server
- **The login callback is ignored unless it carries this login's `state`**, and the loopback server listens
  on `127.0.0.1` only
- The config file holds the API key: keep it `0600` in a `0700` directory
- Import contracts by subpath, never a barrel: it would put every contract in the bundle

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test pkg packages/kit-cli/tests/cli` (in an app: `pnpm test --kit kit-cli`)
- `pnpm --filter @rocketflare/kit-cli typecheck`
