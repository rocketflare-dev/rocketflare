---
paths:
  - apps/cli/src/**
  - apps/cli/tests/**
  - packages/kit-cli/src/**
---

# CLI Patterns (`apps/cli`, `@rocketflare/cli`, bin `rocketflare`)

A commander CLI that talks to the web API with a tenant API key. Dev: `pnpm cli <command>` from the
root (runs `tsx src/cli.ts` inside `apps/cli`); build: `pnpm --filter @rocketflare/cli build` → `dist/cli.js` (the `bin`).
The package is **private**; publishing it is an app decision (docs/DEPLOY.md).

## Shape

- `apps/cli/src/cli.ts` — `program` setup only: the app's `NAMES` (`CliNames`: command, env prefix,
  config dir, key prefix — every context carries them as `ctx.names`), version from `package-info.ts`, global options
  (`--server <url>`, `--json`), one `.command()` per file, one catch that prints a `CliError` once and
  sets `process.exitCode`. No business logic. It is the app's file: it hands the app's contracts
  (`@rocketflare/shared/contracts`) to `createContext`, so every command's context carries them
- `packages/kit-cli/src/commands/<name>.ts` — one file per command, **thin**: options → `api.ts` → output.
  Each is an exported function taking a `CommandContext` (`context.ts`: config store, `fetch`, `open`,
  output, `contracts` — all injectable) so tests run it in-process without spawning. A response
  that embeds a closed set (an agent key, a flag) is parsed with the schema read from
  `ctx.contracts` (typed with `KitContractsSlice<'agents'>`, say), never by importing a composer
  (`@rocketflare/shared/ai/agents`, `features`…) for the value: those are the app's
- `packages/kit-cli/src/api.ts` — the only `fetch` call site (`createApiClient`). Adds `Authorization: Bearer
  <key>`, parses every response with the matching `@rocketflare/shared/<module>` schema (errors with the shared
  envelope), throws `CliApiError` with the exit code for the status. Never hand-write a response type
  here; add the schema to `packages/shared` first
  `upload(target, { name, contentType, bytes }, { fields, schema })` is the direct upload: presign,
  `PUT` the bytes to the answered URL with ONLY its headers (never the API key — the URL is the
  credential), then confirm; a refused `PUT` is `CliApiError` `upload_refused`. There is no
  multipart call: a plugin's file goes to its own upload target
- **A command calls a route through its contract, never by its path.** The contract is
  `@rocketflare/shared/routes/<area>` (`defineRoute`: method, path template, query, body, response,
  status, errors); `callRoute(client, route, { params, query, body, contracts })` (`routes.ts`)
  fills the holes (`pathOf`, URI-encoded), sends it through the client and parses with the
  contract's response, resolved against `ctx.contracts` when it embeds the app's agents or flags.
  `routeLines` is the NDJSON read. A tolerant read passes a view DERIVED from the response
  (`getMeRoute.response.partial()`), never a schema of its own. No kit command holds a path
  literal under `/api` or `/auth`. A new command: the contract first, then the command, then the
  area's suite in `packages/kit-testkit/src/conformance/routes/<area>.ts`
- `packages/kit-cli/src/errors.ts` — `CliError { exitCode, hint }`, `NotLoggedInError`, the `EXIT_*` constants.
  Commands throw; they never print errors or call `process.exit()`
- `packages/kit-cli/src/config.ts` — `~/.rocketflare/config.json` (`ROCKETFLARE_CONFIG_DIR` relocates it; tests use a temp
  dir): directory `0700`, file `0600`, re-tightened on every write. Env overrides win over the file:
  `ROCKETFLARE_API_KEY`, `ROCKETFLARE_URL` (for CI — no browser); `ROCKETFLARE_DEBUG` enables debug lines
- `packages/kit-cli/src/auth.ts` — the browser handoff: loopback `http.Server` on the first free port in
  `127.0.0.1:8765–8770`, `open(<server>/auth/cli?redirect_uri=http://127.0.0.1:<port>/callback&state=<random>)`,
  (plus `&hostname=<os.hostname()>` so the server can name the key `cli:<hostname>`), the person
  confirms in the browser, receive `?key=&tenant_id=&tenant_name=&state=` once — a request with the
  wrong `state` gets a `400` and leaves the login waiting (an `?error=` query is handled defensively), answer a
  self-closing page, verify the key against `/api/me`, save, shut down. Five-minute timeout. Never
  log the key
- `packages/kit-cli/src/output.ts` — tables (`renderTable`), `formatJson`, pagination footer; `--json`
  switches the whole `Output` to JSON-only
- Never import from `apps/web`; only `@rocketflare/shared`, `commander`, `chalk`, `open`, `zod`, `node:*`

Feature flags are read-only here: `features list` shows the EFFECTIVE flags for the key's
organisation via `GET /api/features`. Administering one is a global-admin act and
`globalAdminMiddleware` resolves the session cookie only, so a tenant API key cannot reach
`/api/admin/*` — by design; do not widen that middleware to make a CLI command possible.

Evals: `feedback list` reads the thumbs queue (`GET /api/feedback`, admin+) and `evals promote
<id> --dataset <name>` fetches `GET /api/evals/export` (message id first, run id on a 404, `--run`
skips the first try) and APPENDS one `EvalCase` line to `apps/evals/datasets/<name>.jsonl`, found by
walking up from the cwd (`--dir` overrides). It is the one kit command that writes into the
repository, and what it writes is tenant data, so it warns and refuses without `--yes` or a
confirmed TTY prompt (tests inject `confirm`), and refuses a duplicate case id.

Agents: `agents list` (which agents can batch), `agents run <key> --input x.json` (one run)
or `--batch x.jsonl` (one run per line, sent to `POST /api/agents/runs/batch` in chunks of
`AGENT_RUN_BATCH_MAX`; every line that did not start is reported by number and the command exits 1
AFTER the rest have started; `--subject <unit id>:<name>:<id>` names the record one run is about,
refused with `--batch`), and `agents runs list [--batch <id>] [--parent <runId>] [--since <date>]
[--agent-version <n>] [--domain <id>] [--subject <type>[:<id>]]` (children are left out unless
`--parent`; `--domain` is the unit that owns the agent; `--subject` lists the runs about a record,
or about every record of a type). `agents inspect` prints the subject as `about <type> <id>`.
`agents list` also shows each agent's unit and `maxAutonomy`;
`agents inventory` (admin+) prints `GET /api/agents/inventory` (`unitInventoryResponseSchema`):
a row per agent and tool with its tier (and the organisation's autonomy limit), a row per public
function with the units that call it, then chat's and the agents' sets with the trifecta.
`agents inspect <runId>` prints `GET /runs/:id/timeline`
(`agentRunTimelineSchema`): versions, the run's unit when it is not `core`, spend vs budget,
children, every record by time. `agents audit export [--from] [--to] [--type] [--run] [--out
<file>]` streams the audit record (`GET /api/agents/audit/export`, admin+) as NDJSON, each line
checked against `@rocketflare/kit-contracts/ai/audit` and written as received (`--out` is `0600`); no
`{ end }` trailer, or an `{ error }` line, is exit 1, so a cut-short export never passes for a
complete one. `agents audit list [--limit]` is the newest events as a table (`--json`: the array).
`ApiClient.getLines` is the streaming read, `Output.line` the raw write that ignores `--json`.

Knowledge: `docs list [--status]`, `docs search <query> [--limit] [--document]`, `docs
ingest <file> [--title] [--source]` (a TEXT file only — `.txt`, `.md`, `.csv`… up to
`INGEST_TEXT_MAX_CHARS`, read locally and sent to `POST /api/ai/documents/ingest`, always
tenant-wide; anything else is refused before a request, because only the web upload converts a PDF)
and `docs retry <id>`. `facts review [--mine] [--kind]` lists the review items; `facts
confirm|reject|prefer <factId>` settles a fact. A possible match is listed but settled in the web
app, where both entities' facts are side by side. `feature_disabled` becomes "Knowledge facts are
not turned on for this organisation".

Groups are READ-only here: `groups list`, `groups members <id>` and `groups grants` (the
domain grants, `GET /api/domain-grants`). Creating or deleting a group, or granting one a role in a
domain, is a decision about who sees what, and the confirmation the web UI gives before a delete
narrows access has no honest one-line equivalent in a CLI.

## Output

- Human output goes to stdout via `chalk`; diagnostics and progress to stderr. `--json` on **every
  list/read command** prints the parsed response as JSON only (no colour, no extra lines) so it pipes
  into `jq`
- **Server text is inert in a terminal.** `renderTable` neutralises every cell and the logger every
  message; a command that prints free text runs each server value through `neutralise`. Colour goes
  in a column's `style` (or around already-neutralised text), never in `value`, because chalk's codes
  start with the same ESC. `--json` prints the server's bytes unchanged
- **Never print a full API key.** Show `rocketflare_ab12…` (prefix + 4) in `whoami`/`status`/`keys list`;
  `login` says where the key was stored, not what it is
- Errors: `reportError` (`packages/kit-cli/src/report.ts`), called by `cli.ts`'s one catch, writes
  one line `error: <message> (<code>)` on stderr (the code only when there is one), the hint under
  it. With `--json`, the envelope also goes to stdout: the server's `{ error, statusCode, code?,
  details? }` as sent, or one built from the error (`statusCode` only when a server answered), so
  `<bin> --json … | jq .code` reads why a command failed. A commander usage error (an unknown
  command, a bad option value) is commander's own: its message on stderr, no envelope

## Exit codes

The root's `pnpm cli` runs `pnpm --dir apps/cli exec tsx src/cli.ts`, which keeps the code (an
exec through pnpm's filter would report every failure as 1).

| Code | Constant | Meaning |
|---|---|---|
| 0 | `EXIT_OK` | success |
| 1 | `EXIT_ERROR` | API non-2xx other than 401/403, network failure, unexpected error. (Commander usage errors are not routed through `CliError`; `cli.ts` sets no `exitOverride`, so they take commander's default exit) |
| 2 | `EXIT_NOT_LOGGED_IN` | no key in config/env, or the server answered 401 (`hint`: run `rocketflare login`) |
| 3 | `EXIT_FORBIDDEN` | 403 — the key's role in the tenant does not allow the action |

`exitCodeForStatus(status)` in `api.ts` is the single mapping; `cli.ts` sets `process.exitCode`
from the thrown error, so tests assert the code without a process exit. `process.env` is legitimate
here (it is Node), but read it in `config.ts` only.

## Tests (`apps/cli/tests`)

Vitest, Node, no database (`.claude/rules/kit/testing.md`). Build a `CommandContext` with a fake `fetch`,
a no-op `open`, a memory `Output` (`createMemoryOutput`), the app's contracts (`testContext` defaults
them; pass wider ones to test a unit the app lacks) and a config store in a temp dir
(`ROCKETFLARE_CONFIG_DIR`); call the command function; assert the thrown `CliError.exitCode` and the parsed
`--json` output. Never touch the real `~/.rocketflare`.

## Plugins — `apps/cli/src/plugins/<id>/index.ts`

A plugin that ships commands exports a `CliPlugin` — `{ shared, register(program, action) }` — and
one line in `apps/cli/src/plugins/index.ts` adds it to `CLI_PLUGINS`. `cli.ts` loops over
`cliPlugins` and calls `register` once each, **after** every kit command, so `rocketflare --help`
lists them together and a plugin can never shadow `login`. An app domain's commands are the same
`CliPlugin` shape in `apps/cli/src/<id>/index.ts`, listed in `apps/cli/src/app.ts` (`APP_COMMANDS`),
and follow every rule below with `@rocketflare/shared/<id>` as the contract.

- **The top-level command name is the plugin's id** (`rocketflare example-feature …`), which is what
  keeps two installed plugins from claiming the same word. Sub-commands below it are the plugin's
  own (`ping`, `notes list`)
- **It registers with the host's `action()` wrapper**, so it inherits one context, one error printer
  and the same exit codes (0 · 1 · 2 · 3). It throws `CliError`; it never prints an error, never
  calls `process.exit`, and never reads `process.env` outside `config.ts`
- **It owns no second copy of the contract**: it calls the plugin's own routes through
  `requireClient(ctx).request(...)` and parses with the same `@rocketflare/shared/plugins/<id>`
  schema the server validated with. `example-feature ping` POSTs the route that enqueues rather than
  building an envelope, so producer validation and the `JOBS_QUEUE` binding stay on the server
- `--json` on every list, key prefixes only, chalk to stdout and diagnostics to stderr — the rules
  above apply unchanged. The two shipped examples are
  `apps/cli/src/plugins/example-feature/index.ts`: `example-feature ping` (a write) and
  `example-feature notes list` (the read-list shape with pagination)
