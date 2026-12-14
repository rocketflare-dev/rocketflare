# Rocketflare

The kit for agentic business applications: one multi-tenant app holding every process as a domain,
with agents acting on its records under each user's permissions. A **pnpm workspace**: Hono API +
React UI in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), private zod contracts
(`packages/shared`). `AGENTS.md` symlinks to `CLAUDE.md`, which imports this file.

> **How it works**: `docs/CONCEPTS.md` — one section per subsystem with its known gaps. **Check it
> before assuming a capability exists; update it when you change one** — in an app, record the app's
> own in `docs/app/CONCEPTS.md` (the kit's documents are replaced whole on upgrade).
> **Setup**: asked for setup help → run `/rf-setup` (it drives `packages/kit-tools/bin/bootstrap.sh --no-dev`, then
> starts the server): show each `✔ n/10` line, stop on failure. By hand: `SETUP.md` Part 1.
> **Starting a new app?** `/rf-start`: detach, setup, the design conversation (`/rf-design`, writes
> `docs/design/`), then the rename. Settle nothing about the app's design before it asks.
> **Fresh copy?** `/rf-adapt <slug>`, then `docs/ADAPTING.md`. `/rf-start`, `/rf-design`, `/rf-setup`,
> `/rf-adapt`, `/rf-preflight`, `/rf-how-do-i`,
> `/rf-upgrade`, `/rf-traces`, `/rf-evals`, `/rf-agent-replay`, `/rf-agent-docs`, `/rf-mcp` and `/rf-plugin`
> you may run yourself; **`/rf-security` only when asked** (a security audit spends agent calls, about
> $35–200+; agree the mode and budget first, `docs/SECURITY-AUDIT.md`); **`/rf-provision` is
> user-invoked only** (it creates paid resources and prompts for tokens on a TTY) — asked to deploy,
> tell the user to run `/rf-provision`.
> **Plugins** (`docs/CONCEPTS.md` §16): a plugin is a git repository copied in, wired through six
> barrels — `pnpm plugin add|upgrade|remove|list|check`, driven by `/rf-plugin`, which always shows the
> plan before `--apply`. `pnpm plugin list --available` lists what is published: check it before building. `defaultPlugins` in
> `.rocketflare.json` is what a fresh clone installs (bootstrap step `6/10 plugins`; kit: `[]`).
> **Domain or plugin?** (`docs/CONCEPTS.md` §20) A **domain** holds this app's own concepts and logic
> (`apps/web/src/<id>/`, `defineDomain`, listed by hand in `src/app.ts` and its twins); a **plugin**
> is a reusable capability that works across domains and across apps. A new process is a domain, not
> a new copy; an app-owned plugin stays one unless moved (`docs/CONCEPTS.md` §20). Both are **units**:
> same slots and namespaces, one boundary check (`packages/kit-tools/src/plugins/internal/units.mjs`). Another domain is reached
> through its `public.ts` (a page, through its `ui/public.ts`) along a `dependsOn` edge, or by its
> event; its tables only with a warning.
> `example-hr` / `example-sales` are the examples (fresh copies only).
> **The kit and the app** (`docs/CONCEPTS.md` §13): the `packages/kit-*` packages are the kit's
> code (`pnpm kit:verify` lists the files an app edited); everything else is the app's scaffold.
> `/rf-upgrade` takes a later 1.x release (`pnpm kit:upgrade`: a plan, then `--apply`; it merges
> package files three ways and marks a conflict to resolve, merges scaffold the app changed or
> offers the kit's change as a suggestion; its plan lists first the hooks, workflows and scripts
> it writes, which run on their own: read them before
> `--apply`). A 0.x app does not upgrade to 1.0: it replants (§13.8). **In the kit repository only** (`.rocketflare.json`
> `app` is null): a behaviour change adds a porting-note fragment, `docs/upgrades/unreleased/<slug>.md`,
> in the same commit — `kit.yml` fails without one — and `pnpm kit:release <version>` cuts the release. **In an
> app** neither exists (the rename removes them): never write a kit porting note; release by bumping
> the root `package.json` version and tagging it, and keep your own `CHANGELOG.md`.

## Stack

- **Runtime**: one Cloudflare Worker (`nodejs_compat`, `src/worker.ts`) serves the Hono API and the
  React UI (Vite with `@cloudflare/vite-plugin`: the Worker runs inside it, dev and build). Node 26,
  pnpm 10, Biome 2
- **DB**: Postgres 17 + pgvector, Docker locally. `DATABASE_DRIVER` picks the Neon serverless
  driver (`neon`) or `postgres.js` via Hyperdrive (`postgres`); `openDatabase(env, schema)`, one
  client per request; raw results only through `rows()`/`affected()`
- **AI**: one model seam, kit-ai's `models/internal/resolve.ts` (`agent_models` → tenant
  `ai_configs` → platform key → Workers AI, zero key → 503); chat streamed as **AG-UI**; agents on
  `AGENT_RUN_WORKFLOW`; tracing always also to `ai_spans` (an app's own vendor joins in
  `src/kit.ts`, CONCEPTS §9); evals in `apps/evals` (`pnpm eval`, never in the gate)
