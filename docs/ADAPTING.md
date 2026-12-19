# ADAPTING — you just copied the kit

The kit for agentic business applications: one multi-tenant app holding every process as a domain,
with agents acting on its records under each user's permissions.

Read this once, do the checklist, then run `SETUP.md` Part 1. Everything below is a rename or a
delete; no design decisions are needed to get to a running app.

<!-- rename:off -->
<!-- §0–§1 describe the copy and the rename in the kit's own names: the rename leaves them as they are. -->

## 0. Copy — decouple from the kit

Clone the kit, delete its history, and start your own: the kit is not your git upstream.
Improvements flow back as issues or pull requests to the kit (a seam you needed, a kit bug); the
release that ships the seam carries a porting note whose `take-kit` step retires your edit. The
guided way is `/rf-start` in Claude Code: it does this, the first run, the design conversation
(`/rf-design`) and the rename (§1), in that order. By hand:

```bash
git clone https://github.com/rocketflare-dev/rocketflare.git myapp && cd myapp
bash packages/kit-tools/bin/detach.sh
git remote add origin git@github.com:<you>/myapp.git
```

`packages/kit-tools/bin/detach.sh` records the kit commit in `.rocketflare.json` (what `pnpm kit:upgrade` diffs
against) and in the first commit's message, then replaces the history with one commit, "Start from
Rocketflare". Or the one-liner: `curl -fsSL https://rocketflare.dev/install.sh | bash -s -- myapp`
(read `scripts/install.sh` first: it clones, runs the same detach, then execs
`packages/kit-tools/bin/bootstrap.sh`). Either way, `bash packages/kit-tools/bin/bootstrap.sh` (or
`/rf-setup`) is the first run — `SETUP.md` Part 1 as one command.

Why: you are about to rename packages, delete examples and rewrite docs; a fork or a shared history
only invites merge conflicts with a kit that will keep evolving independently.

