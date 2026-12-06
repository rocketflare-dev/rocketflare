<p align="center">
  <img src="apps/web/src/ui/public/logo.svg" alt="Rocketflare" width="160" />
</p>

<h1 align="center">Rocketflare</h1>

<p align="center"><strong>The kit for agentic business applications: one multi-tenant app holding every process as a domain, with agents acting on its records under each user's permissions.</strong></p>

It runs on Cloudflare Workers. Copy it, rename it and ship an internal tool or a B2B product; each
new process then goes into the same app as another domain. It works alongside the agent platforms
rather than replacing them, as the governed tool server they reach over MCP
([`docs/POSITIONING.md`](docs/POSITIONING.md), which also says when to buy instead).

Rocketflare is one repository that already solves the platform work every internal or B2B product
needs before its first real feature: tenancy, sign-in, roles and permissions, background jobs,
realtime, file storage, opt-in analytics dashboards, an AI layer (chat, agents, retrieval) and a CLI —
running as a single Cloudflare Worker over Postgres, with a React UI and a shared contract package
that keeps the API, the UI and the CLI in agreement. The first local run needs **zero external
credentials**, and the codebase is written to be driven by a coding agent: `CLAUDE.md`,
`.claude/rules/`, per-directory guides and a "how it works" reference mean the next feature is a
contract → schema → route → page (→ command) loop, not a platform project.