- **MCP**: `/mcp`, OAuth only (the app is its own authorization server); dark unless
  `FEATURES_ENABLED` names `mcp`. A feature reaches MCP as a TOOL (`.claude/rules/kit/tools.md`),
  never a route
- **Analytics**: not core, the opt-in `analytics` plugin (`/rf-plugin add analytics`)
- **Tests**: vitest (Postgres :5433, a database per checkout; the suite under `postgres`, then
  `driver` under `neon` through the local proxy). The app's tests live in `apps/*/tests/`; a kit
  package's in `packages/<id>/tests/<project>/`, never in an app's gate (an edited one's
  neither), run over the test kit's fixture app when asked (`pnpm test --kit <folder>|all`; CONCEPTS §13.6)

## Commands (from the workspace root)

```bash
pnpm bootstrap · pnpm preflight  # first run in one go (--offline/--online: DEV_WORKERS_AI in .dev.vars) / read-only check
pnpm dev:db:up [--neon|--postgres] && pnpm db:migrate  # Postgres on the first free port from :5432 → DATABASE_URL; role → migrations → grants
pnpm seed [--demo] && pnpm dev  # tenant/users/key (+ populated workspace); vite :3000 with the Worker inside (strict port)
pnpm dev:stop · pnpm dev:status · pnpm dev:db:status  # kill this repo's dev tree / port holders / every dev database
pnpm cli login --server http://localhost:3000  # browser → ~/.rocketflare/config.json, then whoami
pnpm gate [step…] · pnpm gate --list [--json]  # THE gate: verify → lint → typecheck → test → build (CI's one job)
pnpm gate --changed[=<ref>]  # local commits: each step over what the branch changed; full gate before a push
pnpm test  # every package; starts the test DB + Neon proxy; suite under postgres, then driver under neon
pnpm test api|ui|config|driver [file…]  # the inner loop: one suite (shared + isolated projects), DB expected up
pnpm test --failed · pnpm gate --failed  # re-run only the test files the last full run left failing
pnpm test --kit <folder>[,…]|all [suite…] [file…]  # kit packages' own tests over this app (never the gate's in an app)
TEST_DATABASE_BRANCH=gate-… pnpm test  # a sandbox gate: no Docker, the whole suite on a Neon gate branch (CONCEPTS §4)
pnpm eval [suite] [--model x] [--compare] · pnpm eval:baseline · pnpm eval:view  # real-model evals (docs/EVALS.md)
pnpm web agent:replay <agent> --tenant <slug> [--candidate f] [--live]  # today's agent code over past runs, read-only
pnpm security:sandbox build|verify|test --run <dir>|down  # the /rf-security sandbox (Docker); the audit drives it
pnpm web <script>  # any apps/web script (test:api, db:check…)
pnpm db:generate · pnpm db:studio · pnpm run deploy[:staging] · pnpm provision all  # (or one phase: --help)
pnpm startup [--cloud] [-n N]  # Worker startup of dist/api: local profiles by unit / real uploads to a throwaway Worker, median + max (CONCEPTS §10)
pnpm kit:verify [--json] [--strict]  # package files vs packages/kit-tools/release.json: lists edited files; 0 clean or reported, 1 conflict markers (or differs under --strict), 2 cannot verify
pnpm kit:upgrade [--to X.Y.Z] [--apply]  # a later 1.x release: plan, then apply (a conflict written with its markers); report in .upgrade/<v>/ (/rf-upgrade)
pnpm examples · pnpm examples remove <id…>|--all [--apply]  # list the kit's examples; remove them (plan, then --apply)
```

