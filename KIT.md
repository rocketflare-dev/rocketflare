# Rocketflare

The kit for agentic business applications: one multi-tenant app holding every process as a domain,
with agents acting on its records under each user's permissions (`docs/POSITIONING.md`). A **pnpm
workspace**: Hono API + React UI in one Cloudflare Worker (`apps/web`), a CLI (`apps/cli`), private
zod contracts (`packages/shared`). `AGENTS.md` symlinks to `CLAUDE.md`, which imports this file.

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
> plan before `--apply`. `pnpm plugin list --available` lists what is published: check it before building. It imports the host only through the DECLARED entries (`docs/plugin-api.md`,
> generated and diff-checked) and receives everything else as injected context. `defaultPlugins` in
> `.rocketflare.json` is what a fresh clone installs (bootstrap step `6/10 plugins`; kit: `[]`).
> **Domain or plugin?** (`docs/CONCEPTS.md` §20) A **domain** holds this app's own concepts and logic
> (`apps/web/src/<id>/`, `defineDomain`, listed by hand in `src/app.ts` and its twins); a **plugin**
> is a reusable capability that works across domains and across apps. A new process is a domain, not
> a new copy; an app-owned plugin stays one unless moved (`docs/CONCEPTS.md` §20). Both are **units**:
> same slots and namespaces, one boundary check (`packages/kit-tools/src/plugins/internal/units.mjs`). Another domain is reached
> through its `public.ts` along a `dependsOn` edge, or by its event; its tables only with a warning.
> `example-hr` / `example-sales` are the examples (fresh copies only).
> **The kit and the app** (`docs/CONCEPTS.md` §13): the `packages/kit-*` packages are sealed (the
> same bytes in every app, checked by `pnpm kit:verify`, replaced whole on upgrade); everything else
> is the app's scaffold. `/rf-upgrade` takes a later 1.x release (`pnpm kit:upgrade`: a plan, then
> `--apply`; it never merges; its plan lists first the hooks, workflows and scripts it replaces,
> which run on their own: read them before `--apply`). A 0.x app does not upgrade to 1.0: it replants (not shipped yet,
> §13.8). **In the kit repository only** (`.rocketflare.json`
> `app` is null): a behaviour change adds a porting-note fragment, `docs/upgrades/unreleased/<slug>.md`,
> in the same commit — `kit.yml` fails without one — and `pnpm kit:release <version>` cuts the release. **In an
> app** neither exists (the rename removes them): never write a kit porting note; release by bumping
> the root `package.json` version and tagging it, and keep your own `CHANGELOG.md`.

## Stack

- **Runtime**: Cloudflare Workers (`nodejs_compat`); one Worker exports `fetch`+`queue`+`scheduled`
  + DO/Workflow classes (`src/worker.ts`). Node 26, pnpm 10
