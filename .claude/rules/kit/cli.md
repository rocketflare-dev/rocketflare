---
paths:
  - apps/cli/src/**
  - apps/cli/tests/**
  - packages/kit-cli/src/**
  - packages/plugin-*/**/cli/**
---

# CLI Patterns (`apps/cli`, `packages/kit-cli`)

A commander CLI over the web API, with a tenant API key. Run it with `pnpm cli <command>`. Every
command: `pnpm cli --help`. The package is private.

## Commands

- **A command is thin**: options, `api.ts`, output. `apps/cli/src/cli.ts` is assembly only. It takes a
  `CommandContext` with everything injectable, so tests run it in-process
- **Call a route through its contract** (`callRoute` with `@rocketflare/shared/routes/<area>`), never by
  its path, and never hand-write a response type. A new kit command: the contract, the command, then
  the area's suite in `packages/kit-testkit/src/conformance/routes/<area>.ts`
- A response that embeds an agent or flag key is parsed with the schema from `ctx.contracts`, never an
  imported composer: those are the app's
- `packages/kit-cli/src/api.ts` is the only `fetch` call site, and `config.ts` the only reader of
  `process.env`. Never import `apps/web`
- **Throw `CliError`**; never print an error or call `process.exit()`
- An upload's `PUT` goes to the signed URL with only its headers, never the API key
- Feature flags and groups are read-only here. Never widen `globalAdminMiddleware` so that a CLI command
  can use it
- `evals promote` writes tenant data into the repository, so it keeps its confirmation (`--yes` or a
  TTY)

## Output

- Results on stdout, diagnostics on stderr. `--json` on every list and read command prints the parsed
  response and nothing else
- **Server text is inert in a terminal**: `renderTable` and the logger neutralise it; a command that
  prints free text calls `neutralise`. Colour goes in a column's `style`, never in `value`
- **Never print or log a full API key**: prefix and four characters

| Code | Constant | Meaning |
|---|---|---|
| 0 | `EXIT_OK` | success |
| 1 | `EXIT_ERROR` | any other failure |
| 2 | `EXIT_NOT_LOGGED_IN` | no key, or a 401 |
| 3 | `EXIT_FORBIDDEN` | 403 |

## Tests (`apps/cli/tests`)

Build a context with `testContext` (a fake `fetch`, a memory output, a temp config directory), call the
command function, and assert `CliError.exitCode` and the parsed `--json`. Never touch the real
`~/.rocketflare`.

## A domain's or a plugin's commands

Export a `CliPlugin` (`{ shared, register(program, action) }`): a domain's from
`apps/cli/src/<id>/index.ts`, listed in `apps/cli/src/app.ts`; a plugin's from
`apps/cli/src/plugins/<id>/index.ts`, listed in the barrel beside it.

- The top-level command is the unit's id
- Wrap each command in the host's `action()`, which gives the context, the error printer and the exit
  codes
- Call your own routes with `requireClient(ctx)` and parse with the schema the server validated with.
  The example: `apps/cli/src/plugins/example-feature/index.ts`