`wrangler` lives in `apps/web`: `pnpm --filter @rocketflare/web exec wrangler …`, never at the root. No
`RESEND_API_KEY` (or, under `EMAIL_SENDER=cloudflare`, no `EMAIL` binding) → magic-link URLs are logged; no AI key → chat 503, and an agent run fails at its first model call (a model-free one runs); zero creds locally.

## Architecture: where code goes

```
apps/web/src/<domain>/   the app's own concepts and logic: an app domain (defineDomain; §20), listed
                         in src/app.ts and its twins; example-hr/, example-sales/ are the examples
apps/web/src/plugins/    the plugin seam: barrels and each plugin's scaffold (KIT.md beside it)
apps/web/src/api/        index.ts (middleware order, mounts) · routes/ (the kit's thin routes) ·
                         services/agents/ (the app's agent list and example agents)
apps/web/src/ui/         the React app: App.tsx, kit.ts (createKitUi), nav.ts, pages/, theme.css
apps/web/src/kit.ts      the app's assembly: config, platform, units, roles
apps/web/src/config.ts   the app's typed vars (appConfig), composed with the packages' slices
apps/cli/src/            the CLI assembly (cli.ts), domains' commands (app.ts), plugins' (plugins/)
apps/evals/              the app's eval suites, datasets and baselines (docs/EVALS.md)
packages/shared/src/     the app's contracts: each domain's under <domain>/ (KIT.md beside it)
packages/kit-*/          the kit's code; each README.md says what it holds and where things go
scripts/                 kit repository only (deleted by the rename)
```

**`packages/kit-*`.** One package per capability, no build: `@rocketflare/kit-<name>/<subpath>` →
`./src/<subpath>.ts(x)` through each `package.json`'s `exports`. A module's path says its tier: listed
in `exports` is public, under an `internal/` folder is for other kit packages only, not listed is
private. An app, a domain or a plugin imports public subpaths only. A package imports only packages
earlier in the order contracts, core, ai, agents, mcp, platform-cloudflare, ui, sdk, cli, tools,
testkit, evals.

**Contracts.** `packages/kit-contracts` and `packages/shared` import only `zod`, siblings, type-only
`@casl/ability`, and `@ag-ui/core` (pinned, zod-only, no platform APIs) in kit-contracts'
`src/ai/agui.ts` alone — the AG-UI wire format is validated by the protocol's own schemas on both
sides, which a mirror cannot give. A fifth dependency needs the same written justification, and
`packages/kit-testkit/checks/config/shared-imports.test.ts` enforces the list.

## Config

`[vars]` in both tomls, one schema: each var is documented beside its schema in its package's
`src/config.ts` (CONCEPTS §10, "Config"). Read config through `c.get('config')` / `loadConfig(env)`,
never `c.env` or `process.env`. `APP_ENV` is the environment discriminator. `DATABASE_DRIVER`
missing means `postgres`. `FEATURES_ENABLED` is fail-closed: an `environmentGated` flag not named
there is off in this deployment, whatever its rollout.

Rules auto-load by path: the kit's in `.claude/rules/kit/`, the app's in `.claude/rules/app/`.
Runbooks: `docs/DEPLOY.md` · `docs/RLS.md` · `docs/SECURITY-AUDIT.md`.

## Guidance: the kit's and the app's

The kit's (this file, every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills, the kit's documents)
describe the kit as shipped, parts the app removed included; `kit:upgrade` replaces each while the
app has not changed it, merges a changed one three ways, and offers the kit's change as a suggestion
where that merge conflicts. The app's (every `CLAUDE.md` below its `@KIT.md` line,
`.claude/rules/app/`, its own skills, `docs/app/`) are never touched. Put the app's conventions,
corrections and removals ("this app has no knowledge base") in its own files (CONCEPTS §13.9).

## Changing the core

**The kit packages (`packages/kit-*`) are the kit's code;** everything else is the app's scaffold:
edit it directly. To change kit behaviour (CONCEPTS §13.3), prefer the public API: a domain's or a
plugin's slots, `@rocketflare/kit-sdk`, the packages' public subpaths, config, the role matrix,
theme tokens, or the scaffold that calls them. When none carries the change, edit the package file
directly (allowed and supported, though not preferred): no record is needed, `pnpm kit:verify`
lists it, and `pnpm kit:upgrade` merges the kit's later changes into it (a conflict is written
into the file with git's markers, resolved in the upgrade; `kit:verify` fails until it is). Then run `pnpm test --kit <folder>` (the gate never runs a
kit package's tests), judge each failure as the change you meant or a bug, and pin the edit in the
app's own tests. Tell the user what you changed and why; a kit bug or a missing seam is worth an issue or a pull
request to the kit.
The guard (CONCEPTS §13.5) notes the first edit to a package file, never refusing it, and pauses
the first edit to kit scaffold it steers (the Worker entry, `api/index.ts`, the kit's routes and
guidance…) once with the seam that fits; the retry goes through. It refuses generated
files: run the command it names. Run `pnpm design:lint` on UI work: new UI clears its bans. In an
app a ban is a warning (exit 0) and an existing style the app chose stays unless the user wants it changed.