- **API**: Hono 4, zod contracts from `@rocketflare/shared`, CASL. **DB**: Postgres 17 + pgvector —
  Docker locally; deployed, `DATABASE_DRIVER` picks Drizzle over the Neon serverless driver
  (`neon`, HTTP + a WS pool for transactions — the kit's tomls) or `postgres.js` via Hyperdrive
  (`postgres`, any Postgres — a missing var, and local/`.dev.vars`); `openDatabase(env, schema)`, 1 client/request;
  raw results only through `rows()`/`affected()`
- **Auth**: openid-client (Google, Microsoft, any OIDC issuer — jose-verified `id_token`, off by default) + magic link + dev-login; `__Host-session`; API keys; KV rate limit
- **Async / realtime**: Queues (`JOBS_QUEUE`), `NotificationsHub` DO `/ws`, R2 (`FILES`), cron, Workflows
- **AI**: kit-ai's `models/internal/resolve.ts` (`agent_models` → tenant `ai_configs` → platform key → Workers AI via
  `[ai]`, zero key → 503); Anthropic / OpenAI-compatible / Workers AI chat streamed as **AG-UI**
  (`@ag-ui/core` pinned; SSE or protobuf; `POST /api/agui/run` is the protocol endpoint), chat calls
  the knowledge tools, agents on `AGENT_RUN_WORKFLOW` (projected to AG-UI on read) with typed
  decisions (`ctx.decide`: TypeSafe's Jev as the `decisions` scope, else the chat model),
  Workers AI → pgvector (uploads: R2 → `AI.toMarkdown` → pgvector), OTLP tracing (GenAI
  spans → Langfuse/Phoenix/any backend, always also `ai_spans` → `rocketflare traces`; an app's
  own vendor joins in `src/kit.ts`: `platform.telemetry` for spans and logs, `openDatabase`'s
  `instrument` for SQL, CONCEPTS §9 "The app's own telemetry"); evals
  (`apps/evals`, vitest-evals on vitest 4, `pnpm eval`, never in the gate) + thumbs feedback →
  `rocketflare evals promote`
- **MCP**: core server at `/mcp` and `/mcp/t/<slug>` (`packages/kit-mcp`); OAuth only,
  the app is its own authorization server (no API keys, no cookies); dark unless `FEATURES_ENABLED`
  names `mcp`. A feature reaches MCP as a TOOL (`.claude/rules/kit/tools.md`), never a route (`/rf-mcp`)
- **Analytics**: not core — the opt-in `analytics` PLUGIN (`/rf-plugin add analytics`; the
  bootstrap skips it): drizzle-cube at `/cubejs-api`, its cube tools through `tools` (so MCP too),
  `:15`-cron fact tables, dashboards
- **UI**: React 19 + Vite, DaisyUI 5 / Tailwind v4, React Router 7, TanStack Query 5; served as `ASSETS`
- **CLI**: commander + chalk + open; `tsx` in dev, esbuild → `dist/cli.js` (bin `rocketflare`)
- **Tests**: vitest projects `api` · `api-isolated` · `api-fixtures` · `driver` · `ui` · `ui-isolated` ·
  `config` · `config-isolated` (Postgres :5433, a database per checkout; the suite under
  `postgres`, then `driver`, the driver seam's conformance suite, under `neon` through the local
  proxy); cli; the eval kit's unit tests. The app's tests live in `apps/*/tests/`; a kit package's
  in `packages/<id>/tests/<project>/`, collected in the kit always and in an app only for a package
  it patches or ejects (`TEST_SEALED_PACKAGES=<id>|all` adds one for a run; CONCEPTS §13.6). The
  kit's own `kit-only` + `kit-only-ui` (`apps/web/tests/kit-only/`) are deleted by the rename.
  Evals are `pnpm eval`, outside the gate
- **Lint**: Biome 2 at the root (single quotes, `asNeeded` semicolons, 100 cols)

## Commands (from the workspace root)

```bash
pnpm bootstrap · pnpm preflight  # first run in one go (--offline/--online: DEV_WORKERS_AI in .dev.vars) / read-only check
pnpm dev:db:up && pnpm db:migrate  # Postgres on the first free port from :5432 → DATABASE_URL; role → migrations → grants
pnpm seed [--demo] && pnpm dev  # tenant/users/key (+ populated workspace); wrangler :3001 + vite :3000 (strict ports)
pnpm dev:stop · pnpm dev:status · pnpm dev:db:status  # kill this repo's dev tree / port holders / every dev database
pnpm cli login --server http://localhost:3001  # browser → ~/.rocketflare/config.json, then whoami
pnpm gate [step…] · pnpm gate --list [--json]  # THE gate: verify → lint → typecheck → test → build (CI's one job)
pnpm gate --changed[=<ref>]  # local commits: each step over what the branch changed; full gate before a push
pnpm test  # every package; starts the test DB + Neon proxy; suite under postgres, then driver under neon
pnpm test api|ui|config|driver [file…]  # the inner loop: one suite (shared + isolated projects), DB expected up
TEST_DATABASE_BRANCH=gate-… pnpm test  # a sandbox gate: no Docker, the whole suite on a Neon gate branch (CONCEPTS §4)
pnpm dev:db:up --neon|--postgres  # local dev on either driver
pnpm eval [suite] [--model x] [--compare] · pnpm eval:baseline · pnpm eval:view  # real-model evals (docs/EVALS.md)
pnpm web agent:replay <agent> --tenant <slug> [--candidate f] [--live]  # today's agent code over past runs, read-only
pnpm security:sandbox build|verify|test --run <dir>|down  # the /rf-security sandbox (Docker); the audit drives it
pnpm lint · pnpm typecheck · pnpm build  # workspace-wide
pnpm web <script>  # any apps/web script (test:api, db:check…)
pnpm db:generate · pnpm db:studio · pnpm run deploy[:staging] · pnpm provision all  # (or one phase: --help)
pnpm kit:verify [--json] [--strict]  # package files vs packages/kit-tools/release.json: lists edited and held files; 0 clean or reported, 1 differs under --strict, 2 cannot verify
pnpm kit:own [<piece> copy-out|patch|eject|release] [--apply]  # take a kit piece as the app's, or give it back (CONCEPTS §13.3)
pnpm kit:upgrade [--to X.Y.Z] [--apply]  # a later 1.x release: plan, then apply; report in .upgrade/<v>/ (/rf-upgrade)
pnpm examples · pnpm examples remove <id…>|--all [--apply]  # list the kit's examples; remove them (plan, then --apply)
```

`wrangler` lives in `apps/web`: `pnpm --filter @rocketflare/web exec wrangler …`, never at the root. No
`RESEND_API_KEY` (or, under `EMAIL_SENDER=cloudflare`, no `EMAIL` binding) → magic-link URLs are logged; no AI key → chat 503, and an agent run fails at its first model call (a model-free one runs); zero creds locally.

## Architecture

```
apps/web/          @rocketflare/web, the app's scaffold — wrangler*.toml, worker-configuration.d.ts,
│                  .dev.vars(.example), .env.test, drizzle.config.ts, migrations/, tests/,
│                  scripts/ (the app's own: seed, agent replay, roles table, tool egress)
│  src/worker.ts   export default { fetch, queue, scheduled }; class NotificationsHub, AgentRunWorkflow
│  src/kit.ts      the app's assembly: kit.config(env), kit.platform(env, config), its units and roles
│  src/config.ts   the app's config: every package's slice + its own appConfig + units' vars → loadConfig
│  src/env.ts      AppBindings (Cloudflare.Env + HYPERDRIVE?), registered as the kit's RegisteredBindings
│  src/api/        index.ts (Hono app, middleware order, mounts, ASSETS catch-all) · routes/ (thin) ·
│                  services/agents/ (the agent registry and the example agents)
│  src/db/schema/  the schema barrel (every package's slice, plugins', domains') and relations()
│  src/ui/         the React app: App.tsx, kit.ts (createKitUi), nav.ts, pages/, brand/, theme.css
│  src/app.ts      the app's own domains (+ app-ui.ts, app-schema.ts)
│  src/<domain>/   an app domain: index.ts (defineDomain), server/, ui/, db/, public.ts — e.g.
│                  example-hr/, example-sales/ (§20); src/units/ merges plugins + domains
│  src/plugins/    the plugin seam: api/ (what a plugin imports), the server/ui/schema/worker-exports
│                  barrels (one line per installed plugin), each plugin's tree (`example-feature/`
│                  vendored as the reference one; `analytics/` once you opt in to it)
apps/cli/          @rocketflare/cli — src/cli.ts (assembles kit-cli's commands), app.ts (domains'
                   commands), plugins/ (CLI_PLUGINS barrel + each plugin's commands)
apps/evals/        @rocketflare/evals — the app's eval suites/, datasets/*.jsonl, baselines/ over
                   apps/web in-process; `pnpm eval` only, never the gate (docs/EVALS.md)
packages/kit-*/    the kit's code, sealed: each package's README.md says what it holds and where things go
│  kit-contracts   zod contracts for every kit route, record, event and job; the registry builders
│  kit-core        the server foundation: db, http, identity, org, permissions, jobs, files, events…
│  kit-ai          models, prompts, decisions, the tool loop, spend, knowledge, chat
│  kit-agents      durable agent runs: runtime, runs, asks, budgets, governance, traces and evals
│  kit-mcp         the MCP server and its OAuth authorisation server
│  kit-platform-cloudflare  the Platform on Cloudflare: one adapter per binding, the Workflow and DO
│  kit-ui          React: components, hooks, the API and stream clients, navigation, the stylesheet
│  kit-sdk         what a domain or a plugin is handed: the context family, the plugin slot types
│  kit-cli         the CLI framework and the generic commands, as factories
│  kit-tools       every command (bin/<name>.mjs): bootstrap, gate, test, migrate, rename, guard,
│                  verify, own, upgrade, plugin, examples, provision…; release.json, the manifest
│  kit-testkit     the test kit (`@testkit/*`): integration and unit harnesses, public fixtures
│  kit-evals       the eval kit: targets, judges, scoring
packages/shared/   @rocketflare/shared — the app's contracts: units.ts, app.ts, contracts.ts, each domain's
                   and plugin's contracts, and a stub per public kit-contracts module (CLAUDE.md)
patches/           an app's recorded patches over sealed packages (`kit:own <package> patch --save`)
.rocketflare.json  the kit release, the app's names, ownership, overrides, surfaces, guidance owners
.rocketflare.lock.json  in an app: what it was born with; written by rename, kit:own, kit:upgrade
scripts/           kit repository only (deleted by the rename): release, ledger, manifest and
                   boundary checks, codemods, nudge hooks, the 0.x refuser
docs/upgrades/     one porting note per kit release (+ unreleased/ fragments, kit repo only) — CHANGELOG.md is the index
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
`apps/web/tests/config/shared-imports.test.ts` enforces the list.

**`apps/cli`.** `login` opens `GET /auth/cli?redirect_uri=http://127.0.0.1:<port>/callback`; the server
mints a tenant API key `cli:<host>` → `?key=&tenant_id=&tenant_name=`; stored `0600` in
`~/.rocketflare/config.json` (`ROCKETFLARE_API_KEY`/`ROCKETFLARE_URL` for CI). Also `logout|whoami|status|config`,
`members|keys|activity list --json`, `agents run <key> --input|--batch`, `agents inspect <runId>` (the run timeline), `agents inventory` (tiers, egress, trifecta), `agents audit export|list` (the audit record, admin+), `docs list|search|ingest|retry`, `facts review|confirm|reject|prefer` (`.claude/rules/kit/cli.md`)

## Config model

`[vars]` in both tomls, read via `loadConfig(env)` — each kit package's slice (`packages/kit-*/src/config.ts`)
composed in `src/config.ts`, where an app's own typed vars go (`appConfig`): `APP_ENV` (`development|staging|production`) ·
`APP_SLUG` (the app's machine name, default `src/brand.ts` `slug`, no kit default: the jobs queue
`<slug>-jobs` and the API-key prefix `<snake>_`; `APP_NAME`/`EMAIL_FROM` default from `BRAND.name`) ·
`APP_NAME` / `APP_TAGLINE` / `LOGIN_PANEL_ART` (`rocket|type|none`) / `APP_LOGO_URL` / `APP_FAVICON_URL`
(branding, served by `GET /api/health`; unset = the bundled fallback, CONCEPTS §7) ·
`NO_INDEX` (`true|false`: `X-Robots-Tag: noindex, nofollow` on Worker responses; staging `true`) ·
`TENANCY_MODE` (`multi|single` — same schema; single auto-joins the one tenant) ·
`SIGNUP_MODE` (`open|invite_only|approval`; `BOOTSTRAP_ADMIN_EMAILS` seeds the first admin) ·
`ALLOWED_EMAIL_DOMAINS` (comma list, exact domains that may sign in or be invited; unset = all) ·
`TENANT_SCOPE_MODE` (`off|enforce`, `docs/RLS.md`) · `DEV_COOKIE_SCOPE` (`port|host`, development on http
only; `port` names the session cookie `dev-session-<port>`, not Secure) · `EMAIL_SENDER` (`resend|cloudflare`; missing =
`resend`; `cloudflare` sends through the app's `[[send_email]]` binding, no fallback — `docs/DEPLOY.md` § Email sender) · `DATABASE_DRIVER` (`neon|postgres`; missing =
`postgres`, `neon` needs the `DATABASE_URL` secret; `.dev.vars` overrides locally, with `NEON_LOCAL_PROXY`) · `AGENT_MAX_OUTPUT_TOKENS` · `AGENT_MAX_TURNS` ·
`AGENT_MAX_ACTIVE_RUNS_PER_TENANT` (50; 429 above) ·
`MAX_OWNED_TENANTS_PER_USER` (10) · `INVITATION_EMAILS_PER_USER_PER_DAY` (500) ·
`INVITATION_EMAILS_PER_TENANT_PER_DAY` (1000) (optional, undeclared = these defaults) · `AGENT_RUN_MAX_TOKENS` / `AGENT_RUN_MAX_COST_USD` /
`AGENT_TENANT_DAILY_COST_USD` (budgets, unset = no cap; `meta.budget` overrides per agent; the
chain run → agent → domain → tenant, tenant admins may only lower agent/domain caps) ·
`CHAT_TENANT_DAILY_COST_USD` / `CHAT_USER_DAILY_COST_USD` (the kit chat per tenant / per person, unset = no cap) ·
`KNOWLEDGE_TENANT_DAILY_COST_USD` (unset = no cap; pauses fact extraction and contextual prefixes only, never indexing or search) ·
`AGENT_TRANSCRIPT_RETENTION_DAYS` (30 — days a settled run keeps its tool-loop journal, `agent_run_turns`) ·
`AGENT_AUDIT_RETENTION_DAYS` (190 — the audit record, `audit_events`) · `AGENT_AUDIT_FULL_ARGS` (`true` keeps tool arguments in it, else digests) ·
`RERANK_MIN_SCORE` (drop reranked hits below it; unset = off) · `RERANK_CANDIDATES` (chunks reranked, 20) ·
`CHAT_KNOWLEDGE_TOOLS` (`true|false` — chat may call the knowledge tools) ·
`CHAT_HISTORY_MAX_CHARS` (history a turn replays; older turns are summarised by `chat.compact`) ·
`AI_IMAGE_MAX_BYTES` / `AI_IMAGE_MAX_TOTAL_BYTES` (decoded bytes one image / all of a call's may hold, 5 MB / 20 MB) ·
`FEATURES_ENABLED` (comma-separated feature keys this deployment ships at all; fail-closed,
consulted only for a flag marked `environmentGated`; the rollout state itself lives in Postgres) ·
`OIDC_ISSUER`/`OIDC_CLIENT_ID`/`OIDC_LABEL`/`OIDC_SCOPES`/`AUTH_OIDC_ONLY`/`OIDC_TRUST_EMAIL`
(optional SSO through any OIDC issuer, declared only when used — `SETUP.md` 2.3b; secret
`OIDC_CLIENT_SECRET`) · `OIDC_MANAGED_TENANCY` +
`OIDC_ORGS_CLAIM`/`OIDC_ROLE_MAP`/`OIDC_ADMIT_CLAIM`/`OIDC_GLOBAL_ADMIN_CLAIM`/`OIDC_SESSION_MAX_AGE_DAYS`
(IdP-managed tenancy: tenants and roles from the id_token, `SETUP.md` 2.3c; secret
`IDENTITY_WEBHOOK_SECRET` for its identity events).

Rules (auto-loaded by path), the kit's in `.claude/rules/kit/`: `api.md` · `database.md` · `ui.md` ·
`cli.md` · `testing.md` · `code-quality.md` · `cloudflare.md` · `tools.md`; the app's in
`.claude/rules/app/`. Runbooks: `docs/DEPLOY.md` · `docs/RLS.md` · `docs/SECURITY-AUDIT.md`

## Guidance: the kit's and the app's

The kit's (this file, every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills, the kit's documents)
describe the kit as shipped, parts the app removed included; `kit:upgrade` replaces each while the
app has not changed it. The app's (every `CLAUDE.md` below its `@KIT.md` line,
`.claude/rules/app/`, its own skills, `docs/app/`) are never touched. Put the app's conventions,
corrections and removals ("this app has no knowledge base") in its own files (CONCEPTS §13.9).

## Changing the core

**The kit packages (`packages/kit-*`) are sealed:** every app has the same bytes, an upgrade
replaces them whole, and `pnpm kit:verify` (the gate's first step) checks them. Everything else is
the app's scaffold: edit it directly. To change kit behaviour, take the first of four levels that
works (CONCEPTS §13.3):

1. **Use the public API**: a domain's or a plugin's slots, `@rocketflare/kit-sdk`, the packages'
   public subpaths, config, the role matrix, theme tokens. Or change the scaffold that calls it.
2. **Copy one file out**: `pnpm kit:own <package>/<file> copy-out` (one public module, the package
   stays sealed).
3. **Patch**: `pnpm kit:own <package> patch --reason "…" [--kind fix|change]`, edit, then
   `pnpm kit:own <package> patch --save` (`patches/<package>.patch`, re-applied by every upgrade;
   one whose lines the release changed refuses the upgrade).
4. **Eject**: `pnpm kit:own <package> eject --reason "…"` (the package is the app's from then on).

Each prints its plan; `--apply` writes it and the record in `.rocketflare.json` `ownership`. Show
the user the reason in your final message (a kit bug is `--kind fix`, worth reporting upstream).
`pnpm kit:own <piece> release` gives a piece back (`--discard` drops edits a patch or an eject
holds). The guard (CONCEPTS §13.5) pauses the first edit to a package file once with a note
(prefer the public API or the scaffold; `kit:upgrade` merges the edit; `TEST_KIT_PACKAGES=<id> pnpm
test` runs the package's tests), and the first edit to kit scaffold it steers (the Worker entry,
`api/index.ts`, the kit's routes and guidance…) once with the seam that fits; the retry goes
through. It refuses generated files: run the command it names. UI work passes
`pnpm design:lint`.

## Non-Negotiables

- **Gate**: `pnpm gate` (verify → lint → typecheck → test → build) passes before every commit — the same
  command a copy's CI job runs
- **Driver seam**: app code is driver-agnostic; `packages/kit-core/src/db/client.ts` is the only
  place `postgres` and `neon` differ, the guard in `driver-results.test.ts` bans the rest, and
  `tests/driver/` proves it under both drivers and is never skipped per driver
  (`packages/kit-core/README.md`)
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
- **No `process.env` / Node-only APIs in `apps/web/src/` or the server packages `packages/kit-*`**
  (`pg`, `ws`, `node:fs`…); `apps/web/tests/config/node-apis.test.ts` holds it (a type check cannot:
  pino's and undici's types pull in `@types/node`)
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
  reaches core only through the six barrels, its own four published entries and the DECLARED import
  entries (`@/plugins/api`, `@/db/schema/kit`, `@testkit/*`, its own `@/host/<id>/*` — `docs/plugin-api.md`), and ships
  no migration and no toml edit — the host generates the DDL; its bindings go in BOTH tomls
- **Released history is never rewritten**: an adopted copy pins a kit commit in `.rocketflare.json`;
  a force-push to a released tag orphans every copy that came from it