> See **[Rocketpod](https://github.com/rocketflare-dev/rocketpod)** for a version of Rocketflare that
> runs without Cloudflare (Node in containers, Postgres for everything). It often lags behind
> Rocketflare in features ([`docs/DEPLOY.md`](docs/DEPLOY.md) "Running somewhere other than
> Cloudflare").

## Getting started

Take a copy, cut it loose from this repository's history, and make it your own. The kit's code
comes as packages (`packages/kit-*`), used through their public API and edited in place when that
is not enough. Everything else is scaffold: routes, pages and wiring you rename, delete and rewrite freely.
Cut loose is not cut off: `/rf-upgrade` merges a later release into the packages (your edits
kept, a conflict held for you to settle), replaces each scaffold file you have not changed, never
merges scaffold, and never brings back what you deleted.

**Starting a new app? Paste this into Claude Code** in the folder where you keep your projects:

```
I want to build an app with Rocketflare.
Clone https://github.com/rocketflare-dev/rocketflare into a folder I name
(default my-app), read its CLAUDE.md, then run the rf-start skill with me.
Follow its steps in order, and don't settle anything about the app's
design until it asks.
```

**`/rf-start`** detaches the clone, gets it running one prerequisite at a time, holds the design
conversation with you (**`/rf-design`**: who it's for, how many organisations, roles and words, AI
on or off, money, licence, the plugins that already do what you need, the stages, your brand), and
renames it to your app. The design is written to `docs/design/` and opens as local pages in your
colours.

Between `/rf-design` and `/rf-adapt`, files under `docs/design/` are the only app-specific files allowed in the kit checkout.

**Ask your coding agent.** Open the copy in Claude Code and type **`/rf-setup`** — it checks the
toolchain, starts Postgres, migrates, seeds the demo workspace and leaves you signed in, showing one
verification line per step. Then **`/rf-adapt <slug> "Your App"`** renames the kit to your app, and
**`/rf-provision`** deploys it (you type that one yourself: it creates paid resources and prompts for
vendor tokens). **`/rf-plugin`** installs a capability as a plugin — a git repository copied into your
app, with the plan shown before anything is written. Later, when the kit has moved on,
**`/rf-upgrade`**. Before a release that touches auth, tenancy or AI tools, **`/rf-security`** audits
the code against your threat model; it spends model budget, so it runs only when you ask
([`docs/SECURITY-AUDIT.md`](docs/SECURITY-AUDIT.md)).

**One command.** Read [`scripts/install.sh`](scripts/install.sh) first — it is short — then:

```bash
curl -fsSL https://rocketflare.dev/install.sh | bash -s -- myapp   # clone → detach → bash packages/kit-tools/bin/bootstrap.sh
```

**By hand**, if you would rather see each step (macOS or Linux; Windows through WSL2):

```bash
git clone https://github.com/rocketflare-dev/rocketflare.git myapp && cd myapp
bash packages/kit-tools/bin/detach.sh                                                            # your history starts here
git remote add origin git@github.com:<you>/myapp.git                              # your own repo, when ready

bash packages/kit-tools/bin/bootstrap.sh          # checks Node 26 / pnpm 10 / Docker, generates the local secret, starts
                                   # Postgres, migrates, seeds demo data, starts the app and opens the
                                   # browser signed in as the demo owner. Re-runnable.
                                   #   --offline  skip the Cloudflare login: local Workers AI off (DEV_WORKERS_AI=off in .dev.vars)
                                   #   --no-demo  seed the bare tenant and users only (plain `pnpm seed`)
                                   #   --db-url <url>  no Docker: use an existing Postgres (a Neon branch)
                                   #   --driver neon|postgres  the LOCAL database driver (default postgres)
```

`SETUP.md` Part 1 is the same thing written out, one verification line per step.

Nothing external is required: no email sender configured → magic-link URLs are logged by `pnpm dev`; no AI
key → chat, agents and embeddings run on Workers AI through the `[ai]` binding (billed to your
Cloudflare account, 10k free neurons/day); no Cloudflare login, or zero-spend wanted → `--offline`.
Then `pnpm gate` — `kit:verify`, lint, typecheck, test and build, the same command CI runs; `pnpm test` starts a
throwaway Postgres on :5433 and the Neon proxy itself, runs the suite, then proves the driver seam
under the Neon driver. Before
building your app, rename it: `/rf-adapt` or [`docs/ADAPTING.md`](docs/ADAPTING.md). Later,
`/rf-upgrade` (or `pnpm kit:upgrade`) plans the next release, then applies it: the kit packages
merged, untouched scaffold files replaced, every file you changed left alone with the kit's diff,
and first in the plan the hooks, workflows and scripts it would replace, which run on their own
(`docs/CONCEPTS.md` §13). Releases are checked whole but not signed yet: the plan names the
commit whose code runs. [`CHANGELOG.md`](CHANGELOG.md) is what you would be catching up on.

## Stack

| Layer | Choice |
|---|---|
| Runtime | Cloudflare Workers (`nodejs_compat`): one Worker exports `fetch` + `queue` + `scheduled`, a Durable Object and a Workflow |
| API | Hono 4, zod contracts, CASL abilities, JSON error envelope everywhere |
| Database | Postgres 17 + pgvector — Docker locally; deployed, Neon over its serverless driver (a fresh copy's default) or any Postgres through Hyperdrive and `postgres.js` (`DATABASE_DRIVER`, D35); Drizzle, one client per request |
| UI | React 19 + Vite, DaisyUI 5 on Tailwind v4, React Router 7, TanStack Query 5; served as Workers Static Assets |
| CLI | commander + chalk; browser login → tenant API key; `--json` on every list command |
| Async / realtime | Queues, Workflows, a per-tenant Durable Object over WebSockets, cron triggers, R2 |
| AI | Anthropic / OpenAI-compatible / Workers AI chat over SSE, agents on Workflows, Workers AI embeddings → pgvector, OTLP tracing (Langfuse, Phoenix, any backend), evals (vitest-evals) with thumbs feedback |
| Analytics | an opt-in plugin (`/rf-plugin add analytics`): drizzle-cube semantic layer (`/cubejs-api`, and its cube tools over the app's MCP server), fact tables on a cron, TypeScript dashboard templates |
| Quality | Biome 2, strict TypeScript, vitest against real Postgres, gitleaks, one CI gate |

## Features

### Tenancy and access
- **Multi- or single-tenant from one schema** — `TENANCY_MODE=multi|single`. Every domain row carries a `tenant_id`; single mode auto-joins users to the one organisation and hides the org switcher. Flip later with no migration.
- **Sign-up policy as configuration** — `SIGNUP_MODE=open|invite_only|approval`: personal tenants, invite-only, or an access-request queue that global admins approve into a new or existing tenant, with an optional email-domain allow-list.
- **Roles and abilities** — `owner | admin | member` per tenant plus a platform `support` role and global admins; what each role may do is app data, and an app adds its own roles (`docs/ROLES.md`); CASL abilities are computed server-side and shipped to the UI (`<IfCan>`, `RequireAbility`) so pages and nav use the same guard as the route.
- **Invitations and members** — create, bulk-invite, resend, revoke, accept; change roles, remove members, transfer ownership; activity log of everything.
- **Admin area** — `/admin` for global admins: tenants, users, access requests; "enter" a customer tenant as `support` with a real membership row, so the single "must be a member" invariant never bends.
- **Isolation by predicate, RLS in reserve** — every query filters by the session's tenant; every tenant table also ships a row-level-security policy, inert until `TENANT_SCOPE_MODE=enforce` (`docs/RLS.md`), with a catalog test that fails CI if a table is missed.

### Authentication
- **Magic link** (random single-use token, hashed at rest) — works with no email provider: the URL is logged locally.
- **OAuth registry** — Google and Microsoft via `openid-client`; adding a provider is one definition file. Account linking by verified email, tokens AES-GCM encrypted, PKCE state in one cookie.
- **Any OIDC issuer** (Okta, Entra ID, Keycloak, Auth0…) — off until `OIDC_ISSUER` is set: discovery, PKCE + nonce, `id_token` verified against the issuer's JWKS. `AUTH_OIDC_ONLY` makes it the only sign-in; logout follows the issuer's `end_session_endpoint`.
- **Sessions as rows** — `__Host-session` cookie, 7-day sliding TTL, one LATERAL query per request.
- **Tenant API keys** — hashed, scoped, expirable, revocable from Settings; the Bearer path shares the auth middleware and abilities with the UI.
- **Hardening built in** — CSRF by origin allow-list, KV sliding-window rate limits on login routes, security headers, body limits, dev-login that 404s in production, `gitleaks` in CI.
- **A security audit you can re-run** — `/rf-security` sends independent agents after the threat model in `docs/THREAT-MODEL.md`, checks every candidate on a second model, confirms only what a test proves, runs proofs in a locked-down Docker sandbox, and keeps findings outside the repository (`docs/SECURITY-AUDIT.md`).

### Background work and realtime
- **Jobs queue** — one `JOBS_QUEUE` with typed envelopes (`email.send`, `activity.record`, `document.index`, …); invalid messages are acked (never loop), handler errors retry with capped backoff; a missing binding throws rather than running work inline.
- **Workflows** — durable multi-step runs (`claim → execute → finish`) where the database row is the claim, so retries re-claim and settled rows are never rewritten; no in-memory concurrency anywhere.
- **Cron** — a dispatcher keyed on the cron expression: nightly pruning, hourly fact-table refresh.
- **Realtime hub** — one stateless Durable Object per tenant on the hibernation API; the server "nudges" (`member.changed`, `invitation.changed`, `entity.changed { entity, id }`…) and the UI re-queries. **The database is the truth; the WebSocket is a nudge.** Reconnecting client with backoff, header status dot, outage banner.

### Email and files
- **Email** through Resend over plain `fetch` with shared templates (magic link, invitation, accepted, access decision); absent an API key, messages are logged, never failed. Invitation mail is queued; the magic link stays inline because someone is waiting.
- **File storage** on R2 behind a `StorageService` seam: tenant-prefixed keys, bytes streamed through the Worker, an indexed `files` table, per-scope MIME and size limits, avatars wired end-to-end (upload UI → `/api/files/:id` with ETag/304).

### AI layer
- **Tiered provider resolution with a zero-key floor** — per-agent model assignment → the tenant's own provider (keys encrypted at rest, tested from Settings → AI) → a platform key → **Workers AI through the binding** (`@cf/zai-org/glm-4.7-flash` by default, no key, billed to the Cloudflare account) → a clean 503. Providers: Anthropic, Anthropic-compatible (Fireworks, Moonshot presets), OpenAI, OpenAI-compatible (any local server such as Ollama), Workers AI for chat and embeddings.
- **Streamed chat** — conversations and messages persisted per user, SSE frames with a shared event contract, auto-titles, prompt caching breakpoints, extended thinking off unless a tenant turns it on.
- **Prompt registry** — prompts are code with `{{variables}}`; tenants override them in Settings → Prompts and revert with one click.
- **Agents on Workflows** — `POST /api/agents/runs` enqueues and answers 202; runs are exclusive per tenant and agent via a partial unique index, emit a durable event timeline, cancel cooperatively, and reconcile against the Workflow engine on read. The `summarize-text` example shows structured output through a forced tool call; an Agents page shows live timelines.
- **Retrieval** — ingest text into `documents`/`chunks` (heading- and table-aware chunking with exact source spans, inline or queued indexing, duplicate text detected by content hash), `vector(1024)` embeddings with an HNSW index, and **hybrid search**: dense cosine + a stored lexical `tsvector`, fused with Reciprocal Rank Fusion, then **reranked** (Workers AI `bge-reranker-base` by default, or a tenant's Cohere/Voyage/Fireworks key). Each dense search reads only chunks of the query's embeddings model, and a model change re-embeds in the background. Embedding, rerank and extraction calls are metered, with an optional per-tenant daily cap. Vectors are ordinary tenant-scoped rows.
- **Knowledge facts** (off by default) — register an entity type (your customers, suppliers, orders) and every new or changed document is read for typed facts about it, each kept with its quote, source, trust and validity. Disagreeing or doubtful facts go to a person for review (Confirm / Not right / Use this one), and chat answers cite both sides of a conflict instead of picking one; nothing is written into your own tables automatically.
- **Document uploads** — PDF, Word, Excel, OpenDocument, HTML and XML are stored in R2 and converted to Markdown by Workers AI (`toMarkdown`, free for documents) in a `document.convert` job, then indexed like pasted text; the original stays downloadable. Agents read the same knowledge base through built-in `search_knowledge` / `get_document` / `list_documents` tools.
- **Usage ledger and tracing** — one `ai_usage` row per model call with token counts and a usage summary endpoint; vendor-neutral OTLP traces with GenAI conventions (agent → model calls, tools, retrieval, embeddings) exported to Langfuse, Phoenix or any OTLP backend from `waitUntil`, and always recorded locally so `rocketflare traces show <runId>` works with zero config — no OpenTelemetry dependency.
- **Evals and feedback** — `pnpm eval` runs vitest-evals suites against the real chat route and agent runtime in-process, with deterministic judges (tool trajectory, schema, contains, budget) and LLM judges (rubric, faithfulness to what was retrieved, reference answer) that go through the kit's own model resolver; runs are JSON with committed baselines and `--compare` regression checks, plus a local report UI. Thumbs on chat replies and run output feed `rocketflare evals promote`, which turns a bad real answer into a draft case. The `/rf-evals` skill drives all of it.

### Analytics
An opt-in plugin, not part of the kit: `/rf-plugin add analytics` installs it. It is one of several
published plugins; `pnpm plugin list --available` lists them all, and https://rocketflare.dev/plugins
is the page for browsing them.

- **Semantic layer** — drizzle-cube mounted at `/cubejs-api` and `/mcp` behind the app's auth; every cube scopes its SQL to the current tenant, and a mandatory isolation test queries every cube as two tenants and asserts disjoint rows.
- **Fact tables** — plain tables rebuilt per tenant in one transaction by the hourly cron, with a freshness endpoint and `rocketflare analytics check-facts` for ops.
- **Dashboards** — TypeScript templates copied into each tenant's `analytics_pages` (seeded on tenant creation and lazily on first read), editable in the UI with autosave, reset-to-template and recreate; an explore/query-builder page; a shipped "Organisation Overview" dashboard.
- **MCP** — the same semantic layer is an MCP endpoint, so an AI client can query a tenant's analytics with a tenant API key.

### CLI
- `rocketflare login` opens the browser, completes sign-in and tenant selection in the app, and receives a tenant API key on a loopback callback — stored `0600` in `~/.rocketflare/config.json`, never printed in full.
- `whoami`, `status`, `members list`, `keys list`, `activity list`, `traces list|show` (the AI span tree of a run or chat turn, admin+), `feedback list` and `evals promote` (turn a thumbs-down into an eval case, admin+), `config`; `--json` prints only the parsed response so output pipes into `jq`; `ROCKETFLARE_API_KEY` / `ROCKETFLARE_URL` replace the config file in CI.
- Every response is parsed with the same zod schema the server validated with; exit codes distinguish "not logged in" (2) and "forbidden" (3) from other errors (1).

### Developer experience
- **Contracts first** — `packages/kit-contracts` (the kit's) and `packages/shared` (the app's) hold the zod schemas the API validates with and the UI and CLI parse with; consumed as TypeScript source, no build step.
- **Kit packages, a scaffold you own** — `pnpm kit:verify` (the gate's first step) lists the package files you edited and any an upgrade held; edit a package directly when no seam fits, and `pnpm kit:upgrade` merges the next release into it (`docs/CONCEPTS.md` §13).
- **Two environments, one shape** — `wrangler.toml` and `wrangler.staging.toml` kept identical in everything code can observe by a parity test; account-scoped names suffixed `-staging`.
- **Release dance** — tag = root version → staging deploys; publish the GitHub Release → production ships the same tag. Migrations run in CI against the environment's Neon branch before deploy. Or set `DEPLOYER_URL` and an external deployer ships it instead, so CI holds no Cloudflare token and no production database credential ([`docs/DEPLOYER.md`](docs/DEPLOYER.md)).
- **Tests that mean something** — API tests drive the real Hono app against a real Postgres; queue consumers, Workflow steps, the Durable Object and cron tasks are plain functions tested directly; UI tests in jsdom; a config project checks tomls, permissions and dashboard templates with no database.
- **Agent-readable** — `CLAUDE.md` (also `AGENTS.md`, importing the kit's `KIT.md`), path-scoped rules in `.claude/rules/kit/`, a `CLAUDE.md` in every significant directory and a `README.md` in every package, and `docs/CONCEPTS.md` describing each subsystem, its invariant and its known gaps.
- **Domains** — each of the app's own processes is a domain: its trees under `apps/web/src/<id>/` (with its contracts and commands beside them), one `defineDomain` call and one hand-written line in each app list, with the same slots a plugin has. A domain reaches another only through that domain's `public.ts` along a declared `dependsOn` edge, or by handling its events, and one boundary check covers domains and plugins together. `example-hr` and `example-sales` are the worked pair.
- **Plugins** — a reusable capability that works across domains and across apps is a separate git repository copied in (never npm-installed, exactly like the kit): six barrels take one line each, and a plugin contributes contracts, tables with RLS policies, routes, jobs, agent tools, lifecycle hooks, Durable Object and Workflow classes, lazy pages, nav items and CLI commands without a core file naming it. In the other direction it imports the kit only through declared entries — a family of injected execution contexts, versioned as `PLUGIN_API` and documented in a generated, diff-checked `docs/plugin-api.md` — so the plugin surface can stand still while kit internals move. `pnpm plugin check` is an exhaustive audit whose every finding carries the file, the line and the exact edit, and CI runs the same command; `example-feature` is the vendored reference plugin, and it is meant to be deleted.
- **Design tokens** — two DaisyUI themes whose brand values live in one header block; a contrast test gates the emitted tokens.

## Layout

```
rocketflare/          workspace root: package.json (scripts delegate via pnpm -r / --filter),
│                     pnpm-workspace.yaml, biome.json, tsconfig.base.json, CLAUDE.md, docs/, .github/
├── apps/web/         @rocketflare/web — the app's scaffold: Worker (Hono API) + React UI; wrangler*.toml, migrations/, scripts/, tests/
├── apps/cli/         @rocketflare/cli — `rocketflare` CLI: login, logout, whoami, status, members/keys/activity list, traces list|show, feedback list, evals promote, config
├── apps/evals/       @rocketflare/evals — developer-run eval suites (vitest-evals): `pnpm eval`, never part of the gate
├── packages/kit-*/   the twelve kit packages (core, ai, agents, mcp, ui, cli, tools, testkit…), each with a README
└── packages/shared/  @rocketflare/shared — the app's PRIVATE zod contracts; consumed as TypeScript source
                      through the workspace link (no build step)
```

Everything runs from the root: `pnpm bootstrap` (= `bash packages/kit-tools/bin/bootstrap.sh` once Node and pnpm
exist; `--offline` / `--online` switch local Workers AI through `.dev.vars`), `pnpm preflight` (the read-only check),
`pnpm dev`, `pnpm seed` / `pnpm seed --demo`, `pnpm test`, `pnpm cli …`, `pnpm design:docs`
(`docs/design/*.md` → HTML pages in your brand at `docs/design/html/`; `--open`, `--check`,
`--contrast` and `--apply-brand` for a palette tried in `docs/design/brand.css`; `--adopt-default-look`
or `--add-missing-tokens` when a kit release brings a new look), `pnpm design:lint` (the UI rules in
`.claude/rules/kit/ui.md` over the UI tree; exit 1 on a ban), `pnpm web <script>` (any
`apps/web` script), `pnpm db:*`, `pnpm deploy[:staging]`, `pnpm provision tokens` (hidden prompts → `apps/web/.provision.env`)
then `pnpm provision all` (the deploy orchestrator: Neon, Cloudflare, GitHub, secrets, Resend —
`pnpm provision --help` lists the phases;
`pnpm web provision:cloudflare <env> --apply` is its Cloudflare-resources half). `wrangler` is a
devDependency of `apps/web`, so it is `pnpm --filter @rocketflare/web exec wrangler …`, never `pnpm exec
wrangler` at the root. The tooling is `packages/kit-tools/bin/`, one file per command: `bootstrap.sh` /
`bootstrap.mjs`, `rename.mjs` (`docs/ADAPTING.md` §1 as one command), `verify.mjs`, `own.mjs`,
`upgrade.mjs` and the rest. Root `scripts/` exists in the kit repository only (`install.sh` and the
release and maintainer scripts): the rename deletes it.

## Not included (by design)

Billing and subscriptions, Vectorize (vectors live in pgvector under the tenant predicate), OCR of
images (document conversion covers PDF/Office/HTML, not pictures), prompt versioning,
reporting/export, and your product's own domains (those are what you write). Each is a documented extension point in `docs/CONCEPTS.md`; the subsystem sections
there list every known gap.

## Documentation

| File | Read it when |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) (`AGENTS.md`) | always — the canonical agent context: stack, commands, map, non-negotiables |
| [`SETUP.md`](SETUP.md) | getting a clone running, the CLI's first login, configuring OAuth/email/AI providers (or a local OpenAI-compatible mock)/tracing, deploying to Cloudflare |
| [`docs/CONCEPTS.md`](docs/CONCEPTS.md) | before assuming a capability exists or building a new one — one section per subsystem with its invariant and known gaps |
| [`docs/POSITIONING.md`](docs/POSITIONING.md) | what the kit is for, the domain and plugin rule, when a new copy is justified, and when to buy instead |
| [`docs/ADAPTING.md`](docs/ADAPTING.md) | you just copied the kit to start an app (package names, CLI bin, config dir, env prefix, what to delete, where the first features go, adopting an app-owned plugin as a domain) |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | Cloudflare topology, the two tomls, resources, release dance, rollback, bundle size |
| [`docs/DEPLOYER.md`](docs/DEPLOYER.md) | you are building a service that deploys kit apps from CI (the versioned v1 protocol behind `DEPLOYER_URL`) |
| [`docs/RLS.md`](docs/RLS.md) | tenant isolation posture and how to turn row-level security on |
| [`docs/KIT-API.md`](docs/KIT-API.md) | you import from the kit: which names are public and how one is retired, the actor every piece of work carries, and the conformance suites your gate runs |
| [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md) | what a security review should try to break, including what a plugin author must prove — yours to rewrite in a copy |
| [`docs/SECURITY-AUDIT.md`](docs/SECURITY-AUDIT.md) | running `/rf-security`: modes, cost, the sandbox, reading the results, cadence |
| `packages/<id>/README.md` | you use or change a kit package: what it holds, how to test it, the rules you must not break, where a new thing goes |
| `.claude/rules/kit/*.md` | layer conventions (api, database, ui, cli, testing, code-quality, cloudflare, tools) — auto-loaded by path |
| `.claude/skills/` | the slash commands a coding agent drives: `/rf-setup` (first run), `/rf-preflight` (read-only diagnosis), `/rf-adapt` (rename + checklist), `/rf-how-do-i` (coaching for a new feature — asks, plans, writes `docs/features/<slug>.md`, never the code), `/rf-upgrade` (plan and apply a later kit release, then walk its report), `/rf-plugin` (install, upgrade, remove or audit a plugin), `/rf-traces` (debug a run or chat turn from its span tree; pick or switch a tracing backend), `/rf-evals` (write, run and interpret evals; compare models or prompts; turn thumbs-down into cases), `/rf-agent-replay` (replay an agent's past runs with the code you just changed — recorded answers, no model calls), `/rf-agent-docs` (audit the CLAUDE.md files, rules and skills for stale paths, oversized files and contradictions, then fix them), `/rf-mcp` (turn on the MCP server, add an MCP tool, connect Claude or ChatGPT, debug a connection) — an agent may run those when you ask in plain words — `/rf-security` (a multi-agent security audit, whole codebase or a diff; it spends agent calls, so an agent runs it only when you ask and agrees the budget first), and `/rf-provision` (deploy to Cloudflare + Neon + Resend), which only you can start: it creates paid resources and prompts for tokens |

## Provenance

Extracted from two internal applications: one contributed the structure, docs system, auth,
tenancy and AI layer; the other the Cloudflare substrate (Hyperdrive, Queues, Workflows, Durable
Objects, two-toml deploys) and the analytics layer. The decisions those two informed are recorded,
subsystem by subsystem, in [`docs/CONCEPTS.md`](docs/CONCEPTS.md).

## Contributing

To the kit itself (an app made from it loses `CONTRIBUTING.md` and `CODE_OF_CONDUCT.md` at the
rename, and gets its own `SECURITY.md`): bug reports, feature requests and pull requests are
welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md)
(setup, the pre-commit gate, test shapes, PR guidelines), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
and [`SECURITY.md`](SECURITY.md) for reporting vulnerabilities privately. How the kit is
audited, and every finding fixed so far, is at [rocketflare.dev/security](https://rocketflare.dev/security/).

## Licence

[MIT](LICENSE).