## Non-Negotiables

- **Gate**: `pnpm gate` (verify → lint → typecheck → test → build) passes before every commit — the same
  command a copy's CI job runs. It is the judge: a check run any gentler (Biome without
  `--error-on-warnings`, one package's typecheck) passes what it fails
- **Driver seam**: app code is driver-agnostic; `packages/kit-core/src/db/client.ts` is the only
  place `postgres` and `neon` differ, the guard in `driver-results.test.ts` bans the rest, and
  the driver kit check (`packages/kit-testkit/checks/driver/`) proves it under both drivers where
  the app runs both, and is never skipped per driver (`packages/kit-core/README.md`)
- **Tenant isolation**: every domain query filters by `tenantId` from the auth context; every tenant
  table calls `tenantIsolation()` (RLS inert; `rls-coverage.test.ts` enforces), a plugin's tables
  included — and a plugin adding a query surface of its own (the analytics plugin's cubes) owns the
  test that proves it scopes, because the kit cannot
- **Contracts first**: zod schema in `packages/kit-contracts/src/` (the kit's) or `packages/shared/src/`
  (the app's) → route `validate()` → UI/CLI parse the same
  schema; errors are `{ error, statusCode, code?, details? }`
- **shared is private** — never publish it; never import `apps/web` from `packages/shared` or `apps/cli`
- **Routes enqueue, never run**: long work → `JOBS_QUEUE` or `AGENT_RUN_WORKFLOW`; side effects in
  `waitUntil`; concurrency is a DB claim row, never a `Map`; SSE routes use `streamDatabase(c)`
- **Two tomls, one shape**: bindings, class names, `compatibility_*`, `[limits]`, crons identical in
  `apps/web/wrangler{,.staging}.toml`; account-scoped names differ (parity test)
- **Secrets** never in a toml, git or a response (`hasCredential`); `.dev.vars` comments hold no other
  credentials; the CLI never prints a full key; `gitleaks` in CI
- **No `process.env` / Node-only APIs in `apps/web/src/` or a package's `src/`** (the server
  `packages/kit-*`, every `packages/plugin-*`; `pg`, `ws`, `node:fs`…);
  `packages/kit-testkit/checks/config/node-apis.test.ts` holds it (a type check cannot: pino's and undici's
  types pull in `@types/node`). A plugin's Node-only script goes in `packages/plugin-<id>/scripts/`,
  which its tsconfig (`src/**`) does not typecheck
- **Release = root version**: git tag == root `package.json` `version` (ships web + cli)
- **Docs in sync**: a behaviour change updates the docs that describe it in the same PR — in the kit
  CONCEPTS / SETUP / DEPLOY / `KIT.md` / rules, in an app its own (`docs/app/`, its `CLAUDE.md`
  files, `.claude/rules/app/`);
  **in the kit repository** it also adds a fragment, `docs/upgrades/unreleased/<slug>.md` — copies absorb
  changes by reading those notes, so a change with no note never reaches them (`kit.yml` and the
  tag gate enforce it). An app writes no porting note
- **A plugin composes, it never redefines**: it namespaces everything with its id (tables
  prefixed from it — `example-feature` → `example_*`, and `plugin check` fails a collision — job
  types `<id>.x`, query-key roots `<id>:…`, `/api/<id>`, CUSTOM events `<id>.` — **never `kit.`**),
  reaches core only through the six barrels, its package's `exports` and the DECLARED import
  entries (kit-sdk's, `@testkit/*`, its own `@/host/<id>/*` — `docs/plugin-api.md`), and ships
  no migration and no toml edit — the host generates the DDL; its bindings go in BOTH tomls
- **Released history is never rewritten**: an adopted copy pins a kit commit in `.rocketflare.json`;
  a force-push to a released tag orphans every copy that came from it