**Detached is not frozen.** `.rocketflare.json` at the root records which kit version and commit this
copy came from, and `/rf-adapt` writes your names into it. Later, `/rf-upgrade` (or `pnpm
kit:upgrade`) merges the next release into the kit packages (a file you edited is merged three
ways; one that conflicts is written with git's conflict markers for you to resolve), replaces each
scaffold file you have not changed, merges the kit's change into one you changed (where the two
collide, your file stays as it is and the kit's change is a suggestion in the report), leaves one
you deleted deleted, and never adds back an example you removed, so delete freely in §2 below
(`docs/CONCEPTS.md` §13). A hook, workflow or script you have not changed is replaced like any
other file and then runs on its own trigger, so the plan lists those first: read them before
`--apply`. A release is checked whole, but releases are not signed yet: the plan names the commit
whose code runs.

Keep `.rocketflare.json`. Deleting it costs you the upgrade path.

**Examples, scaffold and kit packages.** Three words for what the kit gives you. **Examples**
are demo content you delete or replace: the example domains, the example agents and CLI commands,
the reference plugin `example-feature`, and a plugin's sample data. `pnpm examples remove` takes
them out (§2). The **scaffold** is the routes, pages and assembly files (`src/kit.ts`,
`api/index.ts`, `App.tsx`): yours to keep and edit. The **kit packages** (`packages/kit-*`) are
the kit's code: you use them, and edit them only when no seam carries the change (§3).
`docs/CONCEPTS.md` §13 defines all three.

## 1. Rename (exact find/replace targets)

Pick an app slug (`myapp`, lowercase, digits, hyphens; starts with a letter), a package scope
(`@myapp`) and a display name.

**`/rf-adapt <slug> ["Name"] [--domain <apex>] [--colour <#hex|hue>]`** in Claude Code, or by hand
`node packages/kit-tools/bin/rename.mjs --dry-run <slug> ["Display Name"] [--domain …] [--colour …]` then the same
without `--dry-run`, performs the mechanical rows below in one pass and reports the careful ones (and,
as row (l), any rewritten name that looks like an outside system's: a web address on another host,
an MCP server name, for you to put back) —
`.claude/skills/rf-adapt/checklist.md` walks those six, lettered (a)–(f) as in the **Script** column.
The script walks every text file git knows about (tracked and untracked, `.gitignore` honoured;
the kit packages (`packages/kit-*`, which keep the kit's names), `pnpm-lock.yaml`, `LICENSE`,
`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, the two svgs, the tool itself, its test,
the adapt skill and the app's own design in `docs/design/` are skipped, and so is any block between a
`rename:off` and a `rename:on` HTML comment (§0–§1 here); the `rocketflare-dev` org and every
`rocketflare-dev/<repo>` — the kit's origin, its plugins, the neon-proxy image, the reusable plugin
CI — is preserved as upstream, as is the plugin catalogue page `rocketflare.dev/plugins`) plus `apps/web/.dev.vars` when it exists (git-ignored, but its
`DATABASE_URL` must follow the compose file), applies nine ordered token classes — `@rocketflare/`
→ `@<slug>/`, `ROCKETFLARE` → `<UPPER>`, `rocketflare.dev|.local` → `<domain>` (default
`<slug>.example.com`), `.rocketflare` → `.<slug>`, the Postgres owner `rocketflare` → `<snake>`,
`rocketflare_` → `<snake>_`, `rocketflare-` → `<slug>-` (except the two fixed theme names), `Rocketflare` → the display name, bare
`rocketflare` → `<slug>` — refuses a dirty tree without `--force`, then runs `pnpm install`,
`node packages/kit-tools/bin/plugin-api-doc.mjs` (the plugin API's entry labels carry the package name) and
`biome check --write` (`--skip-install` defers all three; `--lock`, which wrote a lock up to 1.5,
does nothing). Exit `0` ok · `1` error · `2` usage. Delete
`apps/web/.provision.json` (the git-ignored provisioning cache) when re-adapting a copy that was
already provisioned — the rename never rewrites it (`.dev.vars` is the only git-ignored file it
opts in), so its cached app name and ids would be the old ones. The rename also restarts the root
`package.json` version at `0.1.0` and empties `CHANGELOG.md`: the app numbers its own releases, and
the kit version it came from stays in `.rocketflare.json`. The table stays the reference — the first block
renames the packages themselves; by hand, do it first and run `pnpm install` before anything else,
or nothing resolves.

| Token | Where | Replace with | Script |
|---|---|---|---|
| `@rocketflare/web`, `@rocketflare/cli` | the `name` field of `apps/web/package.json`, `apps/cli/package.json`; the root `package.json` scripts (`--filter @rocketflare/web`, `--filter @rocketflare/cli`); `.github/workflows/deploy.yml` (`--filter @rocketflare/web`); `CLAUDE.md`, `docs/*.md`, `.claude/rules/kit/*.md` | `@myapp/web`, `@myapp/cli` — then `pnpm install` (relinks the workspace) | automatic (`scope`) |
| `@rocketflare/kit-*`, `@rocketflare/shared` | the twelve kit packages, and the contracts package every one of them imports | keep: a kit package keeps the kit's names in every app, so an upgrade can merge it, and so does the package it imports | never renamed (`SEALED_PACKAGE_PATH`, `KIT.fixedPatterns`) |
| `rocketflare` (root package name) | root `package.json` `name` | `myapp` | automatic (`bare`) |
| `rocketflare_` (API key prefix, separator included — keys are `rocketflare_<43 chars>`) | nowhere as a literal: the server derives it from `APP_SLUG` (`apiKeyPrefix(cfg)`, `<snake>_`, in `packages/kit-core/src/crypto/internal/hash.ts`; the stored handle is that prefix and 8 more); the CLI's `apiKeyPrefix` in the `NAMES` literal of `apps/cli/src/cli.ts` (its masked form is that prefix and 4 more) (the kit's tests read the prefix from config) | `myapp_` — existing keys keep working (they are verified by hash) | automatic — `src/brand.ts` `slug` is written, the CLI literal translated (`snake`) and checked, reported as (a) |
| `rocketflare` (CLI bin) | `apps/cli/package.json` `bin` key; `bin` in the `NAMES` literal of `apps/cli/src/cli.ts` (the command name, the hints, the User-Agent); the `pnpm cli` examples in `SETUP.md`, `README.md`, `docs/CONCEPTS.md` | `myapp` — users type `myapp login` | automatic (`bare`), checked as (a) |
| `~/.rocketflare` (CLI config dir) | `configDir` in the `NAMES` literal of `apps/cli/src/cli.ts` (`<PREFIX>_CONFIG_DIR` relocates it); `.claude/rules/kit/cli.md`; `SETUP.md` 1.7 | `~/.myapp` | automatic (`cfgdir`), checked as (a) |
| `ROCKETFLARE_` (CLI env prefix: `ROCKETFLARE_API_KEY`, `ROCKETFLARE_URL`, `ROCKETFLARE_CONFIG_DIR`, `ROCKETFLARE_DEBUG`) | `envPrefix` in the `NAMES` literal of `apps/cli/src/cli.ts`; `apps/cli/tests`; `docs/CONCEPTS.md` → CLI; `.claude/rules/kit/cli.md` | `MYAPP_` | automatic (`env`), checked as (a) |
| the kit's own names: `KIT_NAME` (`packages/kit-contracts/src/registry/internal/name.ts`: the OTLP scope, the word no plugin id may contain), the `rocketflare.<x>` span attributes and `Symbol.for` keys, the signed-state label `rocketflare:signed-state:v1`, the eval targets `rocketflare-{agent,chat,facts,judge,retrieval,skill}`, the tooling switches `ROCKETFLARE_{BOOTSTRAP_SKIP,ALLOW_ROOT,GUARD,UPDATE_CHECK,PROC_VERSION,WINDOWS_ROOT}` | kit code and kit tooling | nothing: they are the kit's in every app | kept verbatim (`KIT.fixed`, `KIT.fixedPatterns` in `packages/kit-tools/src/setup/internal/rename-lib.mjs`) |
| `rocketflare` | `apps/web/package.json` `cfld.name`; `apps/web/wrangler.toml` / `wrangler.staging.toml` `name` (staging keeps `-staging`); `packages/kit-tools/bin/cf-provision.sh`; `.claude/rules/kit/cloudflare.md` examples | `myapp` | automatic (`bare` / `kebab`) |
| `rocketflare-agent-run` (Workflow — name is account-scoped) | `name = ` in `[[workflows]]` of both tomls (staging `-staging`); no code references — the binding is always `AGENT_RUN_WORKFLOW`, the class `AgentRunWorkflow`; `docs/DEPLOY.md`, `.claude/rules/kit/cloudflare.md`, `packages/kit-platform-cloudflare/README.md` examples | `myapp-agent-run` — nothing to create; `wrangler deploy` registers it | automatic (`kebab`); the `-staging` suffix reported as (d) |
| `rocketflare-jobs` (queue — name is account-scoped) | `queue = ` in `[[queues.producers]]` AND `[[queues.consumers]]` of both tomls (staging `-staging`; the commented `dead_letter_queue` too). The consumer matches `batch.queue` by the prefix `<APP_SLUG>-jobs` (`isJobsQueue`, `packages/kit-core/src/jobs/internal/producer.ts`; `APP_SLUG` is `src/brand.ts` `slug`), so the tomls and the slug must agree or every batch is `ackAll()`ed as "unknown queue" (`packages/kit-testkit/checks/config/runtime-names.test.ts` checks them; the kit packages' queue tests read the slug from config) | `myapp-jobs` — then `wrangler queues create myapp-jobs[-staging]` per environment | automatic (`kebab` in the tomls; `src/brand.ts` `slug` written); reported as (d) |
| `rocketflare-files` (R2 bucket — account-scoped) | `bucket_name` in `[[r2_buckets]]` of both tomls (staging `-staging`); no code references — the binding is always `FILES` | `myapp-files` — then `wrangler r2 bucket create myapp-files[-staging]` | automatic (`kebab`); reported as (d) |
| `rocketflare_dev`, `rocketflare_test`, `rocketflare` / `rocketflare_pass`, `test` / `test` | `apps/web/docker-compose.dev.yml`, `apps/web/docker-compose.test.yml`, `apps/web/.dev.vars.example`, `apps/web/.env.test`, `apps/web/drizzle.config.ts`, `localConnectionString` in both tomls, `.github/workflows/ci.yml` (Postgres service) | `myapp_dev`, `myapp_test`, `myapp` / a local-only password | automatic (`dbuser` + `snake`: the owner stays the snake form — `db-roles.ts` refuses a hyphenated identifier; `.dev.vars` `DATABASE_URL` rewritten when the file exists); reported as (c) |
| `rocketflare_app` (the RLS role) | `packages/kit-core/src/db/internal/rls.ts` `APP_ROLE`, `apps/web/migrations/**`, `apps/web/.env.test` `APP_DATABASE_URL`, `docs/RLS.md` | keep: kit-core's policies name it, so it is the same role in every app | never renamed (`KIT.fixed`) |
| `Rocketflare` / `Rocketflare Test` | `[vars] APP_NAME` in both tomls, `apps/web/.env.test`, `apps/web/src/ui/index.html` `<title>`, `README.md`; `name` in `apps/web/src/brand.ts`, the name the UI shows until the deployment's `APP_NAME` answers, the server's default `APP_NAME` and `EMAIL_FROM` (and the single tenant's name in `pnpm seed`). After the rename, `APP_NAME` in `apps/web/wrangler.toml` is the one to change: the build writes it into the page's `<title>` | display name | automatic (`display`); `src/brand.ts` is written from the display name, not translated |
| `noreply@rocketflare.dev`, `app.rocketflare.dev`, `staging.rocketflare.dev` | `[vars] EMAIL_FROM`, `APP_URL`, commented `routes` in both tomls | your domains | automatic (`domain`, from `--domain`) |
| `rocketflare-light` / `rocketflare-dark` | `apps/web/src/ui/themes.ts` (the app's list, handed to `createKitUi({ themes })` and written onto `index.html` at build), the two `@plugin "daisyui/theme"` names in `apps/web/src/shared/theme-tokens.css`, the two `[data-theme]` blocks of `apps/web/src/ui/theme.css` | keep, or rename by hand in those three files (a plugin's stylesheet that selects on the kit's names then misses yours); add a third (high contrast) the same way | never renamed (`KIT.fixed`); `packages/kit-testkit/checks/config/theme-agreement.test.ts` fails a listed theme with no DaisyUI theme or no `[data-theme]` block |
| `rocketflare-dev-postgres` / `rocketflare-test-postgres` | `container_name` in `apps/web/docker-compose.dev.yml` / `docker-compose.test.yml` | `myapp-test-postgres`; the dev container's name is set per checkout by `pnpm dev:db:up` (`pnpm dev:db:status` names it), so two checkouts never share a dev database | automatic (`bare`; the `-dev-data` volume too, so the dev database after the rename is a new one); reported as (c) |
| `admin@rocketflare.local` | `devAccountDomain` in `apps/web/src/brand.ts` (`rocketflare.local`): the seeded global admin is `admin@<devAccountDomain>`, built by `devAccounts(domain)` (`packages/kit-ui/src/components/identity/dev-accounts.ts`) for both the seed (`apps/web/scripts/seed.ts` hands it in) and the dev quick-login buttons; `SETUP.md` | `admin@<your domain>` | automatic: `src/brand.ts` is written with `--domain` |
| brand colour variables | `apps/web/src/shared/theme-tokens.css` + the two `[data-theme]` blocks of `apps/web/src/ui/theme.css` (every hued colour is `oklch(L C 35)`, the kit's ember; the header of `theme.css` lists the tokens). The kit's stylesheet, `packages/kit-ui/src/styles/kit.css`, holds no colour and is never edited to rebrand; a rule of your own goes at the end of `apps/web/src/ui/index.css` | your palette — `docs/design/brand.css` + `pnpm design:docs --apply-brand`, then `pnpm web test:ui` (contrast gate) | `--colour <#hex\|hue>` turns every `oklch()` literal to that hue, keeping lightness and chroma, and sets `<meta name="theme-color">`; the flare and the state colours keep their hue; an exact primary is brand.css's — reported as (e) |
| the logo | `[vars] APP_LOGO_URL` / `APP_FAVICON_URL` in both tomls (an `https://` URL, or a path under `apps/web/src/ui/public/` such as `/brand/logo.svg`); unset, the bundled mark shows (`apps/web/src/ui/brand/BrandMark.tsx`, the app's own file the kit's `LogoMark` draws; `public/logo.svg`, `public/favicon.svg`). A configured logo that needs rounding, a ring, padding or a per-theme filter takes a `[data-brand-logo] { … }` rule in `apps/web/src/shared/theme-tokens.css` | your mark, as configuration | not touched — reported as (f) |
| sign-in panel | `[vars] LOGIN_PANEL_ART` (`rocket\|type\|none`) and `APP_TAGLINE` in both tomls; the fallbacks are the app's, in `apps/web/src/ui/brand/index.ts` (`loginPanelArt`) and `apps/web/src/brand.ts` (`tagline`); `apps/web/src/ui/brand/LoginArt.tsx` is the drawing, coloured by the `.login-art` rules at the end of `apps/web/src/ui/index.css` | your imagery, `LOGIN_PANEL_ART = "type"`, or `"none"` (no panel) when the app has no artwork of its own; the tagline in your words; a frame of your own for every page outside the shell is `AuthFrame` on `brand` in `apps/web/src/ui/brand/index.ts` (never an edit to the nine pages) | `APP_TAGLINE` and `src/brand.ts`'s `tagline` are set from `docs/design/design.json` `app.tagline` when there is one; the drawing is not touched (it recolours from the tokens) — reported with (f) |
| `EMBEDDING_DIM` (1024) | `packages/kit-contracts/src/ai/config.ts` (imported by `packages/kit-ai/src/knowledge/tables/chunks.ts` and the `openai*` embeddings adapter) — only if you will NOT use the default `@cf/baai/bge-m3`; see §3 "Changing the embedding model or dimension" | before the first migration, never after | not touched — the decision is flagged in (b) |

Then, from the root: `pnpm install && pnpm gate`. The
parity test will tell you if the two tomls drifted during the rename, and the gate's first step,
`pnpm kit:verify`, lists any kit package file the rename touched. Keep `packages/shared` **private**
(`"private": true`, no `publishConfig`).

<!-- rename:on -->

## 2. Delete once you have real ones

Each example is a **surface** in `.rocketflare.json`, with an anchor file. Delete the anchor and
`pnpm kit:upgrade` never adds that example's files back: no bookkeeping, nothing to tell it. That
is what makes deleting safe, and one command does the deleting:

```bash
pnpm examples                          # every example: present, removed or kept, and what needs what
pnpm examples remove --all             # the plan: files deleted, lines edited, tables dropped — nothing written
pnpm examples remove --all --apply     # carry it out (a clean git tree, so it is one reviewable diff)
pnpm db:generate --name remove-examples   # → DROP TABLE the example_* tables; read the SQL first
pnpm db:migrate && pnpm gate
```

Name ids instead of `--all` to remove some and keep others — `pnpm examples remove example-sales`,
or one agent. The examples:

| Id | What it is |
|---|---|
| `example-agent-summarize-text` | the one-forced-call agent shape |
| `example-agent-research-topic` | the tool-loop-over-the-knowledge-base agent shape |
| `example-agent-triage-research` | the decisions shape: `ctx.decide` screens and routes, code decides; it escalates to `research-topic`, so it needs it |
| `example-hr`, `example-sales` | the example DOMAINS (`docs/CONCEPTS.md` §20); `example-sales` needs `example-hr` |
| `example-feature` | the reference PLUGIN: handed to `pnpm plugin remove`, which prints its own plan |
| `example-cli-commands` | the registrations of `members list`, `keys list`, `activity list` in `apps/cli/src/cli.ts` (the commands themselves are the kit's and stay; keep `login`, `logout`, `whoami`, `status`, `config`) |

A removal is refused whole when it would leave a dependent behind (`example-hr` alone, while
`example-sales` is present); name both in one call. What removing each one means is its surface's
`remove` recipe in `.rocketflare.json`: the files it owns (`paths`), the lines in files it does not
own (the registries — `CORE_AGENT_KEYS`, `CORE_AGENTS`, `AGENT_PROMPTS`, the forms and
outputs lists, the five app lists, the seed), the commands run after (`node packages/kit-tools/bin/unit-doors.mjs`
for a domain), and the steps only a person takes, which the plan prints. The agent runtime stays:
the `kit-agents` package, `packages/kit-platform-cloudflare/src/agent-run.ts`, the app's
`apps/web/src/api/services/agents/registry.ts` and `RunPage` are the runtime's, not an example's, and an app with no agent at all compiles (`AgentKey` is then `string`,
and `agentKeySchema` refuses every key). `pnpm kit:upgrade` writes the release's recipes into
`.rocketflare.json`, so they stay current with the kit's files.

Two surfaces the command never removes, and says so: `demo-seed` (the `--demo` workspace of
`packages/kit-tools/src/seed/seed.ts` is the kit's; the removed examples take their demo data with them)
and `threat-model` (rewrite `docs/THREAT-MODEL.md` for your app: `/rf-security` reads it).

**Removing chat or the knowledge base.** They are capabilities, not demo content, so `--all` never
touches them; name them. Each is kit-ai's unit plus the app's scaffold for it
(`packages/kit-ai/README.md`, "Three units"):

```bash
pnpm examples remove feature-chat --apply                 # the chat unit, /api/chat + /api/agui, the chat page, nav, Home
pnpm db:generate --name remove-feature-chat               # → DROP TABLE conversations, messages
pnpm examples remove feature-knowledge example-agent-summarize-text example-agent-research-topic \
  example-agent-triage-research example-hr example-sales --apply  # the knowledge unit, its routes, pages, nav, Home, `docs`/`facts`
pnpm db:generate --name remove-feature-knowledge          # → DROP TABLE chunks, documents and the four knowledge_*/document_groups tables
pnpm db:migrate && pnpm gate
```

Knowledge goes with everything that searches or ingests into it: the three example agents
(`summarize-text` indexes its summary behind an approval, the research and triage agents search)
and the example domains (`example-hr` ingests its policies; `example-sales` needs `example-hr`), and
the refusal names them if you forget one. Chat without knowledge still answers, with no knowledge
tools; agents and MCP lose those tools too. The plan prints the `[vars]` nothing reads any more
(`CHAT_*`, `KNOWLEDGE_TENANT_DAILY_COST_USD`, `RERANK_*`) for you to drop from both tomls. What
stays: the kit packages themselves, the job types and permission subjects in the kit's contracts
(no handler runs them) and the `knowledge-facts` / `knowledge-context` flags in Settings →
Features; `pnpm seed --demo` skips the conversations and documents of a unit you removed. A
plugin that ingests declares `requires.surfaces: ["feature-knowledge"]`, so it will not install
into an app without the knowledge base.

What stays by hand:

- Rows a removed example agent left in `agent_runs` / `agent_run_events` / `prompt_overrides` /
  `agent_models` are inert data — delete them or leave them.
- **Analytics** — it is an opt-in PLUGIN (D31, `docs/CONCEPTS.md` §8), not an example; if this copy
  added it, removing it is one command rather than a list of files:

  ```bash
  pnpm plugin remove analytics --apply    # its files, its barrel lines, the surface
  pnpm db:generate --name plugin-analytics-remove && pnpm db:migrate   # read the DROP TABLEs first
  pnpm --dir apps/web remove d3 drizzle-cube react-grid-layout react-is recharts
  ```

  Then the two things a plugin never wrote for you, which the removal plan prints: the
  `15 * * * *` cron out of `[triggers]` in BOTH tomls, and `/cubejs-api` and `/mcp` out of
  `[assets] run_worker_first` in both (the `@nivo/heatmap` alias came from the plugin's own
  manifest, so it leaves with the plugin). That takes the largest single
  contributor out of the Worker bundle and drizzle-cube out of the UI entirely (`docs/DEPLOY.md`,
  "Bundle size", on why no figure is quoted). To keep analytics but trim ITS examples — the
  `ActivityEvents` / `TenantActivityDaily` cubes, the fact table, the `tenant-overview` template —
  read the plugin's own `CLAUDE.md`; they are its files now, not yours, and `pnpm plugin upgrade`
  will not recreate what you delete
- Lines in `README.md` "Features" that describe the kit rather than your app

## 3. Your first three features — where each goes

**Ask first: is this one of THIS app's own concepts, or a reusable capability?** (`docs/CONCEPTS.md`
§20 and §16.) One rule decides it:

- **A domain holds this app's own concepts and logic** — its orders, its expenses, its leave
  requests, the rules for moving them. It is written in place: `apps/web/src/<id>/` (`index.ts` with
  `defineDomain` from `@rocketflare/kit-sdk/domain`, `server/`, `ui/`, `db/schema.ts`, at most one `public.ts`),
  its contracts in `packages/shared/src/<id>/index.ts`, optional commands in `apps/cli/src/<id>/`,
  tests in `apps/web/tests/<id>/`, and one hand-written line in each of the five app lists
  (`apps/web/src/app.ts`, `app-ui.ts`, `app-schema.ts`, `packages/shared/src/app.ts`,
  `apps/cli/src/app.ts`). No manifest, no barrels, no `pnpm plugin`. `example-hr/` and
  `example-sales/` are the worked examples, one depending on the other; `example-sales/` is the
  fuller record workflow to copy (a board of stages, a record page with edit, delete, history and
  an agent run watched live).
- **A plugin is a reusable capability that works across domains and across apps** — sign-in,
  analytics, a CMS, a connector. It is a separate git repository copied in (never npm, exactly like
  the kit itself) through six barrels it is the only thing allowed to write a line into, importing
  the kit only through the declared entries (`docs/plugin-api.md`) and receiving everything else as
  injected context. Check `pnpm plugin list --available` before building one.

A second process is another domain in this app, not a new copy. **Core is still right when the
change is to the kit's OWN tables (`tenants`, `users`, `tenant_users`, `documents`…), to auth or
tenancy, or to a cross-cutting middleware** — the things a unit composes ON TOP of and must not
redefine. Domains and plugins are both **units**: the same slots, the same namespaces (tables
prefixed from the id, `<id>.x` jobs and events, `/api/<id>`, `<id>:…` query keys) and one boundary
check, `packages/kit-tools/src/plugins/internal/units.mjs`, run by `packages/kit-testkit/checks/config/units.test.ts` and `pnpm plugin check`. A
domain reaches another through that domain's `public.ts` along a `dependsOn` edge, or by handling
its event; a plugin it reads from is named in `dependsOn` too. Each feature is one domain, and
code two domains share lives in the domain that owns it (or a third both depend on), never in an
`apps/web/src/` folder of its own, which the check refuses (`docs/CONCEPTS.md` §20, "Code two
domains share"). An app-owned plugin you built before domains existed can stay a plugin;
`docs/CONCEPTS.md` §20 has the recipe that moves it.

The layer walk is the same whichever it is; what changes is where the line goes. The contract comes
first and lives in the shared package, so the API, the UI and the CLI parse one schema.

**The kit's code is in packages.** It lives in the `packages/kit-*` packages (each explains itself in
its `README.md`): your app imports their public subpaths (`@rocketflare/kit-core/org/members`,
never a path with `/internal/`), and an upgrade merges the next release into them. Where the
Core column below names a package file, that is the kit's own list, shown so you know where the
kit's entries live: your app adds its entry through the unit slot on the right (a domain) or
through the app's scaffold files the column names (`apps/web/src/kit.ts`, `api/index.ts`,
`App.tsx`, `cli.ts`…).

**When the kit's behaviour must change** (`docs/CONCEPTS.md` §13.3): use the public API first (a
slot, a public subpath, a config var, a theme token) or change the scaffold that calls it. When
neither carries the change, edit the package file directly (allowed and supported, though not
preferred). Nothing to record: `pnpm kit:verify` lists it, and every `pnpm kit:upgrade` merges the
release's changes into it (a conflict is written into the file with git's markers, resolved in
that upgrade). The gate
never runs the package's own tests: `pnpm test --kit <folder>` does; judge each failure as the
change you meant or a bug, and pin the edit in your own tests. A kit bug or a missing seam is worth an issue or a pull request
to the kit.

| Layer | Core location | The unit slot (a domain or a plugin) |
|---|---|---|
| contract | `packages/shared/src/<feature>.ts` | `packages/shared/src/plugins/<id>/index.ts` |
| job types | `CORE_JOB_VARIANTS` (`packages/kit-contracts/src/registry/jobs.ts`, composed in `packages/shared/src/jobs.ts`) | `SharedPlugin.jobs` |
| CASL subject | `CORE_SUBJECTS` (`packages/kit-contracts/src/registry/permissions.ts`) + a cell per role in `kitRoles` (`packages/kit-core/src/permissions/roles.ts`): the kit's, so an app's subject is a domain's | `SharedPlugin.subjects` + `ServerPlugin.grants` (keyed by role) |
| what a role may do; a new role | the app's own: cells and properties in `apps/web/src/kit.ts` (`kit.roles`), roles in `APP_ROLES` (`packages/shared/src/units.ts`) — `docs/ROLES.md` | a domain's `grants` may name an added role; a plugin's reach it through `unitGrantsAs` |
| feature flag | `CORE_FEATURES` / `CORE_FEATURE_FLAGS` (`packages/kit-contracts/src/registry/features.ts`, composed in `packages/shared/src/features.ts`) | `SharedPlugin.features` |
| `[vars]` | each package's slice (`packages/kit-core/src/config.ts`, `packages/kit-{ai,agents,mcp}/src/config.ts`), composed in `apps/web/src/config.ts`; the app's own in its `appConfig` there | `SharedPlugin.config` (a zod raw shape) |
| realtime roots | `REALTIME_INVALIDATIONS` (`packages/shared/src/realtime.ts`) | `SharedPlugin.realtimeRoots` (what `access.changed` invalidates) |
| table | a domain's: the kit's own tables are in its packages (`packages/<pkg>/src/schema.ts` lists them) | `<id>/db/schema/*` + one `export *` in `plugins/schema.ts` |
| route | `api/routes/<feature>.ts` + the mount table | `ServerPlugin.mounts` (+ `apiPrefixes` for a prefix outside `/api`) |
| job handler | the kit units' `jobHandlers` (`packages/kit-core/src/unit.ts`, `packages/kit-ai/src/unit.ts`) | `ServerPlugin.jobHandlers` |
| agent | `CORE_AGENT_KEYS` / `CORE_AGENTS` / `AGENT_PROMPTS` (`apps/web/src/api/services/agents/registry.ts`) | `SharedPlugin.agentKeys` + `ServerPlugin.agents` / `prompts` |
| agent tool | `buildAgentTools` (`packages/kit-ai/src/knowledge/tools/index.ts`) | `ServerPlugin.tools(ctx)` |
| cron | the kit units' `scheduledTasks` (`packages/kit-core/src/unit.ts`, `packages/kit-{agents,mcp}/src/unit.ts`) | `ServerPlugin.scheduledTasks` (each task `perTenant` or `allTenants`) |
| RLS exclusion / allow-list | `RLS_EXCLUDED_TABLES` / `CORE_UNSCOPED_ALLOWLIST` | `ServerPlugin.rlsExcludedTables` / `unscopedAllowlist` |
| D29 visibility | `VISIBILITY_RESOURCES` (`packages/kit-core/src/permissions/internal/access.ts`) | `ServerPlugin.visibilityResources` |
| knowledge entity type (facts read from documents attach to its rows) | none in core: an app registers its types in a domain (`knowledgeEntityTypes` in `defineDomain`, type `<domain id>.<name>`) | `ServerPlugin.knowledgeEntityTypes` (type `<id>.<name>`) |
| new-tenant / demo data | the kit units' `onTenantCreated` (run by `packages/kit-core/src/org/internal/tenant-creation.ts`), `apps/web/scripts/seed.ts` | `ServerPlugin.hooks.onTenantCreated` / `hooks.seed` (every `pnpm seed`) / `hooks.seedDemo` |
| page + route | `App.tsx` (lazy) | `UiPlugin.routes` (always `lazy()`) |
| nav item | the app's nav (`apps/web/src/ui/nav.ts`, items from `KIT_NAV`) | `UiPlugin.nav` (a group placed `before` a core one; `section`, `action`, `rows`, `activeOn`; a count is `navBadges` + `badgeKey`) |
| account-menu link | `createKitUi({ userMenu })` in `apps/web/src/ui/kit.ts` | `UiPlugin.userMenu` |
| response header | `APP_RESPONSE_HEADERS` in `apps/web/src/api/response-headers.ts` (the app's file: an upgrade never writes it); `NO_INDEX` in both tomls; a `_headers` file in `apps/web/src/ui/public/` for static files | `ServerPlugin.responseHeaders` |
| CSP source (a third party's script, frames, connections) | `APP_CSP_SOURCES` in `apps/web/src/api/csp-sources.ts` (the app's file; https origins by directive, refused at start otherwise) | `ServerPlugin.cspSources` |
| settings tab | `SettingsLayout.tsx` | `UiPlugin.settingsTabs(ctx)` (a tab's `guard` gates it on a feature) |
| query keys | the app's own: `createKitUi({ queryKeys })` in `ui/kit.ts` (the kit's are `packages/kit-ui/src/api/query-keys.ts`) | `UiPlugin.queryKeys` (roots `<id>:…`) |
| agent form | `CORE_AGENT_FORMS` (`pages/agents/forms/index.ts`) | `UiPlugin.agentForms` |
| CLI command | the kit's are `packages/kit-cli/src/commands/`, registered in `apps/cli/src/cli.ts`; an app's is a domain's (`apps/cli/src/<id>/`, one line in `apps/cli/src/app.ts`) | `CliPlugin.register(program, action)` |

Written into the app's scaffold rather than a domain (only where no domain fits), the loop is:

1. **Contract** — `packages/shared/src/<feature>.ts`: zod schemas for the resource, its
   create/update bodies, and list query (`paginationQuerySchema`). Export types with `z.infer`.
   Consumers import `@rocketflare/shared/<feature>` (the package has no barrel).
2. **Schema** — the app's table file (a domain's `db/schema.ts`, re-exported by `app-schema.ts`): `id`, `...tenantRef()`, columns,
   `...timestamps()`, `tenantIsolation('<table>')` in `extraConfig`; export from `schema/index.ts`;
   `pnpm db:generate`; read the SQL; `pnpm db:migrate`.
3. **Route** — `apps/web/src/api/routes/<feature>.ts` via `createRouter()`, `validate()` with the
   shared schema, `withAuthAndDb`, `guardPermission` with a CASL subject the app declares (a domain's `subjects` and `grants`;
   `kitRoles` in `packages/kit-core/src/permissions/roles.ts` is the kit's, see
   `packages/kit-core/README.md`); mount in `api/index.ts` behind `authMiddleware`. Test in
   `apps/web/tests/api/<feature>.test.ts` with the tenant-isolation assertion.
4. **Hook** — `use<Feature>.ts` beside the page: `queryOptions` + mutations keyed from
   your family, declared and handed to `createKitUi({ queryKeys })`
   in `ui/kit.ts` (a root the kit or a unit already has stops the app at start). If the server should push changes, have the service
   `nudge(realtime, realtimeEvent('entity.changed', tenantId, { entity: '<root>', id }))` — the
   payload names the `queryKeys` family root and needs no new event type — or add a named type to
   `realtimeEventTypeSchema` + `REALTIME_INVALIDATIONS` in `packages/shared/src/realtime.ts`.
5. **Page** — `apps/web/src/ui/pages/<Feature>/…` using `@rocketflare/kit-ui/components/shared` primitives; add to
   `App.tsx` (lazy) and the nav (`apps/web/src/ui/nav.ts`) with the same guard the page uses.
6. **Command** (optional) — a thin commander command over the CLI's API client
   (`packages/kit-cli/src/api.ts`, handed to your command through its context), parsing the response with the same `@rocketflare/shared/<feature>` schema;
   `--json` on every list; exit codes per `.claude/rules/kit/cli.md`. Register it in `apps/cli/src/cli.ts` (a domain's: `apps/cli/src/app.ts`).

Written as a domain, the same six steps land in the domain's trees, and every slot in the table's
right-hand column is a key of the one `defineDomain({ id, shared, … })` call (the `UiPlugin` ones of
`defineDomainUi`): the contract in `packages/shared/src/<id>/index.ts` (a `SharedDomain`, imported
as `@rocketflare/shared/<id>/index`), the table in `apps/web/src/<id>/db/schema.ts` re-exported by
one line in `app-schema.ts`, routes, jobs, agents and tools under `apps/web/src/<id>/server/`, the
hook and page under `ui/`, the command in `apps/cli/src/<id>/`. The domain's own migration is
generated with the kit's (`pnpm db:generate`, read the SQL, `pnpm db:migrate`). A domain may not
fill the identity slots (`loginMethods`, `ssoPolicy`), `publicSites` or `apiPrefixes`: those are a
plugin's.

Written as a plugin, the same six steps land in its package's `exports` and its scaffold instead —
the `./contracts` entry (1, and every key the plugin owns), the server entry (2, 3), the UI entry
(4, 5) and the CLI scaffold (6) — and the host merges each contribution into the registry it could not otherwise be
edited into. Everything the plugin keys carries its id: tables prefixed from it
(`example-feature` → `example_*`), job types `<id>.verb`,
the API prefix `/api/<id>`, query-key roots `<id>:…`, the CLI command `<id>`, AG-UI CUSTOM events
`<id>.` (**never `kit.`**). Read `apps/web/src/plugins/KIT.md` for the seam and
`packages/plugin-example-feature/README.md` for the example, and remember the two things a
plugin never does: **it ships no migration** (the HOST runs `pnpm db:generate --name
plugin-<id>-<version>` once its schema barrel line is in place) and **it edits no toml** (a binding,
cron, route prefix or `[vars]` key it declares in `plugin.json` is written into BOTH files by
`pnpm provision cloudflare <env>`; a `secret: true` var goes in through `provision secrets <env>`).

Long-running work inside a feature: enqueue on `JOBS_QUEUE` (< 30 s) or create a Workflow
instance; never run it in the route.

**Correcting model prices** (D18). `packages/kit-contracts/src/ai/pricing.ts` is the only place rates
live: edit `MODEL_PRICES` (USD per million tokens; keys are model-id prefixes, longest match wins),
bump `PRICES_UPDATED`, done — new rows price from it at write time, older rows are priced on read.
A model you leave out shows "—" on Settings → Usage rather than a wrong number.

**Adding an agent** (D7, D17 — `apps/web/src/api/services/agents/KIT.md`). No migration:

1. Contract — append the key to `CORE_AGENT_KEYS` and add `<name>InputSchema` / `<name>OutputSchema`
   beside it, both in `packages/shared/src/ai/example-agents.ts` (the input is validated at the route AND again before
   `run()`; the output when the run persists it). Import them from `@rocketflare/shared/ai/example-agents`,
   or name them in the `from '../units'` re-export of `packages/shared/src/ai/agents.ts`.
2. Prompt — a `<name>Prompt` in the agent's own file (step 3), keyed by the agent's key, and one
   entry in `AGENT_PROMPTS` (`apps/web/src/api/services/agents/registry.ts`; the key is declared
   because `exampleAgentsUnit` declares its agent keys as prompt keys): `{ key, title, description,
   variables, defaultText }` with `{{var}}` placeholders (`appName`/`tenantName` are pre-filled by the
   runtime; pass the rest through `ctx.prompt({ … })`). It becomes editable in Settings → Prompts and
   assignable in `/api/ai/agent-models` automatically.
3. Definition — `apps/web/src/api/services/agents/examples/<key>.ts` (copy `summarize-text.ts`): `meta`
   (`key`, `title`, `description`, schemas, `promptKey`, `exclusive: true` — every v1 agent is
   exclusive; a non-exclusive one needs `agent_runs_active_exclusive_idx` relaxed — plus
   `approvers`, `'requester'` by default, `'admin'` when only an admin may answer this agent's
   questions) and `run(ctx)`:
   `ctx.step(...)` for coarse stages, `ctx.checkCancelled()` between model turns, `ctx.chat.client`
   with `ctx.chat.model` / `maxOutputTokens` through `callStructuredTool` (one forced tool) or
   `runToolLoop` (read tools + one terminal tool — include `ctx.tools` so the agent can
   `search_knowledge` / `get_document` the tenant's knowledge base), `recordUsage(ctx.db, { feature: 'agent:<key>', … })`
   from `onUsage`, return the output. Never import an SDK or read `ai_configs`.
   **If it does anything consequential, ask first** (issue #17, `docs/CONCEPTS.md` §9):
   `await ctx.interrupt({ key, spec })` for something the AGENT decided to do (`summarize-text`), or
   `Tool.requiresApproval` / `requiresApprovalWhen(input)` for something the MODEL decided to call
   (`research-topic`). The `key` must be stable across attempts — `UNIQUE (run_id, key)` is what
   makes the resumed run find the answer instead of asking again — everything after an interrupt
   goes behind `ctx.once` because it is on the far side of a park that may last days, and a
   `runToolLoop` agent with a gated tool MUST pass `approvals: ctx.approvals` and
   `runApproved: ctx.once` or the gate is re-asked and the approved call runs twice. Record what the
   run produced with `ctx.artifact({ key, title, data })`, and read what a person typed at it with
   `ctx.steering()` inside `beforeTurn`.
4. Registry — one entry in `CORE_AGENTS` (`services/agents/registry.ts`, the app's list); `GET
   /api/agents` lists it. The agent's file imports its types (`AgentDefinition`, `AgentContext`)
   from `packages/kit-agents/src/definition.ts`; nothing else names the registry but the callers that hand
   its `agentDirectory` to the kit. In a plugin it is `ServerPlugin.agents` instead, checked for exhaustiveness against the keys
   that plugin's `SharedPlugin.agentKeys` declared.
5. UI — **an agent in this kit is one shared input schema + one `forms/` entry + one `outputs/`
   entry.** There is no per-agent run page to write: `RunPage` is generic, and it renders the
   timeline, the interrupt panel, the steering composer and the artifacts for every agent. Add
   `apps/web/src/ui/pages/agents/forms/<key>.tsx` to `CORE_AGENT_FORMS` (skip it and the page generates a
   form from your input JSON Schema, or falls back to a JSON textarea) and
   `outputs/<key>.tsx` to `AGENT_OUTPUTS` for how the answer renders. Guards: `create AgentRun` to
   start one, `update AgentRun` plus the agent's `approvers` to answer a question. UI conventions:
   `.claude/rules/kit/ui.md`.
6. Tests — `tests/api/agent-runs.test.ts` (enqueue → row + `stubs(env).workflow.created`) and a
   runtime test handing `overrideResolveChatForTests` a `FakeChatClient` script
   that answers the terminal tool (`.claude/rules/kit/testing-api.md`). An agent that interrupts needs one
   more: park it, answer it, re-enter `execute` and assert there is still exactly ONE interrupt row
   and one copy of whatever it wrote — `tests/api/agent-research.test.ts` is the template, and
   `createFakeWorkflowStep({ onWait })` is how a test stands in for a person clicking Approve.

**Adding a cube, a fact table or a dashboard template** (D19) — all three belong to the ANALYTICS
PLUGIN now, and the instructions live with the code: `apps/web/src/plugins/analytics/CLAUDE.md`,
`cubes/CLAUDE.md`, `services/fact-tables/CLAUDE.md` and `dashboards/DASHBOARD_PATTERNS.md`, once
the plugin is installed. Two things are worth knowing before you open them.

**Where your code goes depends on whose feature it is.** A cube over the kit's own tables, in an app
you own, can go inside the plugin's tree like any other file you have adopted — it is ordinary
source in your repository. A cube over a DOMAIN's tables, or one that belongs to a second plugin,
goes through the extension seam instead (D31 decision 6; `extensions` is a `defineDomain` slot
too), because one unit may not reach into another's internals:

```ts
import { analyticsExtensions } from '@/plugins/analytics'

export const ordersServer = {
  shared: ordersShared,
  extensions: analyticsExtensions({
    cubes: [ordersCube],
    factTables: [ordersDailyFacts],
    dashboardTemplates: [ordersOverview],
    cubeIsolationCases: [ordersIsolationCase],
  }),
} satisfies ServerPlugin<typeof ordersShared>
```

with `requires: { plugins: ['analytics'] }` in your `plugin.json`, so installing without it is
refused rather than quietly doing nothing. A domain has no manifest: it imports
`@/plugins/analytics` (a published entry, which a domain may import), so removing the plugin
fails its typecheck instead. Each list is zod-narrowed by the analytics plugin and **throws naming
your unit** when it cannot be parsed.

**The one rule that has no second line of defence** is unchanged wherever the cube lives: its `sql()`
scopes by `tenantIdOf(ctx)`, and it is not done until it has a case in `cube-isolation.test.ts` —
whose coverage assertion walks the whole registry, contributed cubes included, so a cube with no
case fails your gate. Member names are a frozen contract: stored dashboards reference
`Cube.measure` strings in jsonb, so add members, never rename them.

**Renaming or retiming the fact cron.** The expression `15 * * * *` is the analytics plugin's
declaration, and it has to agree in three places: `crons` in its `plugin.json`, `[triggers] crons`
in BOTH tomls (the parity test compares the two files to each other, not to the plugin), and the
key of `ServerPlugin.scheduledTasks`. **A task registered under an expression no toml declares
simply never runs, and nothing says so.** If you retime it, change `refreshIntervalMinutes` in the
fact-table registry too — freshness flags `stale` at 2× that interval, so a slower cron with the
old interval reports stale between runs. Local trigger:
`curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=<expression, + for spaces>"`.

**Adding a chat/embeddings provider** (D17) is a kit change: the files are in the
`kit-ai` package, so in an app it is an edit to that package's files, which every upgrade merges (worth a pull request to the kit). Append the value to `AI_PROVIDERS` in
`packages/kit-contracts/src/ai/config.ts` (LAST — the DB column is a text enum, so no migration; mirror it in
`AI_PROVIDER_VALUES` in `packages/kit-ai/src/models/tables/ai-configs.ts`) and a `DEFAULT_MODELS` entry → a
`PROVIDERS` row in `packages/kit-ai/src/models/providers.ts` (`scopes` = the adapters you ship,
`needsApiKey/BaseUrl`, `supportsThinking/ServiceTier`, presets, suggested models — the settings form
is built from this) → an adapter branch in `packages/kit-ai/src/models/internal/client.ts` behind `ChatClient` /
`EmbeddingsClient` (`fetch` injectable; normalise every failure with `normalizeAiError`; embeddings
must return `EMBEDDING_DIM`-wide vectors) → a case in `packages/kit-ai/tests/config/ai-client.test.ts` with
`sseResponse()`. A vendor that speaks an existing wire format is NOT a provider: add a
`PROVIDER_PRESETS` entry (base URL + default model) instead. Bedrock recipe (not shipped): a
`bedrock` provider whose adapter signs `POST /model/<id>/invoke` with `aws4fetch` SigV4 (access key +
secret in `apiKeyEnc`, region in `baseUrl`), non-streaming `complete()` and a `stream()` that yields
the finished text in one delta — the AWS event-stream decoder needs Node.

**Changing the embedding model or dimension** (D18). Same width, different model (e.g. an
`openai_compatible` endpoint): a tenant `embeddings` config, or `EMBEDDINGS_API_KEY`; the `openai*`
adapters send `dimensions: EMBEDDING_DIM`, so any model that accepts that parameter fits. A different
width needs a migration: change `EMBEDDING_DIM` in `packages/kit-contracts/src/ai/config.ts`, `pnpm
db:generate` (drizzle emits an `ALTER COLUMN … TYPE vector(N)` — on a populated table write it as
`TRUNCATE chunks` + the type change, or a new table, and rebuild the HNSW index), `pnpm db:migrate`,
then re-index every document (`indexDocument` from `documents.content` — a one-off script or a
`document.index` job per row); set the new default in `DEFAULT_MODELS` and the readiness/test
expectations. Do it before the first production migration if you can.

**Adding a job type** (D7). An app's job type is a domain's: `jobs` in its shared half and
`jobHandlers` on `defineDomain`, which is checked to cover exactly the variants it declared. The
kit's own follow the same shape, in the kit packages: payload schema + ONE variant in
`CORE_JOB_VARIANTS` (`packages/kit-contracts/src/registry/jobs.ts`, composed with the units' in
`packages/shared/src/jobs.ts` — both unions, `JobType` and `JOB_TYPES` are derived from that list)
→ a handler in the package area that owns the job, named after its type
(`packages/kit-ai/src/knowledge/documents/document-index.ts` for one that re-reads a row by id, or `packages/plugin-example-feature/src/jobs/ping.ts` for the shortest one there is; signature
`(job: JobOf<'x'>,
ctx: { env, config, logger, db, platform })`, throw to retry, return to ack, await everything) → one entry in
`jobHandlers` of the kit unit in `packages/kit-core/src/unit.ts` (its mapped type is the completeness
check; there is no `runHandler` switch to update) →
callers use `enqueueJob(platformOf(c).jobs, { type: 'x', payload })` (a handler: `ctx.platform.jobs`) → a case in
`packages/kit-core/tests/api/jobs-consumer.test.ts`. A breaking payload change is a NEW type (`x.v2`), never an edited
schema — in-flight messages of the old type must still parse. In a plugin it is `SharedPlugin.jobs`
(namespace the `type` with the plugin's id) and `ServerPlugin.jobHandlers`, which is checked to
cover exactly the variants that plugin declared.

**Adding a file scope** (D23) is a kit change (in an app, an edit to `kit-core`'s file, plus the `packages/shared` edit): add it to `FILE_SCOPES` in `packages/kit-contracts/src/files.ts` AND the
mirrored `FILE_SCOPES` in `packages/kit-core/src/files/internal/tables/files.ts` (a `text` enum — no migration for a new
value, but `pnpm db:generate` should produce nothing), then give it a rule in `checkContentType`
in `apps/web/src/api/routes/files.ts` if it needs a MIME allowlist like `avatars`. Per-scope size
limits are an app change (`MAX_UPLOAD_BYTES` is one constant today).

## 3b. Optional add-ons and knobs

- **Analytics add-ons** — all of these need the analytics plugin installed, and all of them live in
  its tree. **Heat-map charts**: `@nivo/heatmap` is an optional drizzle-cube peer whose named import
  breaks the Rolldown build, so the plugin's manifest (`dev.aliases`, read by
  `apps/web/vite.config.ts`) aliases it to the plugin's own `ui/lib/nivo-heatmap.tsx` stub (which
  renders a notice). To enable it: `pnpm --filter @rocketflare/web add @nivo/heatmap`, delete the
  alias and the stub, `pnpm web build`.
  **Dashboard theming**: drizzle-cube reads `--dc-*` CSS variables, mapped to the kit's tokens in
  the plugin's `ui/drizzle-cube-theme.css` — which is imported beside the library's own stylesheet
  so it ships only in the lazy analytics chunk. Change the kit's tokens, not the `--dc-*` lines.
  **Removing analytics entirely** is `pnpm plugin remove analytics --apply` (§2 above).
- **Your own streamed events (AG-UI)**: chat and agent runs speak AG-UI
  (`docs/CONCEPTS.md` §9). A new semantic is either an AG-UI event type added to
  `kitAguiEventSchema` or — far more often — a CUSTOM event. **Put yours in your OWN namespace,
  never `kit.`**: `KIT_CUSTOM_EVENTS` is the kit's and a later release may add to it, so an
  `orders.` or `acme.` prefix is what keeps an upgrade from colliding with you. Add the name and its
  zod payload beside `kitCustomPayloadSchema` in `packages/kit-contracts/src/ai/agui.ts`, emit it with
  `kitCustom`-style builders from `packages/kit-ai/src/chat/internal/agui.ts`, and remember a third-party AG-UI client
  ignores CUSTOM events for free — which is the point.
- **Turning chat's tools off**: `CHAT_KNOWLEDGE_TOOLS = "false"` in BOTH wrangler tomls
  (the parity test compares `[vars]` keys, so it has to be in both either way). Despite the name it
  turns off EVERY chat tool, your domains' and plugins' included, not only the knowledge tools;
  agent runs and MCP keep theirs. Tool-free chat is cheaper per turn and streams token by token on
  every provider.
- **Your roles and your dev accounts**: what each role may do, and any role of your own
  (`APP_ROLES`, with its own label), is `docs/ROLES.md` — app files only, no kit file. The built-in
  roles are stored as `owner` / `admin` / `member` / `support` and keep the kit's labels: no app
  setting renames `admin` to "Manager" yet (a local edit of `BUILT_IN_ROLE_CONTRACTS` in
  `packages/kit-contracts/src/registry/roles.ts` until one exists). The seeded accounts are
  `brandDevAccounts(BRAND)` in `packages/kit-ui/src/components/identity/dev-accounts.ts` over the app's
  `devAccountDomain` and `devAccountsExtra` (`apps/web/src/brand.ts`; an account per role the app
  adds): one list, which `apps/web/scripts/seed.ts` hands to
  `pnpm seed` and `ui/kit.ts`'s assembly to the login page's quick-login buttons and `?as=`
  allow-list. Change the global admin's domain in `src/brand.ts` (then seed again), never in two
  places. A plugin behind its own flag turns it on for its organisation from `hooks.seed`
  (`ctx.setFeature`), or `pnpm seed --feature <key>[@<slug>]` does it from the command line.
- **Headless CLI login** (CI, agents, no browser): skip `pnpm cli login`; create a tenant API key in
  Settings → API keys (or `POST /api/keys` with a session cookie) and export `ROCKETFLARE_API_KEY` +
  `ROCKETFLARE_URL`. `pnpm cli whoami` confirms.

## 3c. Adopting an app-owned plugin as a domain

The recipe is `docs/CONCEPTS.md` §20, "Adopting an app-owned plugin as a domain". It lives there
because `kit:upgrade` keeps CONCEPTS current in an app and never touches this file.

## 4. Keep the docs true

`CLAUDE.md` is auto-loaded by every agent session, and imports the kit's `KIT.md`;
`docs/CONCEPTS.md` is what it points to for "does this exist"; `SETUP.md` is what it *runs*. Those
three, every `KIT.md`, `.claude/rules/kit/` and the kit's other documents are the KIT's: `kit:upgrade`
replaces each one you have not changed, and merges the kit's corrections into one you changed,
offering them as a suggestion where they collide with your text. Write your text in your own files (`docs/CONCEPTS.md` §13). Yours
are every `CLAUDE.md` (below its `@KIT.md` line), `.claude/rules/app/`, your own skills and
`docs/app/`. When you add a subsystem or a domain, add a section with a "Known gaps" list to
`docs/app/CONCEPTS.md`; when you add an env name, a command or a setup step, put it in
`docs/app/SETUP.md`, `apps/web/.dev.vars.example` and the root `CLAUDE.md` (and the root
`package.json` scripts if it should be reachable from the root); when you change a convention, write
it in the directory's `CLAUDE.md` or a rule of your own in `.claude/rules/app/` with the same
`paths:` as the kit's rule it adds to. When you remove a part of the kit, say so in the root
`CLAUDE.md` ("this app has no knowledge base"): the kit's text still describes it. The table in
`.claude/rules/kit/code-quality.md` is the checklist. Drift is the one failure mode this kit's
source apps suffered most; the rule exists because of it.

## 5. Single-tenant recipe (`TENANCY_MODE=single`)

Many apps — internal tools especially — start as one organisation. Set `TENANCY_MODE = "single"` in both tomls (and
`apps/web/.env.test` if you want the suite to run in that mode). Nothing in the schema changes — every table
keeps `tenant_id` — so flipping back to `multi` later needs no migration. Effects:

- The one tenant is created at bootstrap: `pnpm seed`, or the first verified login of an address in
  `BOOTSTRAP_ADMIN_EMAILS`, who becomes `owner`
- Every user admitted by `SIGNUP_MODE` is auto-joined as `member`; the session always resolves to it
- Hidden/404: `OrgSwitcher`, `/select-tenant`, org create/delete, `/admin/tenants` list (collapses to
  the tenant's detail). Kept: members/roles/invitations, "Workspace settings", `/admin` users and
  access requests, analytics, AI settings
- `packages/kit-core/tests/api/tenancy-single.test.ts` proves the disabled routes 404 and auto-join works
- The CLI's `login` skips tenant selection (the one tenant is implied)

Pair it with `SIGNUP_MODE = "approval"` plus a domain allow-list for "anyone at the company can
request access", or `invite_only` for a closed team.

## 6. If you ever need a Node/Docker target

The kit is Cloudflare-first and ships no Node adapter (locked decision). The recipe if it is ever
required: a `server.ts` of your own in `apps/web/src/`, using `@hono/node-server` + `serve-static` for
`apps/web/dist/ui`, a WebSocket
server replacing the Durable Object behind the `Broadcaster` seam in
`packages/kit-core/src/realtime/internal/realtime.ts`, pg-boss or similar behind the `JobsQueue` interface in
`packages/kit-core/src/jobs/internal/producer.ts` (and a Workflow substitute), a filesystem or S3 `StorageService` beside
`packages/kit-platform-cloudflare/src/storage.ts` (returned as `platform.storage` / `bucket()`), and a multi-stage Dockerfile running `db:migrate` then the server. Every seam
named there already exists for that reason.
