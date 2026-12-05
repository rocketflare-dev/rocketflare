# Rocketflare 1.0: a copied scaffold assembled from sealed building blocks

Status: **in progress.** Phase A is under way on the local branch `kit/1.0-phase-a`; §22 says
what is built and what is next. The rest of this paragraph is the plan's history.
Written 2026-12-01 against `main`
at `636d5d4e` (0.51.2), after a round of upgrades across real copies and a design interview that
settled eleven decisions. Revised the same day after an outside review
(`hybrid-kit-1-0-review.md`), which added four decisions and several corrections (§17). Revised
again after the two spikes that gate Phase A; both passed, and what they changed is in §18.

## 1. Summary

Rocketflare's founding rule is "copy, don't import": an app is a copy of the kit, and it takes
later kit releases by porting diffs. That rule gives an app full freedom, and it makes every kit
release land as a diff in every copy, including in code the copy has never touched.

This plan keeps the freedom and removes most of the porting. It splits the kit into two kinds of
code:

- **Building blocks**: engines, services, middleware, hooks, components, table definitions. They
  live in workspace packages under `packages/kit-*`, vendored into each app, identical in every
  app, and replaced whole on upgrade. An app calls them and does not normally edit them.
- **Scaffold**: every route, every page, and the files that assemble the app. They are copied, as
  today, and the app owns them outright.

An app can still open any block: copy one piece out, patch it, or take the whole package over. An
app that takes everything over is left with a plain pnpm monorepo that no longer needs Rocketflare.

The packaged release is **1.0**: the first release with a declared API and a stability promise.

## 2. Why: what the upgrades showed

Sources: issues #178, #273, #276, #290; PRs #179, #218, #219, #235, #257, #274, #275, #289.

**Where the kit changes.** Between 0.40.0 and 0.51.2 (937 files):

| Area | Lines changed |
|---|---|
| `apps/web/tests` | 31,930 |
| `scripts/` | 17,489 |
| `apps/web/src/api/services` | 10,556 (agents 3,043 · mcp 2,524 · ai 1,672 · uploads 930 · knowledge 704) |
| `ui/pages` | 5,709 |
| `api/routes` | 1,975 |
| `packages/shared/src` | 1,843 |

**What copies change.** Counting each copy's own commits to kit-owned files (upgrade, release and
rename commits left out), across eight copies:

- **Often:** registries and wiring (`prompts.ts`, `query-keys.ts`, `App.tsx`, `SideNav.tsx`,
  `abilities.ts`, the schema barrel and `relations.ts`, `api/index.ts`, `agents/registry.ts`,
  `config.ts`, jobs, `scheduled.ts`), the per-directory `CLAUDE.md` files, and branding.
- **Almost never:** the infrastructure. No copy touched `mcp/*`, `uploads/*`, `observability/*`,
  `budgets.ts` or the units machinery. The busiest copy (about 700 commits) touched
  `agents/runtime.ts` six times and a few `ai/*` files once or twice.
- **Kit tables:** essentially untouched. Copies add their own tables beside them.

So the code that changes most in the kit is the code copies don't edit, and the code copies do
edit is where kit lines and app lines share a file.

**Where the pain comes from.** Most upgrade rejects are mechanical, not real conflicts:

| Cause | Evidence |
|---|---|
| Rename and format drift | #178: 58 rejects, nearly all import order. #273: every reject identical to the formatted base. |
| The copy's old upgrader runs the hop | #178, #273 (a forced stop at 0.44.1), #290 |
| Generated files patched, not regenerated | #276 |
| The app's look leaking through a merge | #273, #290 |
| Kit tests that encode the kit's permission model | #290: dozens of failing tests in a copy |
| New registry keys breaking hand-written lists | #290 |
| Migrations ported by hand | #273: `pg_trgm`, backfills, column order |

`localEdits` in `.rocketflare.json` is empty in every copy, so it is not evidence of anything yet.

## 3. Principles

1. **Sealed packages hold building blocks only.** A package never exports a page, a mount table,
   a fixed middleware stack or an assembled app, and never a route, with one narrow exception:
   protocol endpoints whose paths and behaviour an external specification defines (§8.12).
2. **Every route and page is copied, editable scaffold.** That includes chat, agents, settings,
   members, the auth screens and the MCP wiring. No default page is expected to survive in a real
   app. The copied `api/index.ts`, `App.tsx`, `worker.ts` and `cli.ts` do the assembling, in plain
   sight.
3. **Security-relevant logic lives in the blocks.** Access predicates, redirect and Origin
   validation, OAuth state, secret handling, transactions and realtime nudges move out of routes
   and into packages, so rewriting a route cannot weaken a check.
4. **You pay for what you change.** Ownership is per package and per piece (§9), and the cost of
   testing and upgrading follows it.
5. **Dependencies point one way.** The app imports packages. A package never imports the app.
6. **Nothing hidden.** No global configuration; the app assembles its blocks in a visible file.
7. **The database has one owner: the app.**
8. **Vendored, npm-shaped.** Packages are in the repository as source and laid out to be
   publishable. Publishing to npm later changes only how a folder arrives.
9. **Kit names inside packages.** A package keeps the kit's names (`@rocketflare/kit-*`) and is
   byte-identical in every app. The rename touches only the app's own code. Brand and app names
   are read at runtime.
10. **Packages are platform-neutral.** Cloudflare APIs live in one platform package, so Rocketpod
    can share every other block (§8.13).

## 4. Vocabulary

Example, scaffold, surface and public API are the owner's settled words (open question 6a),
recorded with the decision as D45 in `docs/CONCEPTS.md` §13.

| Term | Meaning |
|---|---|
| **Block** | A sealed package: `packages/kit-*` or `packages/plugin-*`. |
| **Sealed** | Matches the hash recorded for its kit version, after recorded patches. Swapped on upgrade. |
| **Scaffold** | A route, page, their test, or an assembly file. Copied into the app by the kit or a plugin, then owned and edited by the app. |
| **Example** | Demo content an app deletes or replaces: the example domains, agents and CLI commands, `example-feature`, a plugin's sample data such as dashboards. Not the scaffold. |
| **Surface** | Only a replaceable part listed in `.rocketflare.json` that the upgrader ports or skips. |
| **Public API** | The names a kit package exports and promises (§10, the ledger). Never "surface". |
| **Shell** | Everything in the app that is not a block: scaffold, examples, domains, config, theme, migrations. |
| **Unit** | One id with two parts: an **engine** (model, tables, services, invariants) and **screens** (routes, pages, nav, their tests). The id carries the grants, the kill switch, the table prefix and the `agent_runs.domain` stamp (§15). |
| **Plugin** | A unit whose engine is sealed: `packages/plugin-<id>`. Its screens are the app's. |
| **Domain** | A unit whose engine is the app's own (CONCEPTS §20): engine and screens both under `apps/web/src/<id>/`. |
| **Copy out** | Take one piece of a block into the shell and own it. The block stays sealed. |
| **Patch** | A recorded diff against a block, re-applied after each swap. |
| **Eject** | Mark a block as app-owned, in place. It stops being swapped. |
| **Ledger** | The generated record of every export of every block, with a signature hash. |
| **Replant** | Moving an existing pre-1.0 copy onto 1.0 by re-creating it (§15). |

## 5. What an app looks like

```
acme-ops/
├─ packages/
│  ├─ kit-contracts/ kit-core/ kit-ai/ kit-agents/     sealed
│  ├─ kit-mcp/ kit-platform-cloudflare/ kit-ui/        sealed
│  ├─ kit-sdk/ kit-cli/ kit-tools/ kit-testkit/        sealed
│  ├─ kit-evals/                                       sealed
│  ├─ plugin-analytics/                                 sealed: a plugin's engine
│  └─ shared/                                           the app's contracts
├─ apps/web/
│  ├─ src/
│  │  ├─ kit.ts                 where the app assembles the blocks
│  │  ├─ app.ts                 the app's list of domains
│  │  ├─ config.ts  worker.ts
│  │  ├─ api/index.ts           middleware order and every mount, written out
│  │  ├─ api/routes/            every route: thin callers
│  │  ├─ ui/App.tsx  ui/pages/  every screen
│  │  ├─ ui/nav.ts  ui/theme.css  ui/brand/
│  │  ├─ quotes/                a domain the app wrote
│  │  ├─ analytics/             a domain a plugin scaffolded; the app's from then on
│  │  ├─ db/schema/index.ts  relations.ts
│  │  └─ plugins/server.ts ui.ts schema.ts              generated wiring
│  ├─ migrations/               one journal
│  └─ wrangler.toml  wrangler.staging.toml
├─ patches/                     recorded patches to blocks, if any
└─ .rocketflare.json            kit version, block hashes, scaffold hashes, ownership records
```

A picture of this, with the request flow, the ownership dial and the upgrade lanes, was drawn
during the design session (`hybrid-kit-future-state.html`, kept outside the repository for now).

## 6. The packages

Listed lowest first. Each may depend only on packages above it in the list, so there are no
cycles. All share the kit's version; there is no per-package version.

| Package | Holds | Comes from |
|---|---|---|
| `kit-contracts` | the kit's zod contracts; generic builders for permissions, jobs, features, realtime, agents | about 6.9k lines of `packages/shared/src` |
| `kit-core` | host types, the `Platform` interface, `KitDatabase`, db client, RLS and tenant scope, config schema builder, errors, router and validation helpers, each middleware as its own export, CASL builder, flags resolver, realtime hub, job and cron dispatch, email transport, storage, events, core tables; **observability** (tracer, OTLP export, the `ai_spans` table); **identity** (session and API-key engines, OAuth/OIDC providers, magic-link issuing, SSO policy, IdP-managed tenancy); **org** (members, invitations, tenants, groups, domain grants and settings, access, activity, notifications, access requests, admin queries); **uploads** (presigning, Worker fallback, upload targets) | middleware (1.7k), utils (1.0k), db (3.9k), permissions (0.4k), platform services (1.2k), `config.ts`, `api/observability` (1.7k), `api/auth` (1.9k) and logic now in `routes/auth`, about 4.3k lines of org services, `services/uploads` |
| `kit-ai` | model resolution, egress guard, contextualising, AG-UI streaming, documents and files, AI configs, prompt engines, feedback, evals; **knowledge** (retrieval, chunking, rerank, facts) | `services/ai` (11.2k) and others, `services/knowledge` (6.0k) |
| `kit-agents` | runtime, agent loop, decisions, run access and queries, budgets, audit, the engine-neutral run body | `services/agents` (11.5k), without `registry.ts` and the examples |
| `kit-mcp` | MCP request handling, the OAuth authorization server, CIMD | `services/mcp` (2.5k) |
| `kit-platform-cloudflare` | the Cloudflare implementation of the platform interface: Queues, R2, KV, the Durable Object class, the Workflow class factory, Workers AI | `durable-objects/`, `workflows/agent-run.ts`, binding access now spread across services |
| `kit-ui` | primitives, shell renderers (layout, guards, the nav renderer, user and org menus), hooks, API client, SSE, AG-UI and websocket clients, stores, feature components (chat thread, run timeline, form builders, knowledge and MCP widgets), `styles.css` | about 9k lines of `ui/` plus components pulled out of pages |
| `kit-sdk` | the plugin facade over everything above | `plugins/api` and `plugins/types.ts` (5.2k) |
| `kit-cli` | the CLI framework and the 17 generic commands as registrable command factories | `apps/cli/src` (3.2k) |
| `kit-tools` | bins for upgrade, plugin, units, bootstrap, rename, guard, gate, kit-check, design lint, dev database, migrate, roles, provision, and the seed library | about 34k lines of `scripts/` and `apps/web/scripts/` |
| `kit-testkit` | `@testkit/*`, helpers, mocks, a vitest config builder | about 4.5k lines |
| `kit-evals` | the eval harness | `apps/evals/kit` (3.2k) |

**Registry entries come from units, including the kit's own.** Each feature package exports a
unit-shaped object (`kind: 'kit'`) carrying its `jobHandlers`, `scheduledTasks`, `prompts`,
`grants`, `features` and `loginMethods`. `kit-core` dispatches over the units it is given and
never imports a feature package. Today `scheduled.ts` and `queues/jobs.ts` break that rule by
naming handlers from ai, agents, mcp and uploads directly.

**Twelve packages, not seventeen.** The first draft split core further (observability, identity,
org, uploads) and kept knowledge apart from ai. The boundary lint's import counts argued against
it:

- Every import that crosses a package line becomes a public export on the ledger (§10). Fine
  packages turn hundreds of internal imports into API the kit must then keep stable.
- Core already holds `users`, `tenants` and the auth middleware. No app runs it without identity
  and org, and the lint found core, identity, org and observability importing each other.
- ai and knowledge import each other (10 one way, 19 the other).

`kit-agents` stays apart because it is the block copies have actually edited, so a patch or an
eject of it should stay small. The cost of the wider `kit-core` (about 17k lines) is a larger
eject; the copies' history says that code is not edited.

**The order was corrected by the same lint** (§18, step 2):

- `kit-contracts` is lowest: it imports nothing.
- `kit-platform-cloudflare` sits above every platform-neutral server package, because it implements
  `kit-core`'s `Platform` interface. Only the shell imports it.
- `kit-ui` is below `kit-sdk`, whose UI half re-exports it; `kit-tools` is below `kit-testkit`,
  which uses its database helpers.

**The order is still a target, not yet a fact.** The lint's baseline lists every import that
crosses it today (`pnpm kit:boundaries --report`), and the baseline can only shrink. The main
crossings and their intended fixes:

| Crossing today | Where | Intended fix |
|---|---|---|
| core → ai | `queues/jobs.ts` `afterDropped` updates the `documents` table when a tenant is suspended | an `onDropped` hook on the job handler, owned by `kit-ai` |
| ai → agents | `services/evals.ts` and `feedback.ts` query `agentRuns` | move both to `kit-agents` |
| budgets | `services/budgets.ts` spans chat, knowledge extraction and agents | a neutral budget engine low in the stack, with each feature contributing its scope |
| core registries | `abilities.ts` hardcodes ten feature subjects; likewise `CORE_SUBJECTS`, `CORE_FEATURES`, `CORE_JOB_VARIANTS`, `CORE_REALTIME_INVALIDATIONS`, `CORE_QUERY_KEYS`, `RLS_REVOKED_TABLES` | each feature package's `kind: 'kit'` unit carries its own entries; the job-envelope builder then has no guaranteed first variant and needs a runtime-checked union |
| contracts → examples | `CORE_AGENT_KEYS` names the three example agents | the keys move to the app as a unit's `agentKeys` (§8.4) |
| sdk → app | `plugins/api/peers.ts` imports the whole schema barrel and `serverUnits` | `allTables()` and `extensions()` come from the host |
| core → ai, agents, mcp | `admin.ts`, `members.ts`, `home.ts`, `member-ability.ts`, `uploads/targets.ts`; `scheduled.ts` and `queues/jobs.ts` naming feature handlers | counts, home sections, upload targets and handlers contributed by each feature's unit |
| core → platform | `routes/ws.ts` takes `HUB_HEADERS` from the Durable Object file; `services/realtime.ts` imports its type | the header names and the hub's interface are declared in core; the platform package implements them |
| Cloudflare types everywhere | 61 direct uses and 267 through `AppBindings`, `AppEnv`, `AiEnv` and the plugin context types | narrow structural bindings and the `Platform` interface (§8.3, §8.13) |

## 7. What stays in the shell

- **Server:** every route file; `api/index.ts`; `worker.ts` (re-exports the Durable Object and
  Workflow classes from packages); `config.ts` (calls the config schema builder); `kit.ts`;
  `units/*`; `app*.ts`; domains; the plugin barrels; the schema barrel and `relations.ts`;
  `agents/registry.ts` and the example agents.
- **UI:** every page; `App.tsx`; `nav.ts`; `theme.css` (tokens, themes, fonts); the brand
  components; `index.html`; `main.tsx`.
- **CLI:** the entry file, `app.ts`, the plugin barrel.
- **Contracts:** `packages/shared` stays the app's own. It holds `units.ts`, `app.ts`, and the
  app's permission, job and agent unions, built with `kit-contracts` builders.
- **Data and deploy:** `migrations/`, both wrangler tomls and their cron expressions, the app's
  seed entry and provision config.
- **Tests:** tests for the app's routes, pages and domains; conformance tests over the composed
  app (§12).
- **Guidance:** the app's rules, skills and `CLAUDE.md` files (§13).

## 8. Seams that have to exist first

These are the real engineering. None of them needs packages to exist, so all can be built in
place on `main`.

### 8.1 Thin routes

All 48 route files stay copied. About 1.7k lines of them are already thin (validate, call a
service, respond). About 3.7k lines carry logic that must move down first:

| Route | Lines | What moves | To |
|---|---|---|---|
| `agents.ts` | 886 | visibility, approvers, `assertMayStart`, `validateAnswer`, list queries, stream cursor | `kit-agents` |
| `ai-documents.ts` | 542 | `findVisibleDocument`, list query, ingest response | `kit-ai` |
| `oauth.ts` (MCP) | 354 | authorize, token, discovery, error mapping | `kit-mcp` |
| `ai-config.ts` | 323 | upsert transaction, stored-key retention, default handling | `kit-ai` |
| `groups.ts`, `domain-grants.ts` | 488 | transactions, in-use refusal, realtime nudges | `kit-core` |
| `auth/oauth.ts`, `session.ts`, `magic-link.ts`, `cli.ts` | 671 | state cookie, account linking, magic-link issuing, CLI redirect validation | `kit-core` |
| `mcp.ts` | 212 | request handling, deployment gate | `kit-mcp` |
| `files.ts`, `agui.ts` | 332 | file access, thread resolution | `kit-ai` |

Smaller leaks: `keys`, `notifications`, `activity` and `chat` build their own list and count
queries; they become `list*` services returning `{ items, total }`.

Two layering faults this fixes:
- `plugins/api/identity.ts:68` imports login helpers from `routes/auth/helpers.ts`, so the plugin
  API depends on code apps are meant to edit.
- Three api tests import helpers from route files.

`kit-core` exports each middleware separately. It may also export a helper that applies them in
the security-relevant order; the copied `api/index.ts` either calls it or writes the order out,
and always owns the list of mounts.

### 8.2 Thin pages

Pages are scaffold, so the reusable parts inside them (chat thread, run timeline, form builders,
settings widgets) are pulled out into components first. A page is then layout and choices.

**Rule, checked in CI:** a feature component in `kit-ui` imports only what an app could also
import: public exports, never a package's private internals. This is what makes copy-out always
possible (§9), and it proves the blocks are enough to build your own version.

**As built (`kit/thin-pages`):** "layout and choices" is measured by `pnpm kit:thin-pages`
(kit-only, `CONTRIBUTING.md` → "Thin pages"): a page is fat when it calls the server, holds the
query cache, decides access beyond one check, runs a state machine, declares a hook, holds 25 lines
of plain helpers, or exports a part other files reuse. Its baseline may only shrink. The CI rule
above (a kit-ui block imports only public exports) is still the boundary lint's, unchanged: no
block added here imports a page or the shell.

### 8.3 Narrow, explicit dependencies

Today 23 kit files import `units/server.ts`, which imports the app's domain list, and five modules
(`queues/jobs.ts`, `scheduled.ts`, `api/email.ts`, `prompts.ts`, `access.ts`) read it at module
load.

After: each exported function declares only what it needs, for example
`listMembers({ db, ability }, query)`. The app builds a host object in `src/kit.ts` and passes it,
or a slice of it. There is no `configureKit()` and no module-level singleton. Hono middleware still
sets `db` and `config` on the request context; each middleware is its own export and the app
chooses which to apply.

**Classes the platform constructs.** Cloudflare builds `AgentRunWorkflow` and the Durable Object
with `(ctx, env)` only, so there is no place to pass a host. The platform package therefore exports
a class factory, and the app's `worker.ts` calls it:
`export class AgentRunWorkflow extends createAgentRunWorkflow(host) {}`. The second spike proved
this for the Workflow and the Durable Object: `wrangler deploy --dry-run` accepts both tomls, the
generated binding types are unchanged, and under Miniflare a run executed its steps and the hub
answered on `/ws`.

- Use the `class … extends` form. `export const X = createX(host)` also runs, but the generated
  `worker-configuration.d.ts` names the export as a type, so with a const the bindings silently
  become `any`.
- Cloudflare matches a binding on the export name. The names don't change, so no Durable Object
  migration is needed; renaming one later would need a `renamed_classes` migration.
- Tests import the classes from `worker.ts`.

**Bindings.** 18 files import `AppBindings`, which is the app's generated `Cloudflare.Env`. A
package cannot import a file `wrangler types` generates per app. Each package declares the narrow
structural bindings it needs, as `AiEnv`, `HubEnv` and `AgentRunEnv` already do.

**Ambient Workers types.** Only the platform package (§8.13) needs them. It carries its own runtime
types file, generated by `wrangler types --include-env=false` at the app's compatibility date and
included from its `tsconfig.json`, and `wrangler types --check` keeps it fresh. No source file may
reference that file or `@cloudflare/workers-types`: one reference pulls a second set of globals
into the app's compile and breaks it (234 errors in the spike). The boundary lint enforces this.
Every other package typechecks alone with `"types": []`.

### 8.4 Inverting shared (the critical path)

Kit contracts are built from the app's composed lists, which derive from a units tuple that
includes `app.ts`. A sealed package cannot import the app.

This is a runtime problem as well as a typing one. Type augmentation is erased at runtime and
cannot fill a zod schema. The schemas that block are:

- `agentKeySchema` (`shared/ai/agents.ts:41`, `z.enum(AGENT_KEYS)`);
- `jobEnvelopeSchema` (`shared/jobs.ts:218`, a discriminated union over the job variants);
- `featureNameSchema` (`shared/features.ts:53`).

`packedRulesSchema` does not block: it is a tuple of strings and holds no app data.

The first spike proved the design below. `apps/web` and `apps/cli` compiled unchanged, the types
were asserted equal to today's, and the real queue path ran through a package function.

- **Builders.** `kit-contracts` exports one builder per composer module, generic over the unit
  tuple (`buildJobSchemas(units)`, `buildAgentContracts(units)`, `buildFeatureContracts(units)`,
  `buildRealtime(units)`), and a matching type for each, computed from the builder's return type
  (`JobSchemasFrom<U>`). It also exports base schemas (plain strings) for code that only carries a
  key.
- **The app composes.** `packages/shared` calls the builders with its units and re-exports the
  same names as today, so nothing that imports shared changes until its code moves into a package.
- **One registry entry.** The app registers its unit tuple, once, by augmenting
  `@rocketflare/kit-contracts/registry` (the module that declares the interface; augmenting a
  re-export fails). Every closed union a package sees is derived from that tuple by the same type
  functions the builders use, so types and schemas cannot disagree. The registry holds no runtime
  state.
- **Schemas arrive as arguments.** A package function receives the composed schemas in the host
  slice it is passed, typed with the `…From<RegisteredUnits>` aliases.
- **Alone, with nothing registered,** each union is the kit's own members only. Agent keys are
  `never`: the built-in agents are examples, so their keys belong to the app.

More than the three schemas above must move into builders: `realtime.ts` composes at runtime too,
and about 14 other kit schemas embed `agentKeySchema` or `featureNameSchema`.

Three rules follow, each checked in kit CI:

- **A package never switches exhaustively over a registered union.** Package source is raw `.ts`,
  so every app's `tsc` checks it again under that app's registry, and a switch that is exhaustive
  alone is not exhaustive there. Packages take tables keyed by the union. Each package is
  typechecked twice: alone, and against a fixture registry.
- **A unit's contract literal never mentions a registry type**, or the unit tuple refers to itself
  and collapses to `any`.
- **`kit-contracts` holds no example keys.**

One behaviour change: `agentKeySchema` becomes a refined string, because `z.enum` needs a non-empty
list and a kit with no agents has none. Check anything that derives JSON Schema from it (MCP tool
inputs) before this ships.

### 8.5 Database typing

`db/client.ts` types `Database` over the whole schema barrel, which includes app and plugin tables.
Packages instead type against `KitDatabase`: their own tables plus core's. The app passes its full
client, and no cast is needed when `KitDatabase` is shaped as the second spike found: drizzle's
database type without `_`, with `query` picked from the narrow schema and `transaction` declared
again over the narrow type. Schema maps are type aliases, not interfaces. There are 74 relational
`db.query.*` uses to move onto it.

`relations.ts` (69 lines, `users` and `tenants`) stays in the shell, because drizzle allows one
`relations()` call per table and apps add their own. `kit-core` exports the kit's relation fields
as spreadable parts. A table's own `one()` relations live beside it in its package and are part of
that package's schema type. A package cannot use `with:` over a relation only the shell declares:
it compiles and the result is typed `never`, so the rule needs a test, not a reviewer.

### 8.6 UI assembly

Only 11 of about 225 UI code files import app-owned code, all through `@/units/ui` and
`@/plugins/types`.

- A `createKitUi({ units, brand, queryKeys })` call replaces those imports.
- The contract types (`NavItem`, `TabConfig`, `NavGuard`) move into `kit-ui`, which breaks the
  current cycle between `units/ui.ts` and `ui/`.
- Navigation becomes data the app owns (`nav.ts`) and the package renders. The kit's items are
  exported by id, so an app reorders, hides or relabels them without editing a kit file.
- Home sections become a slot on a UI unit.
- The 457 `@/ui/...` imports become package subpaths.

### 8.7 CSS

`index.css` (792 lines) mixes the app's look with the kit's primitives. Split it:

- `kit-ui/styles.css`, sealed: base layer, density modes, component primitives, its own `@source`.
- `theme.css`, the app's: tokens, the DaisyUI theme blocks, fonts. `design-docs --apply-brand`
  writes here.
- A generated `@source` list covers kit packages, plugins and domain `ui/` folders.

**A bug today, independent of this plan:** domain UI folders (`src/example-hr/ui`,
`src/example-sales/ui`) are not scanned by Tailwind, and Vite does not watch them (open question
10).

### 8.8 Runtime names

The rename currently writes brand and app names into kit files. Blocks must instead read them from
`.rocketflare.json` and config, so a block's bytes never differ between apps.

### 8.9 Opt-out instead of deletion

Today a copy removes an optional surface (chat, knowledge, core CLI commands) by deleting kit
files. After: the app doesn't list the unit in `kit.ts`, and deletes the scaffold page, route and
command registration it owns.

### 8.10 The CLI

The same split applies. In the copies checked, none had a commit of its own to any of the 17
generic commands.

- **Sealed, `kit-cli`:** the framework (API client, login and key storage, config, output
  formatting, errors) and the 17 generic commands, each exported as a command factory.
- **Shell:** the entry file `cli.ts`, which lists the commands this app registers, as
  `api/index.ts` lists mounts; the app's domain commands (`app.ts`); the generated plugin barrel.
- Leaving a command out means not registering it. Changing one means copying it out. Commands are
  held to the public-imports-only rule so that copy-out always works.
- A plugin's engine exports its command factories; the barrel registers them.
- The brand and binary names are read at runtime.

### 8.11 Sealed callers and scaffold routes

A sealed command (`members list`) or hook (`useMembers()`) calls a scaffold route the app is free
to rewrite. If the app changes that route's path or response shape, the sealed caller breaks.

Proposed rule:

- The kit's contracts are the fixed point. A route that still honours the kit contract keeps every
  sealed hook and command working, whatever its internals.
- An app that changes a route's contract owns its callers too: it copies out or replaces the
  matching hook and command.
- A conformance test per kit contract ("this app's `/api/members` still answers with the kit's
  shape") catches accidental divergence. An app deletes it when it diverges on purpose.
- The two are tied together, so a deliberate divergence cannot break a sealed caller silently:
  the gate fails when a contract's conformance test is missing while a sealed hook or command
  that calls it is still imported or registered. Diverging means removing or replacing the
  caller in the same change.

### 8.12 Protocol routers: the one exception to "no sealed routes"

Some routes are not product surfaces. An outside specification fixes their paths and behaviour, an
app has no business reason to reshape them, and a stale copy is a security risk.

**Test:** a router may live in a package only if an external specification defines its paths and
behaviour. By that test:

- the MCP endpoint;
- the OAuth authorization server and its discovery documents;
- the AG-UI protocol endpoint;
- the identity webhook;
- the websocket upgrade.

Each is mounted by a visible line in the app's `api/index.ts`. The app may leave it unmounted, and
may copy it out. No page is sealed. Anything whose shape is a product choice stays copied
scaffold: every `/api/...` resource route, the login flows, traces, uploads.

For the routes that stay copied, the review's two costs are answered differently:

- **Noise for agents** (about 80 scaffold files beside the app's domains): scaffold lives in folders
  clearly separate from domains, and the kit's guidance says which is which.
- **The cliff** (one edit opts a file out of future improvements): accepted as the price of
  ownership. Thinning keeps it small, because improvements land in the block a thin route calls.

### 8.13 The platform seam

Rocketpod is the Cloudflare-free fork (Node, pg-boss, OpenWorkflow, S3), ported from Rocketflare
by hand. `apps/web/src/platform/types.ts` already carries the run-engine slice of its `Platform`
type, with identical names, so changes above it port without edits.

1.0 extends that seam so both kits can share the same sealed blocks:

- `kit-*` packages are written against a `Platform` interface in `kit-core`: jobs, storage,
  realtime, the run engine, rate limiting, email.
- `kit-platform-cloudflare` implements it. The boundary lint forbids `cloudflare:workers` and
  Cloudflare binding types anywhere else. Five files import `cloudflare:workers` today.
- Rocketpod becomes the same blocks, a `kit-platform-node`, and its own shell. The Node platform
  package is not a 1.0 deliverable; not blocking it is.
- The interface covers only what Rocketpod already has an equivalent for. A Cloudflare-only
  capability stays in the Cloudflare package and does not pretend to be neutral.

## 9. Ownership: four levels

| Level | Command | What the app maintains | Upgrades |
|---|---|---|---|
| Use | none | nothing | block swapped whole |
| Copy out one piece | `kit:copy-out kit-ui/RunTimeline` | that one file, now in the shell | block still swapped; the kit's change to the original shown as an optional note |
| Patch | `kit:patch kit-ai` | a recorded diff in `patches/`, with a reason | block swapped, patch re-applied; a conflict stops and shows both sides; a `fix` patch is dropped when the kit ships it |
| Eject | `kit:eject kit-agents` | the whole package | not swapped; the kit's diff shown as a porting note, as today |

- **Eject unseals in place.** The package stays where it is and no import changes. A flag in
  `.rocketflare.json` records it and the kit version it left at.
- **Partial eject is allowed at any layer.** Sealed packages above an ejected one still upgrade and
  typecheck against it. Keeping it compatible is the app's job, helped by the porting note.
- **`kit:eject --all`** leaves a plain monorepo. Kit CI proves that a fully ejected scratch app
  passes the gate.
- **Re-sealing** is possible when a package's diff against the kit is empty.
- Copy-out is offered for UI first, and for server exports only where the public-imports-only rule
  holds.
- The patch record reuses the existing `localEdits` shape (`kind: fix | change`, a reason).

## 10. The public API

Once routes and pages are thin callers, every app calls package exports from code only it
understands. A changed signature breaks that code with nothing for an upgrader to port. The public
API is therefore the product.

- Packages expose only named entry points through `package.json` `exports`. Deep imports don't
  resolve. *As built in Phase A (step 8):* the entry lists exist (`PACKAGE_ENTRIES`,
  `INTERNAL_ENTRIES`) and the boundary lint holds the kit to them; `exports` keys, and so
  unresolvable deep imports, come with B1's packages. In a copy today only domains (the boundary
  check) and plugins (`plugin check`) are held to the declared entries.
- A generated ledger records a signature hash per export. *As built:* one file per package,
  `docs/ledger/<package>.json` (5012 rows, 3558 public), plus `plugin-entries.json` for the
  plugin side; `docs/plugin-surface.json` stays names-only (881 members). `pnpm kit:ledger`.
- Kit CI fails a change to an existing signature unless the PR declares it. *As built:* the
  fragment's `exports` key names each changed or removed public row (`compatible`, `breaking`,
  `removed`); `release-check --unreleased` and `kit:release` enforce it against the last release
  that shipped a ledger, so from the first release after 1.0.0.
- A breaking change keeps the old export, marked deprecated, for at least one minor release.
  *As built:* `@deprecated Use X.` or `No replacement: …`; the age is derived from the release
  tags; a major lifts the age, never the declaration.
- Before applying an upgrade, the upgrader scans the app and reports every changed or deprecated
  export it calls. *Not built:* a copy reads each release's exports table instead.
- The plugin API and the app API are the same public API. `kit-sdk` stops being a special case.
- Each package gets generated API documentation from the ledger, so an agent working in an app can
  find the blocks. *Not built:* `docs/plugin-api.md` covers the plugin entries; `docs/KIT-API.md`
  states the rules, not the list.

The cost: the kit's freedom to refactor shrinks to what sits behind the entry points. The public
API must be kept deliberately small (§14).

## 11. Database

- Kit table **definitions** live in the packages.
- **Migrations stay in the app's single journal.** After a swap the upgrader runs `db:generate`
  and the DDL lands in the app's own history, as it does today.
- For steps drizzle cannot generate (extensions, backfills, index drops), each kit release ships
  named **SQL supplements**. The upgrader writes them into the app's journal as custom migration
  files in the right order. This replaces hand-porting from a reference folder.
- No second journal, no baseline step for existing databases. Patch and eject work normally,
  because the history has one owner.
- **One fixed role name, `rocketflare_app`, in every app.** Each tenant table's policy names the
  role when the table definition loads (`rls.ts:15`), and table definitions must be identical in
  every app. Today the rename makes it `<slug>_app`. A replanting copy runs one supplement,
  `ALTER ROLE <slug>_app RENAME TO rocketflare_app`; policies follow a role by id, so the
  `ALTER POLICY` lines `db:generate` then emits change nothing. A copy in enforce mode updates the
  username in its `APP_DATABASE_URL`.
- **Limit, to state in `docs/RLS.md`:** Postgres roles belong to the server, so two apps on one
  Postgres server would share the role. One app per server. If that proves too tight, an opt-in
  override can be added later with the fixed name as the default.
- `kit:upgrade` warns when a supplement touches a table in a patched package.
- **Proven in the second spike:** `drizzle-kit` follows imports from the app's schema barrel into
  workspace packages whose `exports` point at raw `.ts`, including one package importing another.
  `drizzle.config.ts` does not change, and the exported DDL was identical before and after,
  policies and role included.
- `drizzle-orm` is a peer dependency of every package, and a test checks it resolves to one copy.
- The source-scanning guards (`driver-results`, `unscoped-allowlist`, `testkit-alias`,
  `shared-imports`) read every package's `src/` as well as `apps/web/src`
  (`scripts/lib/source-roots.mjs`, `tests/helpers/source-files.ts`), each proven on a fixture.

Accepted cost: each app's migration files differ from the kit's, and generated DDL can differ in
detail between apps (column order, for example). Both are already true.

## 12. Tests

What an app's gate runs follows ownership:

| Situation | What runs |
|---|---|
| Sealed, hash-verified package, on the kit's dependency versions | `kit:verify` only. The kit tested that exact tree with those versions. |
| Sealed package using a library the app has overridden (§16) | its full test suite |
| Patched or ejected package | its full test suite |
| Always | conformance over the composed app: tenant isolation and RLS coverage, unit boundaries, wrangler parity, driver conformance, shared imports |
| Always | a short composition smoke each package exports, run against the app's own host and database |
| Always | the app's own tests |

Tests for scaffold routes and pages are scaffold too. They ship beside what they test, and an app
that rewrites a route rewrites or deletes its test. This is safe only because §8.1 has already
moved every security-relevant check into the packages.

`tests/config` (79 files) splits three ways: kit unit tests move with their packages; conformance
tests stay and run in the shell; the rest is rewritten. Tests that pin the kit's own composition
stay kit-only.

## 13. Guidance for agents

Copies edit guidance heavily (one copy's `ui/CLAUDE.md` has 82 commits of its own), and the kit
keeps changing the same files.

- `.claude/rules/kit/*.md` and the `rf-*` skills are replaced whole on upgrade.
- `.claude/rules/app/*.md` holds the app's conventions (any rule outside `kit/` is the app's).
- Each `CLAUDE.md`, the root's included, belongs to the app and opens with `@KIT.md`. The kit's
  text lives in a sibling `KIT.md`, replaced whole. A plugin's `CLAUDE.md` is the plugin's.
- **The kit's documents are the kit's**: `docs/CONCEPTS.md`, `SETUP.md`, `docs/DEPLOY.md`,
  `docs/RLS.md`, `docs/ROLES.md` and the rest of `guidance.kit` in `.rocketflare.json`, replaced
  whole. An app writes its own in `docs/app/` (`docs/app/CONCEPTS.md` for its capabilities).
  `docs/ADAPTING.md`, `docs/THREAT-MODEL.md`, `README.md` and `docs/design/` stay the app's. A copy
  that edited a kit document keeps its text: the upgrader (and the replant) moves it to `docs/app/`
  before the kit's text replaces it.
- `.claude/settings.json` stays the app's (`manual`): Claude Code reads one shared project settings
  file. Each kit hook entry calls a kit-owned script; in Phase B the entries call `kit-tools` bins.
- The guard's sealed tier covers `packages/kit-*/**` and `packages/plugin-*/**`; its refusal names
  copy-out, patch and eject. Kit guidance is steered (not sealed) toward the app's file beside it.

Built in step 9 (`hybrid-kit-1-0-step-9.md`, its "As built" says what and how).

## 14. What may enter a package

New features land as scaffold code in the shell: a route, a page, and their logic in a plain service
file. A piece is promoted into a package, in its own PR with a ledger entry, only when:

1. **It encodes no business choice.** Labels, workflow, layout and policy defaults stay in the
   shell.
2. **It has a narrow, explicit interface** and uses only public exports.
3. **Its signature has been stable** for two minor releases.
4. **Or it guards an invariant** (tenant isolation, access predicates, secret handling, egress,
   budget enforcement). Then it is promoted immediately.

An export that apps keep patching or copying out encoded a business choice after all, and is
demoted back to the shell.

**No export touches tenant data without an actor.** A package function that reads or writes a
tenant's rows takes the actor (the ability, or the auth context it is built from) and asserts its
own action first; there is no unguarded variant beside it for a rewritten route to call by
mistake. Work with no person behind it (a job, a cron task, a hook) passes an explicit system
actor, so "nobody checked" and "the system did this" are different in the code. The ledger tooling
(step 8) checks it mechanically: an exported function whose parameters include a database handle
and a tenant, and no actor, fails. This is how "routes stay thin" is enforced after 1.0 (open
question 2): a route cannot skip a check that the only available function performs.

Accepted cost: a new feature reaches apps as a porting note for its first releases, as today.

## 15. Plugins

Plugin UI is a starting point, often not a finished feature, so the kit's rule applies unchanged.

**One unit, two parts.** A plugin and a domain are the same thing with one difference. Each is a
unit with one id, an engine and screens (§4). A plugin's engine is sealed in
`packages/plugin-<id>`; a domain's engine is the app's own. The screens are the app's in both
cases and live at `apps/web/src/<id>/`. "The scaffolded domain" below means a plugin unit's
screens folder, not a second unit.

- There is one id. Grants, the kill switch, the table prefix, job types and the
  `agent_runs.domain` stamp all carry it. A plugin and a domain still never share an id, because
  a plugin's screens are not a domain.
- The unit's declaration belongs to its engine. So a plugin unit may declare `loginMethods`,
  `ssoPolicy`, `publicSites` and `apiPrefixes` as today, with the routes that serve them in
  its screens folder; a domain still may not.
- The boundary check treats engine and screens as one unit: screens reach their own engine
  through its public entry, and another unit only along a `dependsOn` edge.
- Promoting a domain and exporting a plugin are one operation on the engine: seal it, or take it
  out. The screens stay where they are.

- **Engine, sealed:** `packages/plugin-<id>` holds tables, services, tools, job handlers, hooks and
  UI components. Kit-named, identical everywhere, swapped by `plugin upgrade`. Its public API
  is on the ledger.
- **Screens, the app's:** `plugin add` scaffolds the plugin's routes, pages, nav and tests
  as an ordinary domain under `apps/web/src/<id>/`, listed in `src/app.ts`.
- **Upgrade:** swap the engine; report the changed exports the app calls; show changed scaffold
  files as optional notes; offer to refresh a scaffolded file the app has not touched.
- **Building on a plugin:** any domain imports the plugin's public entry along a `dependsOn` edge
  (CONCEPTS §20). No new mechanism.
- The six barrels wire only the engine. Routes, pages and nav arrive through the domain.
- `plugin check` enforces thin pages and public-imports-only.
- Compatibility is checked against signature hashes, which answers #176 ("the ledger checks names,
  not signatures").
- Engine-only plugins scaffold little or nothing.

This leaves two kinds of thing in an app: sealed blocks (kit or plugin) and app-owned domains
(hand-written or scaffolded).

Every existing plugin must be restructured into engine and scaffold for 1.0, not merely moved.

## 16. Upgrades after 1.0

The upgrader never merges.

| Kind of file | On upgrade |
|---|---|
| Sealed blocks | swapped whole; patches re-applied; hashes verified |
| Generated files | regenerated |
| Scaffold file the app has not touched (hash matches what shipped) | replaced whole |
| Scaffold file the app changed | left alone; the kit's change reported |
| App-owned files | never touched; reported if the kit needs an addition |
| Database | `db:generate` into the app's journal, plus supplements |

- `.rocketflare.json` records a hash for each scaffold file as shipped, and for each block.
- **The first step of every upgrade swaps `packages/kit-tools` to the target release and re-runs
  from it.** This ends the "old upgrader runs the hop" class of bug.
- No three-way merge, no reject files, no translation of hunks, no half-applied tree. Most of
  `upgrade.mjs` (1.9k lines) and `upgrade-lib.mjs` (1.5k) is deleted.
- **The report is written for an agent.** One structured item per change: the file, the kit's
  diff, why it changed, its class (security, behaviour, cosmetic), and the exports involved.
  `/rf-upgrade` reads it and walks the person through the decisions.
- Security fixes never depend on reaching a file the app changed.

**Dependencies.** Blocks and the app share `drizzle-orm`, `zod`, `hono`, `react` and
`@casl/ability`. Two installed copies of any of them break types, React context and `instanceof`
checks.

- The kit ships a pnpm `catalog:` of shared versions, synced on upgrade. `pnpm install` is an
  explicit step of `kit:upgrade` and `plugin add`.
- An app may override an entry. The override is recorded in `.rocketflare.json`, like a patch.
- `kit:verify` checks resolved dependency versions as well as source hashes. A package using an
  overridden library counts as untested with the app's versions, and its full suite runs in the
  app's gate (§12).
- The upgrade report lists each override and whether the kit has caught up.
- `kit-tools` has no external dependencies, or installs before it re-runs, so a release that adds
  one cannot break the swap-first step.

**Lint.** Biome skips sealed packages and lints the shell and ejected packages only, so an app's
lint settings cannot fail files it may not edit. `kit:patch` must not let `lint:fix` reformat a
sealed file.

Accepted costs:
- A scaffold file the app has changed never receives improvements automatically. Porting notes
  become the only channel for shell changes, so they must be good.
- Tooling can no longer be patched in place by a copy. That needs a fast kit patch-release path,
  or `kit:patch` on `kit-tools`.

### Issue #290: every item, and where it is answered

#290 is the running field report from seven upgraded copies. Each of its items is listed here
once, so none is lost between "the design removes it" and "someone still has to do it".

**Removed by the design.** Nothing more to build than this plan already holds; each becomes an
acceptance check on the new upgrader (§19).

| #290 item | Why it cannot recur |
|---|---|
| A rejected hunk leaves a file half patched | No hunks: a file is swapped whole or left alone. |
| A merge duplicates content (`LogoMark`, CONCEPTS sections, font imports in `main.tsx`); the README block returns | No three-way merge. |
| `--decide tool-egress` exists only after the target upgrader is applied; the old upgrader writes files under a deleted plugin | `kit-tools` is swapped to the target first. |
| The drift checker fails on an older Biome, or on its fallback config | No drift check after the replant. `/rf-replant` runs it once, from the 1.0 tree, with the kit's Biome. |
| `--continue` writes absent surfaces into `.rocketflare.json` | Surfaces are gone: what an app has is what `kit.ts` lists. |
| A kept test loses fixtures the delete took; the report lists only some deletes | Tests and fixtures live in the package or beside the scaffold file. The upgrader deletes nothing the app owns. |
| `theme-init.js` is never ported but the ported `index.html` loads it | Both are shell files, shipped together as scaffold. |
| The merge treats look as code | `theme.css` is the app's and is never touched; `kit-ui/styles.css` holds no look (§8.7). |
| A plugin upgrade reverts a core edit, drops the app's edit to a plugin file, or rejects on the manifest header | The engine is swapped whole; screens are the app's; install state (`uses`) lives in `.rocketflare.json`, not in the plugin's manifest (§15). |
| No path for a public route outside `/api/hooks/<id>` | `api/index.ts` is the app's: it mounts what it likes. |
| The new home page arrives unannounced | The home page is scaffold; a changed scaffold file is reported, never applied. |
| `--decide tool-egress` misses tools | Nothing to decide: `egress` is required by the type. |

**Answered only if a step does the work.** Each is now a requirement on the step named.

| #290 item | Requirement | Step |
|---|---|---|
| Import order: a core file importing a plugin entry before the barrel leaves it `undefined` | No package module reads the units list at import. Units arrive as `kit.units`, a value. A unit that is `undefined` in the list fails at startup with its position named. | 5, S9a |
| A unit cron must be per-tenant or `allTenants`; app plugins find out from a failing test, and the scheduler refuses the task everywhere | The cron type makes the choice required, so it fails to compile. The scheduler skips the task for a tenant that turned the unit off; it does not refuse it for all. | 5, S9a |
| The `definePublic` rule is checked only at the next plugin upgrade | The unit boundary check runs in every gate (§12, "always"). | 5, S12 |
| An agent that builds its own tool loop without the journal is never admitted, so trifecta and autonomy checks never run | The loop moves into `kit-ai` sealed. Admission is not optional: a loop cannot be built without it. A security requirement, with a test. | 5, S11 |
| A connection leaks when deferred work outlives the request (postgres.js 3.x); `scheduled` and `email` close directly | `kit.database` closes a handle only after every deferred promise of that context has settled, at all three entry points. Done in S8 (`platform/deferred.ts`). | 5, S8 |
| Kit tests assume `TENANCY_MODE=multi` | A test that runs in an app (conformance, composition smoke, scaffold tests) states the modes it needs; none reads the app's `.env.test` for them. A kit-only check runs those tests under `single`. | 12 tests; S15 |
| Kit tests encode the kit's permission model | Package tests never run in an app. Conformance tests take actors and roles from the app's own role matrix through the testkit. Scaffold tests are the app's. **Answered by step 12 (slices 1 to 6):** the matrix is app data (`kit.roles`, `APP_ROLES`); the roles conformance suite runs over the app's matrix; the kit's default cells are pinned in kit-only or per file (`withKitDefaultRoles()`, 51 DB-backed files), so the shipped suites passed unchanged under three non-default matrices; the app commits `docs/roles-table.md`; `docs/ROLES.md` is the one guide. **Remains:** the 51 pinned files still run in an app until Phase B makes them package tests; the route conformance suites encode the kit's member and should derive from the matrix; the fail-closed upgrade rule for a changed role (`reviewedAt`) and the upgrade report's Roles section are not built. | 12 tests; S15 |
| `test-database.test.ts` fails when `DATABASE_URL` is supplied from outside | A kit-only test, or it says why. | S15 |
| New prompts, flags and job types break an app's hand-written lists | The upgrade report lists every registry key added or removed, per kind. | Phase B, upgrader |
| Kit components depend on `--rail-*`, `--flare` and bubble tokens no note names; `--add-missing-tokens` invents values, overrides a name the app already uses, and repeats a series colour | `kit-ui` declares the tokens it reads in one typed list, each with a fallback built from older tokens, so a missing one degrades and never breaks. The check reports a missing token and writes nothing over a name the app declares. Series must be distinct. | 7 |
| Contrast checks cannot read a palette of `var()` aliases | The resolver follows aliases, per theme. Fixed now (below). | 7 |
| Date formats and relative times break tests that hard-code them; `--error-on-warnings` fails an app's own code at the release that adds it | The report has a class for "changes what your tests may assert". Lint settings are the app's and are never swapped; sealed packages are not linted (§16). | Phase B, upgrader |
| The domain backfill misses agent keys with no `<plugin>.` prefix | `/rf-replant` checks `SELECT DISTINCT agent_key` against the registry before `db:generate` and writes the per-unit UPDATE as a supplement. | Replant |

**Fixed now, on the integration branch**, as separate commits so each can also go to the 0.51
line. None waits for the packages.

- The `NotificationsHub` migration becomes `new_sqlite_classes`: Cloudflare refuses a new
  key-value namespace (errors 10099, 10097), so no copy can make a first deploy today.
- `provision` accepts a Neon organisation API key.
- `Modal` no longer takes focus from a child's `autoFocus`.
- The contrast test and `design:docs --contrast` resolve `var()` aliases.
- `useMathMinMax` is off: its fix turns a string comparison into `NaN`.
- Preflight and the release check warn when a deploy toml has no `[ai]` binding.
- Kit tests of multi-tenant behaviour pin `multi` themselves.

## 17. Decisions taken, and what was rejected

| # | Question | Decision | Rejected, and why |
|---|---|---|---|
| — | Delivery | Vendored, npm-shaped | Real npm now: needs a build, a registry and coordinated releases. Both: two mechanisms to keep. |
| — | Names inside packages | Kit names | Translating them: every app's packages would differ, and drift returns. |
| — | Routes and pages | Never sealed | Mountable route modules: routes are what an app changes most. |
| 1 | Exit | Eject unseals in place; partial eject at any layer | Cascade upward: makes a low-level eject cost everything. All-or-nothing: too blunt. |
| 2 | Export stability | Ledger with signature hashes, one-minor deprecation, lockstep version | No contract: breaks every app each release. Per-package semver: a framework-maintainer burden. |
| 3 | Passing context | Narrow explicit dependencies, a copied `kit.ts` | A global: hidden state and load-order faults. One big host object: everything depends on everything. |
| 4 | Database history | One journal, the app's; supplements from the kit | Two journals: unproven in drizzle-kit, needs a baseline on live databases, splits ownership. |
| 5 | Changing one component | Copy-out, with public-imports-only | Patch or eject the whole UI package: too coarse. Sealing less UI: keeps the churn. |
| 6 | Crossing to 1.0 | Big bang, and existing copies replant | Incremental sealing with an in-place upgrader: months of half-and-half, and a large one-off tool. |
| 7 | How the kit gets there | Prepare in place on `main`, then a scripted move | A long-lived branch: the classic way a rewrite dies. A freeze: fixes and features wait. |
| 8 | Plugins | Sealed engine plus a scaffolded domain | Sealing plugin pages: plugin UI is nearly always modified. Leaving plugins as they are: keeps every upgrade problem. |
| 9 | Tests in an app | Tiered by ownership | Run everything: slow and re-proves identical code. Run nothing: misses composition. |
| 10 | Admission to a package | Incubate in the shell, promote when stable | Package-first: freezes APIs nobody has used yet. Judgment alone: drifts. |
| 11 | Merging on upgrade | Never | Keeping the three-way merge: keeps the machinery behind the field reports. |
| 12 | Rocketpod | Platform-neutral packages and a separate Cloudflare platform package | Ignoring it: hand-porting becomes permanent. Merging the kits now: doubles the scope. |
| 13 | Database role name | One fixed name, a rename supplement on replant | Reading it from the environment: a hidden global that can re-point every policy. Table factories: breaks static table exports. |
| 14 | Sealed routes | Only specification-defined protocol endpoints | No exception: stale security-critical copies. "Plumbing" in general: a matter of opinion, so the boundary erodes. |
| 15 | Shared library versions | Kit catalog by default; a recorded override turns on the affected packages' tests | Kit-owned only: the app waits on the kit. App-owned peer ranges: untested combinations fail in the app first. |
| 16 | Launch | Deprecated for 1.0; re-add later | Carrying a contract for a product that is not live. |
| 17 | Plugin versions | Each plugin versioned on its own, checked against the ledger | Lockstep with the kit: ties every plugin release to a kit release (#176). |
| 18 | Plugin dashboards and similar content | Examples, so scaffolded and app-owned | Sealing them in the engine: they are app content. |
| 19 | Plugin package scope | The author's scope; an app is the author of a plugin it builds | The installing app's scope: the name would differ per app and need translating. |
| 20 | Package granularity | Twelve packages: one wide `kit-core`, knowledge inside `kit-ai`, `kit-agents` apart | Seventeen: every cross-package import becomes ledgered API, and the lint found the fine packages importing each other. Fewer still: an eject of agents should stay small. |
| 21 | Plugin and domain | One unit per id, with an engine and screens; a plugin's engine is sealed, a domain's is the app's | A plugin scaffolding a separate domain: two ids for one capability, and the rules for domains forbid what SSO and sites declare. |
| 22 | Contracts, UI and CLI per context | Stay horizontal (`kit-contracts`, `kit-ui`, `kit-cli`) | Vertical subpaths per context (`kit-agents/contracts`, `/ui`, `/cli`): a smaller eject, but it forces `kit-ui` to split into primitives below every context, and copies almost never touch the infrastructure (§2). Accepted cost: ejecting a context leaves its contracts and components sealed. |
| 23 | Coupling between kit contexts | Events where a queued delivery is enough; hooks where the call is part of the operation | Events only: a hook that rolls back the transaction (membership ended) or fails the operation (suspend) cannot be a queued event. |
| 24 | Contexts inside `kit-ai` | Named groups in the boundary lint (inference, knowledge, conversation, spend), not more packages | Re-cutting into five packages: reverses decision 20. |
| 25 | The composition file | `src/kit.ts`, exporting `kit` | `host.ts`, its first name: collides with the declared plugin entry `@/host/<id>/*`. |
| 26 | Extension points before 1.0 | Four, from the busiest copy (§18, spike 4): narrowing a built-in role, extensible tenant roles, a run-settled hook, a run subject | All seven rows: role-aware feature evaluation and a feature gate on a unit's agents wait until after 1.0. None: the busiest copy would carry standing patches on `kit-core` and `kit-agents`. |
| 27 | Roles | The role matrix is app data, passed in `src/kit.ts` and compiled by the one function that builds every ability; narrowing replaces a cell; CASL conditions are allowed; a plugin grants only on its own subjects and never changes a built-in role; a role the app changed is denied a permission a later release adds until the app reviews it (design: `hybrid-kit-1-0-roles.md`) | Units subtracting with `cannot`: measured not to work in CASL (`manage` still passes, and a later `can` undoes it). Per-tenant roles edited at run time: after 1.0. A recorded patch on `kit-core`: what the design exists to avoid. |
| 28 | Knowledge entity types | The app's bare entity types are retired; every type is prefixed by the domain or plugin that owns it. The replant renames a copy's bare types and their rows. | Keeping them: `kit-ai` would import app code, or need a global filled at load. |
| 29 | Agent registry | The two package files that read the agent registry are fixed in step 6, by the same design as the contracts composers, keeping the agent-key typing. | Leaving the crossing for the codemod. |

## 18. Getting there

### Before Phase A: two spikes (done, 2026-12-01)

Both ran in worktrees and both passed. The prototypes are throwaway branches
(`spike/shared-inversion`, `spike/tooling`); nothing from them is merged.

1. **Shared: works, with changes.** Builders, a one-entry type registry and schemas passed as
   arguments hold up at runtime and in types, and a package typechecks alone. The changes are in
   §8.4: more schemas to move than the three first named, two rules for package code, and agent
   keys leaving the kit's contracts.
2. **Tooling: works.** `drizzle-kit` reads tables from workspace packages with no config change
   (§11). Factory-made Workflow and Durable Object classes deploy (dry run) and run under Miniflare
   (§8.3). `KitDatabase` needs no cast (§8.5). The platform package generates its own Workers
   types (§8.3).

Not covered by either: a full gate on the prototypes, the driver suite under neon, and an agent run
that reaches a model.

**Two more, added after the second review, before steps 6 to 8:**

3. **One context end to end: members.** The block's service (done in step 3), a thin route, the
   UI hook and page over `kit-ui`, the CLI command as a factory, and the conformance test of
   §8.11 with its gate rule. Steps 6 to 8 assume this vertical works; nothing has shown it.
4. **The drift inventory, now.** Run the normaliser over the busiest copy and classify each of
   its edits to kit files, starting with `agents/runtime.ts`: a missing seam, a patch, or a
   business choice. The replant is the design's test and comes last; the inventory is the part of
   it that needs no packages.

### Spike 3, result: members end to end (2026-12-01)

Throwaway branch `spike/members-vertical` (and `-diverge`, `-two-reacts`): the members list
through four real workspace packages and a thin shell, run under Postgres, wrangler dev, Vite dev
and the built CLI. Only the list was sealed; the corners cut are in the branch's report.

**The mechanics hold.** Packages as TypeScript source resolve in every tool with no config
change. The registry augmentation works from a package. The app's database goes into a package
service with no cast, and `drizzle-kit` sees tables in a package. A thin route, a thin page, nav
as data, a CLI command factory and the conformance gate rule all work. A package's Tailwind
classes are generated from an `@source` in its own stylesheet, imported by the app. Hot reload
works for a file in a package. Rewriting the page, reordering the nav and deleting the route's
test needed no edit under `packages/`. A copied-out component kept working.

**What it gets wrong is enforcement.** Every guard looks only at `apps/web/src`, and the app's
`@/` alias resolves inside a package under the app's typecheck and under vitest. Moved code
would run unguarded. So, in order of rework prevented:

1. **Before any code moves, widen every guard to `packages/kit-*`:** the boundary lint's scope,
   the source scans (`unscoped-allowlist`, `driver-results` and the rest of `tests/config`),
   the design lint, the manifest, `shared-imports`, the schema slices, and the plugin-surface
   parser, which must follow `export *` into a package. This is the first task of steps 6 to 8.
2. **Ban the app alias in packages**, and make each package's own typecheck a gate step. An
   import of `@/db/client` from a package passed the app's typecheck and its tests; only the
   package's own typecheck and the Worker build failed.
3. **The codemod (Phase B)** leaves re-export stubs at the old paths; keeps one class identity
   for errors (with a second copy of the error module a 403 became a 500, and a duck-typed
   assertion did not notice); sets `"sideEffects": false` on every package; splits each
   package's entries into server-only and pure (one pure helper from `kit-core`'s main entry
   pulled 865 KB and drizzle into a browser bundle); and moves registry augmentations to the
   declaring module in the package.
4. **The ledger (step 8):** hash the type checker's printed signature, with repo-relative paths
   and sorted members, over the package alone. A syntax-tree hash misses a return type inferred
   through the body. Record each entry's named references, so a change to the actor type flags
   every function that takes it. The actor rule (§14) judges a package's public entry, not every
   export, reads types and not parameter names, and needs a platform actor for global-admin
   services. Run over today's services it fails 265 exported functions in 72 files; many are
   internal helpers that only need to leave the public entry, so that is an upper bound.
5. **§8.11 needs metadata:** each package declares its contracts and sealed callers, a
   conformance test carries a marker naming its contract, and conformance is strict: a response
   with a key the contract does not name fails. Types cannot see a diverged route; the
   conformance test is the only thing that does.
6. **Dependencies (§16):** the one-copy check compares resolved paths and includes React's
   peers. With two Reacts the typecheck and the build both passed, Vite's dedupe hid React, and
   the bundle carried two copies of the query library; only runtime tests failed. The catalog
   covers the query library, the icon set and the CLI's libraries too.
7. **Tests (§12):** a package's database tests need the testkit below them or stay in the shell;
   decide before Phase B. Nothing moved with the packages in the spike for this reason.
8. **§14:** audit contracts for constants an app is told to edit (role labels) before moving
   them. **§8.3:** `kit-cli` and `kit-tools` are Node-typed; "no ambient types" is for
   neutral packages only.

Nothing in the gate enforces the ban on Node-only APIs today, in `src` or in a package: it is
convention plus resolution.


A read-only inventory with the drift normaliser, over the copy with the most commits of its own
to kit files (338, six of them to `agents/runtime.ts`). No copy is named here.

**The design holds where it was expected to.** Of 1,500 files present in both, 610 are identical
and 557 differ only by rename or format, which a whole-file swap removes. There is no edit to MCP,
uploads, observability, budgets or the CLI commands, and none to the internals of the agent loop.
No block needs an eject. Every route, nav item, settings tab and registry edit has a unit slot.

**Three things the plan had wrong or missing.**

1. **The replant is a re-homing job, not a port.** The copy predates domains: about 300 of its own
   files sit inside kit folders (146 under UI paths the package map would sweep into `kit-ui`),
   and its agents are registered as core agents. `/rf-replant` needs a "move the app into a
   domain" step first, and it must decide what is the app's by provenance (was the file in the kit
   at the copy's base version?), never by path.
2. **Thin routes moved policy into blocks, and blocks cannot be narrowed.** The copy restricts the
   built-in member role (a member who only chats). Before, it edited routes it owned. Now the
   services assert their own action, and unit grants only add. Narrowing a built-in role cannot
   be expressed. This is the price of §14's actor rule, and it needs an answer before 1.0: the
   core role matrix as app data, or `cannot` rules from the app's unit, with owner rules as CASL
   conditions and not code.
3. **Four things the model cannot express at all:** an app column on a kit table; narrowing a
   built-in role; a sealed plugin engine that depends on an app domain (so an app-owned plugin
   that reaches into the app is a domain, as CONCEPTS §20 already says); an app value in a closed
   kit enum (roles, file scopes).

**Seams to add before 1.0, by edits removed from this copy.**

| # | Seam | Removes |
|---|---|---|
| 1 | The core role matrix as app data (or `cannot` from a unit); owner and readiness rules as CASL conditions | about 4 source edits and 21 test edits; otherwise a standing patch on `kit-core` |
| 2 | Extensible tenant roles | about 10 source files, 6 tests |
| 3 | A run-settled hook: start follow-up runs once when a run succeeds | about 6 files, 3 tests |
| 4 | A run subject: stored, indexed, listed by, and nudged on each state change | about 5 files; needs a kit column |
| 5 | Role-aware feature evaluation (cohorts ahead of a rollout) | about 5 files, 4 tests |
| 6 | A feature-flag or environment gate on a unit's agents | about 5 files |
| 7 | Smaller: realtime on the agent context, a prompt-transform hook, a tool result summariser, a source prefix on search, unit file scopes, streamed and ranged storage, a constraint-aware unique-violation check, a per-unit notification link, a kill switch and cadence for kit cron tasks | one to three files each |

With seams 3 and 4 and realtime on the context, the copy's diff against `kit-agents` is zero;
without them it is a standing patch over six files and a sealed table.

**Business choices to demote from blocks (§14):** the member role's defaults; the owner rules in
the documents service; who may read AI readiness; the default model; the kit's default chat
prompt; which roster fields a member sees; the security header set; kit cron cadences; brand
rendering in the sign-in card and the nav; the nav badge guard.

**Kit bugs the copy had fixed for itself** (decided 2026-12-01: no 0.51.5; they ship in 1.0.0).
All fourteen were tested against this branch: thirteen were real and are fixed here, each with a
test seen to fail first. One is not a bug: the feature middleware answers 404 on purpose, because
a 403 would confirm a dark feature exists. The session-cookie fix adds one optional variable,
`DEV_COOKIE_SCOPE`; the deployed cookie is unchanged. Unverified against the real services: the
Neon and Resend provisioning fixes, the Workers AI error codes, and the two UI fixes that depend
on a browser's top layer and a phone's width. The list as reported: session cookie scoping when two apps share a host; platform features always empty at
tenant creation; the feature middleware answering 404 where `no_tenant` is 403; unescaped LIKE
wildcards in admin search; hosted-model "capacity" errors treated as terminal; a missing
organisation id in Neon provisioning; doubled DNS record names for a mail subdomain; the UI
bundle check's entry detection; and six component bugs (toast behind a modal, focus on the
destructive button, search input, page header truncation, a nullable field degrading an agent
form, Escape in a modal).

**Tests:** of 83 kit test files the copy edited, about 30 to 35 edits become unnecessary (package
tests never run in an app), about 35 survive as the app's own scaffold tests with no upgrade
conflict, and the rest wait on a seam or a bug fix.

**Also found:** §13 does not say who owns `docs/CONCEPTS.md`, `SETUP.md`, `DEPLOY.md` and the
rules files, and this copy rewrote them as its own (thousands of lines); the normaliser needs a
"matches an older kit release" mode, because text the upgrader never replaced reads as an edit;
the replant must ignore files an old upgrader never added.

Not established: whether domain access plus grants reproduce the copy's per-agent rule exactly;
whether upload targets match its 50 MB streamed upload. Nothing was executed against the copy.

### Phase A: prepare in place on `main`

Ordinary PRs through the ordinary gate, released as 0.52 onward, with feature work continuing.

1. The decision record: the next D-number, `docs/CONCEPTS.md` §13, `POSITIONING.md`, `ADAPTING.md`.
   *Done:* D45 (§22).
2. A boundary lint. Declare the future packages as folder groups with `index.ts` entry points, and
   fail any import that would be illegal between packages or that reaches from a package into the
   shell. From then on every PR respects the 1.0 boundaries.
3. Thin the routes (§8.1) and pages (§8.2).
4. The type inversion in shared (§8.4), in two PRs: first `kit-contracts` with the builders, the
   registry and the five composer modules, with no name an app sees changing; then the schemas
   that embed a composed one. The first also updates `shared-imports`, the kit manifest and the
   plugin-surface parser (which must follow re-exports into workspace packages), and adds the
   per-package typecheck, alone and against a fixture registry.
5. Narrow dependencies, `kit.ts`, dispatch over units, narrow bindings, the platform interface
   and the Cloudflare-only folder group (§8.3, §8.13). Fix the crossings listed in §6.
6. Database typing, the config builder, spreadable relations, runtime names (§8.5, §8.8). Also
   here: the contracts composers and the agent registry stop reading the composed unit list
   (decision 29), and bare knowledge entity types are retired (decision 28).
7. UI assembly and the CSS split (§8.6, §8.7).
8. The ledger with signature hashes and the deprecation rule in kit CI (§10).
9. The guidance split (§13).
10. Remove the Launch contract (see Launch, below).
11. Plugin preparation in both plugin repositories, on their current majors (see below).
12. Roles as app data (decision 27; design and slices in `hybrid-kit-1-0-roles.md`). Not started,
    and not next: it goes **after step 5 is complete and the guards are widened, and before the
    ledger (step 8)**, because it changes the signatures the ledger will freeze (a check that
    takes the row) and the contracts that type a role. Built in this order: the matrix as data;
    conditions for the subjects a chat-only member needs; extensible roles; the conformance suite
    and testkit actors; then the remaining hard-coded rules, which are the riskiest and may slip
    past 1.0. Two requirements beyond the design:
    - **A check cannot be made without the row** for a subject that declares conditions. A rule
      with a condition answers yes when checked without the row, so one forgotten argument
      would quietly widen a role the app narrowed. The kit's check function must not accept
      such a call: a compile error, not a review comment. This lands before the first
      condition does.
    - What stays fixed whatever the matrix says: owner control of the tenant, its members and
      invitations; the last-owner guard; global admin; tenant isolation. Support can only be
      narrowed. A startup check fails closed with a named error.

Existing copies take none of this. They stay on a `0.51` maintenance branch that receives security
and serious fixes only.

### Phase B: the move

On a short-lived branch, re-runnable against current `main`.

- **B1.** A scripted codemod moves the folders into `packages/kit-*`, rewrites imports, and generates
  each `package.json` and hash record. The same codemod is the core of the replant's import
  rewriting, so the kit tests it on itself first. The guards already read packages (step "widen
  every guard", §22); what the codemod must still do for them:
  - Each package: `package.json` named `@rocketflare/kit-<name>` with `typecheck: "tsc --noEmit"`,
    and a tsconfig extending `tsconfig.base.json` with no `paths`, no `baseUrl` and an explicit
    `types` (`[]`; the Workers types only in `kit-platform-cloudflare`). `package-typecheck.test.ts`
    fails anything else. Exports follow the entry rule `source-roots.mjs` resolves
    (`@rocketflare/kit-x/y` → `src/y.ts` or `src/y/index.ts`).
  - Rewrite every `@/`, `@testkit` and relative import that leaves a package: the Vite/Vitest
    boundary plugin and the lint's `escapes` refuse them. A package's own tests reach the harness
    through the test kit's package name, not `@testkit`.
  - Rewrite the path-keyed guards, which name files rather than scan roots: the package map's
    globs and `kit-ai`'s context globs (`kit-packages.mjs`; a package file is already placed by
    its directory, its context still by glob); `driver-results`' exempt `src/db/client.ts`; the
    `unscoped-allowlist` keys; `schema-slices` (`db/schema/pkg/*.ts` and the barrel's lines); the
    composition tests that read named files (`platform-ai`, `platform-jobs`, `agent-directory`,
    `plugin-context-platform`); `ui-sources`' `@source` globs, one per UI package (step 7).
  - The surface parser's `DECLARED_PACKAGE_ENTRIES` (`kit-sdk`, `kit-contracts`, `kit-testkit`
    `src/`) are a guess at the plugin-facing packages: settle them, and whether the published
    names become package names, before the plugin API doc is regenerated.
  - `UI_PACKAGES` (`kit-ui`) and `CONTRACT_PACKAGES` (`kit-contracts`) in `source-roots.mjs` name
    the packages the design lint and `shared-imports` treat specially; change them there if the
    split differs.
  - kit-ui's `package.json` (step 7 U8): `exports` generated from `KIT_UI_ENTRIES`
    (`scripts/lib/kit-packages.mjs`), one key each, `"./<entry>": "./src/<entry>.ts(x)"` or
    `"./src/<entry>/index.ts"` for an area barrel (`./components/shared`), plus
    `"./styles.css": "./src/styles/kit.css"` (`KIT_UI_STYLESHEET`); no `./*` wildcard, and an entry
    whose file is missing stops the codemod. `"sideEffects": ["**/*.css"]` (`false` would let a
    bundler drop the stylesheet import). `peerDependencies` for every `UI_SHARED_LIBRARIES` name
    kit-ui imports (today `react`, `react-dom`, `react-router`, `@tanstack/react-query`, `zustand`,
    `zod`, `@heroicons/react`, `@casl/ability`), each also a `devDependency` on the catalog
    version; its own libraries (`react-markdown`, `remark-gfm`, `date-fns`) are plain
    `dependencies`. `ui-single-copy.test.ts` then checks it live.
  - Imports of kit-ui: every `@/ui/<entry>` outside kit-ui becomes `@rocketflare/kit-ui/<entry>`,
    and `./styles/kit.css` in `index.css` becomes `@rocketflare/kit-ui/styles.css`. An import of a
    kit-ui file that is NOT an entry is an `internal` baseline line
    (`scripts/kit-boundaries-internal-baseline.txt`, empty at U8): the codemod refuses to run
    while it has one, since no rewrite of it resolves; the fix is by hand (import the module that
    offers it, or list the module). The same rule rewrites a replanted copy's pages: a copy page
    importing a part gets a TODO and the replant's inventory lists it. kit-ui's own tests
    (`tests/ui/`) are out of the lint's scope and may import any kit-ui file: they move with the
    package and import it relatively.
  - `apps/web/vite.config.ts`'s start-up rule (U8) names no path, so it survives the move; the
    `vendor` group's `node_modules` test still matches once kit-ui is a workspace link resolved
    to `packages/kit-ui/src` (it is NOT under `node_modules`, so kit-ui's eager code stays in the
    entry). Check the printed start-up set after the move: `check-ui-bundle` holds the ceilings.
  - **The carrier registration per package** (step 6 §6, "The carrier caveat"; measured at step 6
    S9d). In the app's program `src/env.ts` registers the app's schema and config, so a carrier
    (`c.get('db')`, `c.get('config')`, `JobContext`, `TaskContext`, `HomeContext`,
    `PluginContext`, `AgentContext`, `testHost.config(env)`) fits every package's view. A package
    compiled alone has no `src/env.ts`: `Database` falls back to kit-core's schema and `AppConfig`
    to `CoreConfig`. Measured by removing the two registrations from the whole program, 42 package
    files above kit-core then fail (kit-core none):
    - kit-ai (17): `queues/handlers/{chat-compact,document-contextualize,document-convert,document-index,document-reembed,knowledge-extract}.ts`,
      `routes/agui.ts`, `services/ai/{chat-turn,document-visibility,home-sections,home-spend,kit-unit,upload-target}.ts`,
      `services/ai/tools/{index,get-document,lookup-facts,search-knowledge}.ts`;
    - kit-agents (5): `services/agents/{inventory,kit-unit,run-stream,triggers}.ts`,
      `workflows/agent-run-body.ts`;
    - kit-mcp (3): `routes/{mcp,oauth}.ts`, `services/mcp/kit-unit.ts`;
    - kit-platform-cloudflare (1): `api/workflows/agent-run.ts` (config only);
    - kit-sdk (5): `plugins/api/{agent-runs,ai,chat,emit,knowledge}.ts`;
    - kit-testkit (2): `tests/helpers/{agent-runs,mcp}.ts` (config only: `testHost.config(env)`);
    - kit-tools (2): `scripts/lib/{agent-replay,seed}.ts`;
    - kit-evals (7): `apps/evals/kit/{agent-target,chat-target,facts,fixtures,judge-harness,retrieval,skill-target}.ts`.

    The fix the design recommends, a test-only `declare module` in each package's alone program
    (as the fixture registry does for units), was then tried in the same whole program, one
    registration at a time, and is enough:

    | Package's alone program | `DatabaseRegistry.schema` | `ConfigRegistry.config` | Result |
    |---|---|---|---|
    | kit-core | none (the fallback) | none (the fallback) | kit-core compiles |
    | kit-ai | `AiSchema` | `AiConfig` | kit-core and kit-ai compile |
    | kit-agents | `AgentsSchema` | `AgentsConfig` | kit-core, kit-ai, kit-agents compile |
    | kit-mcp | `McpSchema` | `McpConfig & AgentsConfig` | every kit package compiles |
    | kit-platform-cloudflare, kit-sdk, kit-testkit, kit-tools, kit-evals | `McpSchema` | `McpConfig & AgentsConfig` | every kit package compiles |

    kit-mcp needs `McpConfig & AgentsConfig`, not `McpConfig`: the configs do not stack as the
    views do (`McpConfig = CoreConfig & McpSliceConfig`), and with `McpConfig` alone kit-mcp
    compiles but the kit-ai and kit-agents sources its program reaches (12 and 2 files) do not; a
    no-build workspace typechecks a dependency's source in the dependant's program. The codemod
    writes one `src/registry.test-d.ts` (or the name the package typecheck settles) per package
    above kit-core with those two lines, included by the package's tsconfig and never by its
    exports, and `package-typecheck.test.ts` checks it is there. Not tried: the real per-package
    tsconfig (the simulation kept every file in one program; a file's errors depend only on its
    own reads, so the per-file lists stand).
  - B3: a plugin package's anchor (`packages/plugin-<id>/plugin.json`) — the plugin tooling still
    writes `apps/web/src/plugins/<id>/plugin.json`; the installed-plugin check, the surface parser
    and the units check already read `packages/plugin-*`.
- **B2.** `kit:verify`, `kit:copy-out`, `kit:patch`, `kit:eject`; the guard's sealed tier; the new
  upgrader (§16); SQL supplements.
- **B3.** Move the plugins in both repositories ("Plugins: moving the two repositories", below).
- **B4.** `/rf-replant`, piloted on the lightest copy.
- **B5.** Release 1.0.

Afterwards: npm publishing as an option (see #201); Workflows that call agents as steps, with a
Workflow slot for domains (see #306).

### Replant: how an existing copy crosses

**Built since this was written.** The guide a person reads is `docs/REPLANT.md`; the tooling is
`node scripts/replant.mjs` with the `rf-replant` skill (both kit-only); what was built, measured
and corrected is in `hybrid-kit-1-0-phase-b4.md` (its As-built entries). Where this section and
those entries differ, they are right: carried migrations have their role name rewritten, the role
is renamed by the role phase, and ten file names below have moved.

There is no in-place upgrader for the hop to 1.0. `kit:upgrade` refuses it (§22, "1.0.0 is exempt
from upgrading"), and the refusal and the 1.0.0 note point here through `REPLANT_GUIDE` until
`/rf-replant` ships.

1. In the same repository, on a new branch, a fresh 1.0 tree replaces the old one. History, CI and
   deploy setup stay.
2. The copy's `migrations/` folder carries over whole. `db:generate` emits one migration for the
   difference from the 1.0 schema. No production data moves.
3. A shipped `/rf-replant` skill inventories the old copy with the drift normaliser (the logic of
   `scripts/upgrade-drift.mjs`, which left the 1.0 tree with the 0.x upgrader and is read from
   the `v0.52.3` tag when the replant is built):
   - identical to the kit: dropped;
   - the app's own: carried over, imports rewritten;
   - a kit file the app edited: listed with its diff, to re-apply against the new shell or turn
     into a copy-out, patch or eject.
4. Tomls, bindings and `.rocketflare.json` names carry over mechanically.
   - Before `db:generate`, the skill reads the old copy's `surfaces`. A feature the copy deleted
     (agents, knowledge, chat) is left out of `kit.ts` and the schema barrel, or the migration
     would recreate tables the copy dropped.
   - The role-rename supplement (§11) is added.
   - The entity-type supplement (decision 28) is added when the old copy registered types in
     `APP_ENTITY_TYPES`: each moves to the domain that owns it as `<domain id>.<name>` (its `refs`
     too), and one transaction renames the stored rows in the five places a type lives —
     `knowledge_entities.type` and `.promoted_type`, `knowledge_facts.entity_type`,
     `knowledge_value_judgements.entity_type`, and the middle segment of
     `knowledge_facts.value_ref` (`<kind>:<type>:<id>`). `renameEntityTypesSql`
     (`scripts/lib/replant-entity-types.mjs`) writes it from the list of renames, and
     `tests/kit-only/replant-entity-types.test.ts` runs it on real rows
     (`hybrid-kit-1-0-step-6.md` §3). Saved entity links and the entity cards in old transcripts
     keep the bare name and open on a 400.
   - The theme names go back to the fixed `rocketflare-light` / `rocketflare-dark` (step 7 U6;
     the rename wrote `<slug>-light` / `<slug>-dark` before). Mechanical, in the copy's own
     files: the two `name:` lines of `apps/web/src/shared/theme-tokens.css`, the two
     `[data-theme]` selectors of `apps/web/src/ui/theme.css` (of `ui/index.css` in a copy older
     than the CSS split), `data-theme` on `<html>` in `apps/web/src/ui/index.html`, and the
     names in `apps/web/tests/ui/theme-toggle.test.tsx`; `ThemeToggle.tsx` and
     `public/assets/theme-init.js` come from kit-ui and the new shell. **Installed plugins too:**
     `pnpm plugin add` translated a plugin's text into the copy's names, so the analytics plugin
     carries `<slug>-light` / `<slug>-dark` in `ui/drizzle-cube-theme.css`,
     `ui/components/CubeClientProvider.tsx` and a ui test; rename those or reinstall the plugin
     with the 1.0 tooling. `grep -rn "<slug>-light\|<slug>-dark"` over `apps/web` finds every
     one; `tests/config/theme-names.test.ts` then holds them. `docs/design/brand.css` matches by
     suffix and needs nothing. People's saved theme falls back to their OS preference once.
   - The brand becomes the copy's own files (step 7 U3). `apps/web/src/brand.ts` is written from
     the old copy: `name` its display name (the old `APP_NAME` in `ui/hooks/useAppInfo.ts`),
     `tagline` its `LOGIN_PANEL.tagline` (`ui/lib/login-panel.ts`), `devAccountDomain` the domain
     of its `admin@…` entry in `ui/lib/dev-accounts.ts`, so its seeded global admin keeps
     matching. The mark the copy drew inside `ui/components/shared/LogoMark.tsx` goes to
     `ui/brand/BrandMark.tsx`; its `ui/components/LoginArt.tsx` to `ui/brand/LoginArt.tsx`; its
     `.login-art*` rules to the end of `ui/index.css`; a copy whose `LOGIN_PANEL.art` was not
     `rocket` sets `loginPanelArt` in `ui/brand/index.ts`. `LogoMark.tsx`, `useAppInfo.ts`,
     `dev-accounts.ts` and `AuthCard.tsx` come from kit-ui unedited; `login-panel.ts` is gone. The
     old copy's `.rocketflare.json` `manual` entry for `LogoMark.tsx` becomes `src/brand.ts` and
     `ui/brand/**`. A drift-normaliser hit on any of the four kit files is a brand value to move,
     not a local edit to keep.
   - **Runtime names** (step 6 S8, `hybrid-kit-1-0-step-6.md` §11 "S8"). `slug` is added to
     `apps/web/src/brand.ts` from `.rocketflare.json` `app.slug`; `src/config.ts` passes
     `APP_SLUG: BRAND.slug` (with `APP_NAME` and `EMAIL_FROM` from `BRAND.name`). The jobs queue
     the consumer takes is then `<slug>-jobs`, which the old tomls already name; new API keys
     still start `<snake>_`, and keys already issued keep working (verified by hash). The CLI's
     `NAMES` literal in `apps/cli/src/cli.ts` is written from the old copy's `ENV_PREFIX` and
     `CONFIG_DIR_NAME` (`apps/cli/src/config.ts`) and its `package.json` `bin`, so a logged-in
     user and exported `<UPPER>_*` variables keep working. Four kit names return to the kit's:
     - span attributes and Symbols go from `<slug>.*` to `rocketflare.*`. Spans recorded before
       no longer match a `traces` agent filter and age out with span retention; a trace
       backend's saved queries on `<slug>.*` need editing. Process-internal Symbols need nothing;
     - the signed-state HKDF label goes from `<slug>:signed-state:v1` to
       `rocketflare:signed-state:v1`: a signed state issued in the minutes before the deploy (an
       OAuth or SAML round trip in flight) fails once and is started again. Nothing stored;
     - the eval targets go from `<slug>-{agent,chat,facts,judge,retrieval,skill}` to
       `rocketflare-*`. Eval baselines key on suite and case, not target, so none is re-recorded
       (step 6 §5 said they would be);
     - the tooling switches go from `<UPPER>_{BOOTSTRAP_SKIP,ALLOW_ROOT,GUARD,UPDATE_CHECK,…}` to
       `ROCKETFLARE_*`: a CI job or shell profile that sets one renames it.
   - **Roles** (step 12; the app's guide is `docs/ROLES.md`). No kit permission file or kit role
     test is carried over: the drift normaliser lists each edit, and each becomes app data.
     - An edit to the old matrix in `permissions/abilities.ts` (`rolePermissions`,
       `ADMIN_MANAGED`, `MEMBER_READABLE`, an appended `cannot`) becomes cells in `src/kit.ts`
       (`withCells`); a removed action is the cell without it.
     - An edit to an owner check in a run, document or file service (`ownerUserId`,
       `requestedByUserId`, `canSeeRun`), a startable-agent list or a roster column list becomes a
       conditional cell or a roster field rule. A document READ narrowed to its owner has no form
       yet: it stays a recorded patch on `kit-core`.
     - An edit that compared role names (`isAdminLevel`, `role === 'admin'`, `IN ('owner',
       'admin')`) becomes a cell or `withProperties` (`seesAllRows`). The owner backstops and the
       support row are not expressible and need none.
     - A role added by editing enums (`MEMBERSHIP_ROLES`, `tenantRoleSchema`, `ROLE_LABELS`, the
       rank tables, the matrix) is declared once in `APP_ROLES` (`packages/shared/src/units.ts`,
       same key, a `like` base, a rank below owner's 300) and its cells given with `withCells`;
       the enum edits go. No data migration: roles are text and the stored key is the same. A
       stored role the app no longer declares grants nothing and stays repairable in People.
     - The app's own nouns written into the core matrix move to their domain's `grants`
       (`checkMatrix` refuses a cell on a non-core subject).
     - A relabelled built-in role ("Manager" for `admin` in `ROLE_LABELS`) has no setting: it stays
       a recorded patch (`BUILT_IN_ROLE_CONTRACTS`) until one exists. A role that runs ahead of a
       rollout (role-aware feature evaluation, seam 5) stays a recorded patch on
       `permissions/features.ts`.
     - Kit tests the copy edited for its matrix are dropped (the kit's pin its default cells
       themselves); the copy's own matrix test becomes `pnpm web roles:table` (commit
       `docs/roles-table.md`) and the roles conformance suite, which `/rf-replant` runs before the
       gate. `checkMatrix` refuses at start what the old copy could hold and 1.0 cannot (a role
       governing the organisation, support widened, a condition the SQL cannot translate); the
       replant stops on it and asks.
   - **Still the copy's own, by decision (S8 stopped on them):** the RLS role `<snake>_app`, the
     test-database stamp `<slug>-test-checkout:` and the demo seed's salt `<slug>-demo:`. The
     role-rename supplement above does not work as written: `db:migrate` runs
     `db-roles.ts --phase=role` before `migrate.ts`, and the 1.0 role phase creates
     `rocketflare_app` when it is missing, so the supplement's `ALTER ROLE <slug>_app RENAME TO
     rocketflare_app` then fails ("role already exists"). Open question 14 (§21).
   - **Guidance** (step 9, `hybrid-kit-1-0-step-9.md` §2.15). No kit guidance file is carried
     over: the 1.0 tree brings every `KIT.md`, `.claude/rules/kit/`, the `rf-*` skills and the kit
     documents. The copy's own text in each old guidance file is separated from the kit's by
     `scripts/lib/guidance-split.mjs` (a block equal to a block of ANY kit release up to the
     copy's pin, translated, is the kit's: the "matches an older kit release" mode) and written to
     the app's file: an old `CLAUDE.md`'s into the same directory's `CLAUDE.md` below `@KIT.md`,
     an old `.claude/rules/<name>.md`'s into `.claude/rules/app/<name>.md` with the same `paths:`,
     an old kit document's into `docs/app/<name>.md`, an edited `rf-*` skill file's into
     `docs/app/kit-edits/` for a person to make into an own skill. Text resembling a kit line goes
     into an HTML comment for review. The app's own skills, rules and plugin `CLAUDE.md` files
     carry over whole. Two things the replant adds: it lists every app file the separation leaves
     over 40,000 characters, with its largest sections (the busiest copy's `ui/CLAUDE.md` holds
     about 119k characters of its own), to split by directory; and it skips kit guidance files an
     old upgrader never added (that copy lacks twelve and its settings file), which the fresh tree
     brings.
5. Acceptance is the app's own tests and a deployed staging check, before the branch replaces main.
6. The lightest copy goes first; the most-edited goes last.

The replant is also the design's test: if an app's functionality cannot be lifted onto the blocks
cleanly, the blocks are wrong, and the first copy will show it.

### Launch

Launch is not live, so 1.0 does not carry its contract. `launch.kit.json` and
`scripts/kit-check.mjs` are deprecated and removed during Phase A, with the references to them in
`CLAUDE.md` and `docs/CONCEPTS.md` §13. Launch can be re-added later against the 1.0 shape.

For whoever re-adds it, the fields that no longer fit: `scaffold.init` (the rename moves into
`kit-tools`), `declaredConfig.pluginManifests` (engines move to `packages/plugin-<id>/`),
`database.rlsRole` (now a fixed name), `plugins.add` (changes the lockfile, against a frozen
install), and `upgrade` (must tell a pre-1.0 copy from a 1.0 one).

### Plugins: moving the two repositories

Eleven plugins move: nine in the public repository (analytics, connectors, freeagent,
global-search, guide, inbox, issue-reports, m365, web-knowledge; versions 3.14 to 3.17) and two in
the commercial one (sites 0.11, sso 0.12). The kit's own reference plugin, `example-feature`, is a
twelfth and goes first.

**During Phase A the plugins must keep working, untouched.** The kit's in-place refactors keep the
declared plugin entries (`@/plugins/api` and its siblings) stable. `plugin-matrix.yml` in both
repositories runs against kit `main` and is the alarm if a refactor breaks one. A kit PR that
would change a declared entry waits for Phase B.

**Preparation each plugin can ship early, on its current major, against the 0.5x kit:**

1. Thin its routes: logic and access checks move into its services.
2. Thin its pages: reusable parts become components that import only declared entries.
3. Replace any direct Cloudflare API use with the kit's context.
4. Sort every file into engine or scaffold, recorded in the manifest, so the Phase B move is
   mechanical. Dashboard definitions are examples.
5. Split its tests the same way.

`plugin check` gains these as warnings during Phase A and as failures in Phase B.

**Phase B, per plugin, in both repositories:**

1. Run the kit's codemod: three mirrored trees become one `packages/plugin-<id>` with a
   `package.json`, subpath exports (server, ui, contracts, cli) and a `scaffold/` folder; imports
   are rewritten to the kit's packages.
2. Third-party dependencies move into the plugin's `package.json`, on the kit's catalog.
3. The manifest changes: package and scaffold in place of `paths`, `anchor` and `registries`;
   `uses` checked by signature hash; the plugin's own public API declared and ledgered;
   `minKit` kept only as a readable floor.
4. Release a new major. Plugins keep their own versions, independent of the kit and of each other.

**Order:**

1. `example-feature`, in the kit repository, proves the codemod and the scaffold-as-domain step.
2. `sso`: nearly all engine, and the real consumer of the identity seam.
3. `analytics`: the largest mixed plugin (cubes, tools, jobs, dashboards, 13 UI files).
4. The other eight public plugins.
5. `sites` last: it has separate admin and site bundles and the most page-like content.

**Tooling that changes in both plugin repositories:**

- `plugin-matrix.yml` tests against the kit's ledger, not a `minKit` floor plus the newest kit.
- `release-plugin.mjs` writes two kinds of note: an export change in the engine, and a change to
  the scaffold, which an app applies by choice.
- `pnpm plugin list --available` reads the new manifest shape.
- The translator that rewrites `@rocketflare` to `@rocketpod` is retired; packages keep one name.

**The old majors stay** for apps on the 0.51 kit and take security fixes only, on the same terms
as the kit's maintenance branch.

**Replant and plugins.** For each plugin a copy has installed, `/rf-replant`:

1. removes the old plugin trees and runs `plugin add` at the new major;
2. keeps the plugin's tables: prefixes don't change, so `db:generate` emits nothing for them;
3. takes the copy's edits to plugin files, found by the same inventory, and re-applies them in the
   scaffolded domain, which the copy now owns;
4. keeps an app-owned plugin (one the copy wrote, with no upstream) as a unit with an unsealed
   engine: `packages/plugin-<id>` in the app's scope plus its screens, as "A plugin that starts
   life inside an app" describes. It already follows the plugin rules, so nothing is flattened.

**Scope names.** A plugin's package takes its author's scope. Kit plugins are
`@rocketflare/plugin-*`; a vendor's are `@vendor/plugin-*`. The name is the same in every app that
installs it, so the package stays byte-identical.

### A plugin that starts life inside an app

An app builder will often build a capability in their own app first and only later take it out for
use elsewhere. The model has to make that a small step, not a rewrite.

- **In the app,** the capability is one unit: an app-owned package, `packages/plugin-<id>`, named
  in the app's scope (`@acme/plugin-quoting`), as its engine, plus its screens under
  `apps/web/src/<id>/`. The app is the author, so the app's scope is the author's scope. The package is not
  sealed: the app edits it freely.
- **It follows the plugin rules from the start,** checked by `plugin check` and the boundary lint
  even though it has no upstream: it imports the kit's packages and never the app's shell, its
  pages are thin, its components import only public exports, and its tables, job types and routes
  carry its id.
- **Taking it out** is `plugin export <id>` (the command exists today; it no longer needs to
  reverse the rename, because names are not translated). The package becomes the engine as it
  stands, and the domain becomes its `scaffold/`. The result goes to a plugin repository under the
  same name.
- **Other apps** install it sealed, as `@acme/plugin-quoting`, with the scaffold written as their
  own domain.
- **The original app** can re-seal its copy once the published version matches, and from then on
  takes upgrades like any other installer. Its domain stays its own.
- **A plain domain can be promoted** the same way: its services, tables and components move into a
  new `packages/plugin-<id>`, and its routes and pages stay behind as the domain. This is the move
  CONCEPTS §20 describes.

Two words to keep apart: *eject* in this plan means unsealing a block in place (§9); taking a
plugin out of an app for reuse is *export*.

## 19. How we will know it works

- `pnpm gate` green at every step; `kit:verify` included from Phase B.
- **Shell freedom:** in a scratch app, delete the chat page and route, rewrite the members page,
  reorder the nav. The gate passes with no edit under `packages/`.
- **Tamper:** a hand edit to a sealed file fails `kit:verify`; an agent edit is refused by the
  guard.
- **Exit:** a fully ejected scratch app passes the gate with the kit tooling removed.
- **Upgrade:** a scratch app with touched and untouched scaffold files, one patch, one copy-out
  and one ejected package takes a release with no merge, and the report lists exactly the touched items.
- **Database:** an existing copy's database takes the replant migration without data loss;
  supplements land in order.
- **Plugins:** the plugin matrix passes; the commercial SSO plugin compiles against the ledger.
- **Replant:** one real copy crosses, its own tests pass, and it runs on staging.

## 20. Risks and things not yet proven

| Risk | Note |
|---|---|
| Inverting shared | Prototyped (§8.4). Left: about 14 embedded schemas to move, and the plugin-surface parser. |
| Package source checked under each app's registry | A package can typecheck in the kit and fail in an app. The fixture-registry typecheck is the control (§8.4). |
| Package order | Corrected once already by the lint (§6). About 650 crossing imports are baselined, half of them Cloudflare types reached through `AppBindings`. |
| Platform interface leaks | Kept to what Rocketpod already matches (§8.13). |
| Database typing across packages | No cast needed (§8.5). A `with:` over a shell-only relation fails silently. |
| The public API grows or freezes too early | The admission rule (§14) and the ledger are the controls. Step 8 narrowed it before 1.0 fixes the promise: public ledger rows 4224 → 3558. |
| Routes get fat again | Answered in step 8: the actor rule (§14, a ratchet in `kit:boundaries`) and the route conformance suites, one per area, over the app. |
| An app deletes a test for a route it kept | Accepted; the invariants are in the blocks (§12). |
| Replant effort on a heavily edited copy | Unknown until the pilot. Likely a day or more of agent-driven work. |
| Phase A length | Many PRs across the whole tree while features continue. The boundary lint keeps new work from adding to it. |
| Copies parked on 0.51 | They miss features until they replant. A maintenance branch must be kept alive. |
| Plugins break during Phase A | The declared entries stay stable; both plugin matrices run against kit `main`. |
| Eleven plugins to restructure | Preparation ships early on current majors; `sites` is the hardest. |
| Shared Postgres server | The fixed role name allows one app per server (§11). |

## 21. Open questions

1. ~~Does the shared inversion work?~~ Yes, with the changes in §8.4.
2. ~~How is "routes stay thin" enforced after 1.0~~ Answered: no export touches tenant data
   without an actor (§14), checked by the ledger tooling.
3. Does copy-out make sense for any server export, or is it UI only?
4. What exactly does a package's composition smoke contain, and how long may it take?
5. ~~`kit:patch` on a table definition~~ Answered: `db:generate` diffs against the patched
   schema; the upgrader warns when a supplement touches a patched package's table (§11).
6. Should a copied-out file be offered a refresh when the app has not changed it since copying?
6a. ~~"Example" already means the `kind: "example"` surfaces (`example-hr`), and "surface" means
    both a manifest surface and the export surface.~~ Answered by the owner: **example** is demo
    content an app deletes or replaces; **scaffold** is what the app is given to own and edit
    (the kit's routes and pages, and a plugin's); **surface** is only a manifest part the upgrader
    ports or skips; **public API** is the names a kit package exports. Recorded in D45
    (`docs/CONCEPTS.md` §13) and §4; the guidance and these plans use the words that way.
7. What is the maintenance policy for the 0.51 line, and for how long?
8. How do apps the maintainers cannot see report which exports they patch or copy out, so the
   demotion signal in §14 works?
9. Positioning: how is "copy, don't import" restated publicly?
10. ~~Tailwind scanning of domain UI~~ Confirmed by the review as a bug today:
    `ui/index.css:12-18` has no `@source` for domain UI, and `vite.config.ts:81-87` leaves
    `src/<domain>/ui` out of the watch list, so domain UI edits don't hot-reload either. Fix now,
    independent of this plan.
11. ~~§8.11~~ The review supports it. *As built (step 8):* the suites live in the test kit
    (`@testkit/conformance/*`), one per contract, and the app's own test files run them over its
    host; nothing opts a route out, and a copied-out route keeps its area's suite.
12. ~~Ambient Workers types~~ Answered: the platform package generates its own runtime types
    file, and no source file references it (§8.3).
13. ~~Which of ai, knowledge and budgets merge?~~ Answered: knowledge is part of `kit-ai` (§6).
    Budgets still needs its neutral engine.
14. **The fixed RLS role at replant (step 6 S8).** Decision 13 fixes the role as
    `rocketflare_app` and renames a copy's `<slug>_app` with a supplement, but the role phase of
    `db:migrate` runs before any migration and creates `rocketflare_app` first, so the rename
    fails. Options: (a) the role phase renames an existing `<snake>_app` when `rocketflare_app`
    is missing (it needs the old name: `.rocketflare.json` `app`); (b) the replant runs the
    supplement by hand before the first 1.0 `db:migrate`; (c) the role stays the app's, read
    from the app's schema barrel, which also lifts the one-app-per-server limit. To settle with
    it: an enforce-mode `APP_DATABASE_URL` names the role, a role rename clears an MD5 password,
    and `launch.kit.json` `rlsRole` is `{slug_snake}_app`. S8 left `APP_ROLE` translated and
    allowlisted (`runtime-names-guard.test.ts`, `STOPPED`).

## 22. Progress

Updated 2026-12-05. This section is the handover: read "Where the work is", "What is left, in
order" and "Waiting on the owner" first when picking the work up. The dated entries further down
are the record of how each slice was built; where an older paragraph and these three disagree,
these three are right.

### Where the work is

- **Everything is built and green; nothing is in flight.** No agent is running, no worktree
  other than the two integration ones exists, and no local branch is waiting to merge.
- **Two integration branches, two draft pull requests, stacked:**
  - `kit/1.0-phase-a` (worktree `~/work/rf-phase-a`), PR #310 into `main`: Phase A, the
    preparation in place.
  - `kit/1.0-phase-b` (worktree `~/work/rf-phase-b`), PR #323 into `kit/1.0-phase-a`: Phases
    B1, B2, the kit side of B3, and the B4 replant tooling. Its tip on 2026-12-05 is
    `bfe2852b`, 360 commits ahead of Phase A, green in CI on all six jobs (Gate; Kit checks;
    Gate on a renamed copy; the same with every example removed; the same with every package
    ejected; Gate with the CI plugins).
  - Neither is merged without the owner.
- **`main` is the 0.52 line**, at 0.52.3. Both branches hold it.
- **What the tree is now:** thirteen sealed packages under `packages/` (the twelve `kit-*` and
  `plugin-example-feature`) with `packages/shared` (the app's contracts), and a scaffold the
  app owns under `apps/`. `docs/CONCEPTS.md` §13 is the description to read; each package has
  a `README.md` of one fixed shape.
- **How each slice was built** (unchanged, and the way to continue): a sub-agent (Opus) in its
  own worktree `~/work/rf-<name>` on a local branch cut from `kit/1.0-phase-b`; it commits
  locally and never pushes; the orchestrator merges `--no-ff`, resolves, regenerates, runs the
  checks and the gate, pushes, waits for CI, records the slice in this section, and removes the
  worktree and branch. A slice that can damage a user's tree gets an attacking review by a
  fresh agent before it counts as done.
- **The routine after a merge**, in order: `pnpm install --frozen-lockfile`; `pnpm kit:ledger`
  (it writes the API table too); `node packages/kit-tools/bin/plugin-api-doc.mjs`;
  `pnpm plugin export example-feature --in-place`; `pnpm kit:ledger` again if that changed
  anything; `pnpm kit:manifest`; then `pnpm kit:verify`, `pnpm kit:ledger --check` and
  `--registries`, `pnpm kit:boundaries`, `pnpm kit:thin-pages`, the plugin API doc with
  `--check`, `node packages/kit-tools/bin/release-check.mjs --unreleased --base
  kit/1.0-phase-a`, `node packages/kit-tools/bin/test-tiers.mjs`, `pnpm plugin check
  example-feature`, `gitleaks git --no-banner`, and the full `pnpm gate` when no agent is
  using the machine. `packages/kit-tools/release.json` conflicts on every parallel merge: take
  either side and regenerate. Never run tests with `pnpm -s`.
- **Documents in this folder:** this plan; `hybrid-kit-1-0-phase-b1.md` and `-b1-tree.md` (the
  move and the layout, generated); `hybrid-kit-1-0-phase-b2.md` (tools, tests, ownership, the
  upgrader); `hybrid-kit-1-0-phase-b3.md` (plugins as packages); `hybrid-kit-1-0-phase-b4.md`
  (the replant). Each opens with the owner's settled decisions and ends with an "As built" entry
  per slice: what was built, measured, not verified. The step documents (`-step-5` to
  `-step-11`, `-roles`) and the two reviews are Phase A's.
- **For a person or an agent using the result:** `docs/CONCEPTS.md` §13 and §16;
  `docs/REPLANT.md`; the skills `rf-upgrade`, `rf-plugin`, `rf-how-do-i`, `rf-replant`
  (kit-only); `CONTRIBUTING.md` for a kit contributor (the routine above, the replant
  commands). Kit-only guidance an agent loads here: `.claude/rules/kit-maintainer.md`.

### What is built

| Phase | What | State |
|---|---|---|
| A | Seams, the ledger, guards, roles as app data, in place on 0.52 | Built (PR #310) |
| B1 | Kit code in sealed packages; the layout as data; the AI unit split in three | Built |
| B2 | Tools, test kit and eval kit as packages; tests in their packages; `kit:verify`, the lock and the release manifest; `kit:own`; the guard's sealed tier; gate tiers; the 1.x upgrader; the exit proof; docs. The ownership commands and the upgrader passed an attacking review | Built |
| B3, kit side | kit-sdk forms of the app-written plugin API; assembly helpers; plugin packages sealed, verified and owned; the API hash table; `plugin convert`; `plugin add/upgrade/remove` for packages (attack-reviewed); the example as a package | Built |
| B4, tooling | `node scripts/replant.mjs` (check, inventory, plant, carry, rewrite, guidance, tests, plugins, next, done, finish, status, refresh, and the database's carry-migrations, db-check, parity), the `rf-replant` skill, `docs/REPLANT.md`, the database runbook; rehearsed end to end on a scratch copy shaped like a middle-to-heavy real one | Built: ready for a supervised pilot |
| Alongside | Five app seams (nav badges, user-menu links, the side nav model, response headers and `NO_INDEX`, the knowledge filter); slow tests fixed at the cause; mount middleware runs once; tree plugins' tests load in any order; package tests hold in any app; the tree lock; the route conformance waiver | Built |

### What is left, in order

Each step names who starts it. "The owner" means a go-ahead at the time, not a standing one.

1. **A 0.52.4 back-port (the owner decides).** Released 0.52.3 registers each mount's middleware
   on both `prefix` and `prefix/*`; in Hono the second also matches the first, so a request to a
   mount's own path (every list route) runs auth, the unit door and the feature gate twice, and
   a public mount's rate limit and the MCP consent limit count each request double. Fixed on
   the 1.0 branch (`apps/web/src/api/index.ts`, kit-core's `public-mounts.ts`, kit-mcp's
   `oauth-router.ts`; test `apps/web/tests/api/mount-middleware-once.test.ts`; note
   `docs/upgrades/unreleased/mount-middleware-once.md`). A back-port is a small change on
   `main`'s tree shape (the files are at their 0.x paths there), then the usual 0.x release.
2. **Before PR #310 merges:** cut a `0.52` maintenance branch from the last 0.52 tag (after the
   merge `main` can no longer cut a 0.x release). Then merge #310, then #323 (the owner).
3. **The pilot replant (the owner starts it; nothing on a real copy is pushed, and no
   production database is touched, without a further go-ahead).** Order by effort, lightest
   first, letters as in `hybrid-kit-1-0-phase-b4.md` Part 1: E, G, B, F, I, H, A, D, C.
   1. `node scripts/replant.mjs inventory <copy>` (read-only; add
      `--plugin-source <plugins checkout>` or plugin edits are missed) and show the owner its
      table before anything else.
   2. From a workbench clone of the kit at the release (or the branch tagged locally),
      `check`, then `/rf-replant <copy>`: phases 0 to 3 as plans then `--apply`, the loop item
      by item, `finish`.
   3. The database step by the runbook `docs/replant/database.md`, first on a branch of
      production data: parity before, the role rename, `db:generate`, `db-check`, migrate,
      parity after, the rollback tried.
   4. A staging deploy, then the hand-over (`refresh --apply`, `git merge -s ours main`), the
      owner merging.
   - It is **supervised**: the loop does not yet force the kit tests that a new patch, a role
     cell or a changed scaffold route brings into the gate (the skill says to run them; the
     rehearsal's `finish` needed five gate runs), and turning a feature into its own domain
     settles about a dozen items at once.
   - To check on the first real copy, never yet verified: Neon's control plane (may its owner
     role rename a role; how branches inherit roles); `TENANT_SCOPE_MODE=enforce`; a copy that
     reached 0.51 through many upgrade hops; a staging deploy; a workbench that is not macOS.
   - What the pilot finds that is the kit's fault is fixed in the kit before 1.0.0.
4. **Release 1.0.0 (the owner).** Before the tag:
   - the owner's last look at what freezes: `.rocketflare.json` (`format`, `ownership`,
     `overrides`, `replanted`), `.rocketflare.lock.json`, `packages/kit-tools/release.json`,
     `plugin.json` and a plugin's `release.json`, `packages/kit-tools/api.json`,
     `patches/<package>.patch`, the `.upgrade/<version>/` layout and the report's JSON, the
     hand-over (`KIT_UPGRADE_ROOT`, `bin/upgrade.mjs` and its four flags), command names and
     exit codes, the route case keys (`packages/kit-testkit/ROUTE-CASES.md`), and the public
     API in the ledger (the plugin surface is 916 members). Real examples of each are in the
     As-built entries of the B2 and B3 designs;
   - `pnpm kit:release 1.0.0` (it stamps every package's version, regenerates the manifest,
     refuses an untracked package file and a case-only rename, and names
     `upgrade.mjs --verify-release .` to run before the tag); the 160 fragments in
     `docs/upgrades/unreleased/` become the 1.0.0 note: read as a guide to what changed, since
     no copy ports them (copies replant);
   - update the published `install.sh` (it clones `main` and names 0.x paths) and the website;
   - re-set the bundle ceilings; decide whether the release carries the first API table as
     the baseline (it should: `since` and `removed` carry forward from it).
   - Releases are unsigned in 1.0; signing comes with the long-term-support versions.
5. **Plugin majors (after 1.0.0; each release is the owner's).** Design
   `hybrid-kit-1-0-phase-b3.md` Part 9, P9 to P13: sso 1.0.0, analytics 4.0.0, the other eight
   public plugins at 4.0.0 (connectors before m365), sites 1.0.0 last after its own public API
   design (its scaffold reaches into its engine about 155 times, and it has a second bundle and
   whole sites on their own hostnames). Per plugin: `pnpm plugin convert <id>` in the plugin's
   host checkout, write the two assembly files (`withRoutes`, `withPages`), move the
   app-written members to their kit-sdk forms, settle what convert lists, `pnpm plugin export`
   (it writes `release.json`), release. Measured on four public plugins: every file placed, 3
   to 16 items left each. Old majors keep a branch per plugin, security fixes only. To build
   first: `plugin upgrade` from a tree plugin to its package major as one planned step (today
   a refusal with a read-only report and manual steps; it needs tree `plugin remove` rewritten
   to plan before it writes). To settle: the three-folder scaffold rule excludes a plugin that
   ships a host file elsewhere (the guide plugin); the fork's plugin names (set aside by the
   owner).
6. **After the last plugin major:** remove the 82 deprecated stubs, the deprecated plugin-API
   adapters and tree-plugin support (B3 P13), in the first kit minor that follows.
7. **The rest of the copies replant**, one at a time, in the order of step 3.
8. **After 1.0, already agreed or offered:** reduce CI (about 18 runner-minutes a push; the
   renamed-copy, exit and plugins jobs and the replant's fixture tests are the candidates for
   path filters); a pooler in front of the test Postgres (a new connection per request is the
   suspect for timeouts when several gates share the machine); an agent run's 65 queries;
   `KIT.md` under 200 lines; the 1.1 list in the B2 design's Part 8 (partial eject, a
   `requires` skip for package tests, `kit:verify --online`, registry keys in the report).

### Waiting on the owner

1. The pilot's go-ahead, and which copy.
2. Whether to release 0.52.4 with the middleware fix.
3. Merging #310 and #323, with the 0.52 maintenance branch cut first.
4. The 1.0.0 release, after the look at what freezes.
5. Small, with a recommendation each, none blocking: when both database roles already exist
   the rename changes nothing and warns (keep; an explicit move step only if a copy needs it);
   a namespace import of a split module becomes an item for a person (keep); the upgrade
   report's "files that run code" lists `.npmrc`, `pnpm-workspace.yaml` and tool configs
   (keep until a real report shows it is noisy); a stray `apps/web/_introspect.mjs` from
   before the programme (delete).

### Known gaps, none blocking

- **The replant loop:** kit tests brought into the gate by a patch are not run per item;
  `localEdits` records duplicate sealed-edit items; false "app added to a kit module" items for
  barrel re-exports; mid-loop tests run on a database built from the carried 0.x migrations;
  the units' `public-functions.json` is regenerated by no step. Each has a workaround in
  `.claude/skills/rf-replant/loop.md`.
- **Not exercised anywhere:** a real network fetch of a plugin or kit release (local
  repositories only); Windows paths and CRLF beyond refusal; the commercial plugins against the
  1.0 branch; a kit upgrade of a real copy across a release; the copy-out and eject rungs in a
  replant; a 0.52.3 copy prints its own older refusal text, which points at §18 here.
- **Accepted for 1.0:** a package's host tests of a unit the app removed fail once the app owns
  that package (312 tests with chat and knowledge removed and everything ejected); whole-package
  eject only; file modes are not in the manifest; two missing seams the copies showed (the
  whole sign-in frame, app columns on kit tables) wait for the pilot; 17 kit-internal imports
  in seven app test files, each with its reason.
- **One intermittent CI failure, cause inferred, not reproduced:** a replant fixture's
  repository copied while git repacked in the background; the fixtures now turn that off.

### The measures

`pnpm kit:boundaries` holds four baselines that may only shrink and, since step 8 C1, the
conformance baseline; `pnpm kit:thin-pages` another. Since step 6 S9a `pnpm kit:boundaries` also reports two measures
(`scripts/lib/kit-wide-params.mjs`); since S9d the rule is zero outside a named list of carriers,
each with its reason (it replaced the per-package ceilings).

| Baseline | First measured | Now |
|---|---|---|
| Imports that cross a future package boundary | 645 | 3: 2 Cloudflare type names in `kit-mcp` (kept by design) and the SSO policy line (step 12). None upward, none in the UI |
| Reads of a binding off an env object in kit code | 53 | 0 |
| Imports that go the wrong way between contexts inside `kit-ai` | 5 | 1 (`configs.ts` enqueues the re-embed in the save; kept, pinned by a kit-only test) |
| Imports of a package's module the importer may not reach: a private one from outside the package, a kit-internal one from the app or a plugin (`PACKAGE_ENTRIES`, `INTERNAL_ENTRIES`; kit-ui since step 7 U8, all twelve since step 8 L2) | 1 (kit-ui only: 119 modules imported from outside, 118 public) | 0 (of 965 package modules: 430 public, 130 kit-internal, 405 private, after step 8's N slices) |
| Reasons a kit page is fat (§8.2; files under `ui/pages/`) | 57 (40 of 107 files) | 0 (78 files; `RunAgentModal` left `ui/pages/` as a block in step 7 U4) |
| Kit functions whose parameters name the app's whole `Database` (step 6 §6; since S9d none outside the named carriers, `pnpm kit:boundaries`) | 535 (kit-core 190) | 3, all named carriers (kit-tools 2, kit-testkit 1): kit-core 0 since step 6 S9a, kit-ai 0 since S9b, kit-agents and kit-mcp 0 since S9c, the rest since S9d |
| Kit functions whose parameters name the whole `AppConfig` (the same measure) | 194 (kit-core 84) | 2, both named carriers (kit-tools 1, kit-testkit 1): kit-core 0 since S9a, kit-ai 0 since S9b, kit-agents and kit-mcp 0 since S9c, kit-platform-cloudflare, kit-evals and the rest since S9d |
| Kit functions taking the app's units and contracts as two separate parameters (`scripts/lib/kit-host-pairs.mjs`, step 8 H1a; and route sites handing `unitsOf(c)` beside `contractsOf(c)`) | 23 functions (kit-core 15, kit-ai 8); 19 sites in 14 files (11 of them routes) | 0: kit-core since step 8 H1a, kit-ai since H1b; no ceilings left (a ceiling at 0 fails as stale), 0 sites, no named exceptions |
| Contracts a sealed caller depends on with no conformance suite (`scripts/kit-conformance-baseline.txt`, step 8 C1; `--update` only removes) | 36 of 37 | 0 of 39. Covered: the database driver and eleven platform contracts (jobs, storage, since C2c limits, switches, ai, converter, email, since C2b runs and realtime, and `platform:mailer`, which arrived with its suite when `main`'s 0.52.0 was merged); since C3a the CLI-only route areas evals, features and traces; since C3b agents, ai, chat and knowledge; since C3c documents and every other route area the UI calls. kit-cli and kit-ui are both contract-only callers: a path literal in either fails `kit:boundaries`; `units:hooks` since step 12 slice 5 |
| Public kit functions that reach tenant data and no actor (the actor rule, step 8 A3: a public package entry or a server-side plugin entry, the shell barrel's functions included; `scripts/kit-actor-baseline.txt`, `--update` only removes; `pnpm kit:boundaries`) | 65 public failing at A2a (316 in all, the plugin barrel not judged) | 33 in the baseline (kit-core 9, kit-ai 14, kit-agents 10, after the N slices; none reached from the app), 8 named exemptions each with a checked kind; 0 failing functions reached from the app (18 before A2c) |

### Phase A, step by step (§18)

| Step | State |
|---|---|
| Spikes 1 to 4 | Done. Results in §18: spike 3 (members end to end) and spike 4 (the busiest copy) each changed the plan. |
| 1 Decision record | **Done**: D45 in `docs/CONCEPTS.md` §13 (what 1.0 is, why, what was rejected, what it means for apps, plugins and upgrades, and the four words), a pointer in `docs/ADAPTING.md` §0, open question 6a answered, and the kit's guidance and these plans swept for "example" used for scaffold and "surface" used for the public API. `docs/POSITIONING.md` is unchanged: how "copy, don't import" is restated publicly is open question 9. |
| 2 Boundary lint | Done: twelve packages, the binding-read ratchet, context groups inside `kit-ai`. |
| 3 Thin routes and pages | Every route is thin (the chat stream stays in its route as transport; the protocol routers are package code by design, §8.12). Pages: all 78 files thin; the reusable parts are kit-ui blocks (`components/agents`, including `RunAgentModal` since step 7 U4, `components/documents`, `components/ai/ChatStatsPanel`) and the logic hooks and lib. |
| 4 Shared inversion | Done. |
| 5 Platform, `kit.ts`, units | Done: S1 to S8, S9a, S9b, S9c, S10, S11, S14, S12 in part, S13, S9d, S15, S16. **Step 5 is closed**; what it left is listed below and belongs to later steps. |
| 6 Database typing, config builder, runtime names | **Done**: S1 to S9d (S5 as step 7 U7). The contracts object and the composers on the app's side, the agent directory from the units, the bare entity types retired, the config builder, runtime names, and every kit package typed against its own database view and config slice: no function takes the app's whole `Database` or `AppConfig` but five named carriers (`CARRIERS` in `scripts/lib/kit-wide-params.mjs`, each with its reason). As built: `hybrid-kit-1-0-step-6.md` §11. Left to Phase B: the per-package alone typecheck and the test-only registration per package (§18 B1, measured). |
| 7 UI assembly and the CSS split | Done: U1 to U8 (as built: the step 7 doc's §11). The UI has no boundary line, no fat page and no import past kit-ui's 118 listed modules; the start-up set is pinned (5 files, 196 kB gzip of JavaScript). Left to later steps: step 8 narrows the list of public modules. |
| 8 Ledger, deprecation rule, the actor rule | **Done** (`hybrid-kit-1-0-step-8.md`, "As built", one note per slice). Built: the ledger, one file per package (L1); entry lists for all twelve packages (L2); the deprecation rule, the fragment's `exports` key, held by `release-check` and `kit:release` (L3); the plugin side, `uses` re-derived at every check, `hashes`, deep imports failing (L4); one host carrier, `HostSlice<K>` and `hostOf(c)` (H1a, H1b); the actor, its stamp on jobs, the refusal when the enqueuer lost access, every kit-written row naming its actor, the `…As` forms (A1, A2a to A2c); the actor rule as a ratchet (A3); the conformance marker and gate rule (C1); a suite per platform capability (C2a to C2c); route contracts, 161 of them, with a suite per area the CLI and the UI call (C3a to C3c); every package narrowed, public ledger rows 4224 → 3558 (N-CORE, N-AI/AGENTS/MCP, N-REST, N-UI); and the docs (D: `docs/KIT-API.md`, `docs/CONCEPTS.md` §21, `CONTRIBUTING.md` "Changing the public surface", the step 8 porting fragments made consistent). The `units:hooks` suite came with step 12 slice 5, so 39 of 39 contracts are covered. **Left, and where:** the rule bites from the first release after 1.0.0, the first that ships a ledger (0.52.0 shipped none); `actor` on the published contexts and `AgentToolContext`'s `contracts`, `platform`, `units` become required at 1.0, and the 7 deprecated rows go at 1.0 or 1.1 (step 8 open question 2, for the owner); the 33 actor-baseline functions (none reached from the app) shrink as Phase B touches them; registry keys (prompts, flags, job types) are not in the ledger (§16, #290); deep imports stop resolving and kit-ui's area barrels arrive with B1's packages (§10, N-UI's note); the upgrader does not scan an app for changed exports (§10); `job.refused` is an activity row, not an audit row, and a plugin job type cannot opt out of the refusal (A1's note); `/ws`, `/oauth` and two pages (`MagicLinkConfirm`, `Profile`) have no route contract (C3c's note); a copy cannot read a module's tier (D's note, for the owner). |
| 9 Guidance split | **Done** (`hybrid-kit-1-0-step-9.md` "As built"). Every kit `CLAUDE.md` (the root and 22 directories) moved whole to a sibling `KIT.md`; the `CLAUDE.md` left is the app's stub (`@KIT.md` and an ownership comment). The eight rules moved to `.claude/rules/kit/`. `guidance` in `.rocketflare.json` names the kit's files (the `KIT.md` files, kit rules, `rf-*` skills, the kit documents) and the app's (`CLAUDE.md`, `.claude/rules/app/`, `docs/app/`): §13 now answers who owns CONCEPTS, SETUP, DEPLOY and the rules files. `kit:upgrade` replaces kit guidance whole (`replaced`) after moving the copy's own text to the app's file, never writes app guidance once it exists, and splits a pre-split copy (`guidance-split`); the guard steers kit guidance to the app's file; `/rf-agent-docs` checks the imports. No content lost: 5,657 blocks before, 11 changed on purpose. Rehearsed on a copy from the commit before; `.claude/settings.json` unchanged (hooks stay, Phase B makes them `kit-tools` bins). |
| 10 Launch contract | Removed. |
| 11 Plugin preparation in both plugin repositories | **Designed; kit side built** (`hybrid-kit-1-0-step-11.md`). All twelve plugins measured at their latest tags (sso 0.11.0 and sites 0.13.1, not the 0.12 / 0.11 this plan assumed) and installed together in one scratch clone: `plugin check` exit 0 (21 warnings), typecheck green, 2177 of their own tests pass. **The crux:** one plugin version works on 0.52 and 1.0 without a kit backport. Thin routes and pages through the plugin's own services and hooks, the manifest sort, the test split, the toast options dropped and `JobOf` re-pointed are neutral and ship now as minors. The 1.0-only names (`recordActivityAs`, `runCron`, `ctx.platform`, roles from contracts, `PluginEmailMessage`) wait for each plugin's Phase B major, since the plugin-named deprecated rows stay until 1.1. Built: `plugin check` warns under `<id>:shape:<rule>:<file>` (fat route, fat page, platform, role name, actorless, deprecated member) from shipped `thin-rules.mjs` / `binding-reads.mjs` / `plugin-shape.mjs`; exit code unchanged; 97 warnings over the twelve. The kit's reference plugin guards in its routes (7 of 10 handlers), so slice P1 fixes it first. **K3 and P1 built** (`kit/s11-k3-p1`, awaiting merge; the step doc's §8 "As built — K3 / P1", with the recipe for P2–P12): the manifest's `scaffold` / `entries` keys, nine `shape:` sort warnings (one `unsorted` per unsorted plugin), `plugin export` writes `scaffold.hashes`; 0.52.0 accepts a manifest carrying the keys. `example-feature` 0.2.0: its seven routes thin over `…As(ctx)` services, answers pinned first by a characterisation file, manifest sorted, tests split into engine and `routes/`, the SSO role list gone; 0 warnings for it. The same tree passes `plugin check`, typecheck and its tests on 0.52.0 once the three files that already named 1.0-only members (`recordActivityAs`, `testContracts`, `@rocketflare/shared/kit/jobs`, `testKitUi`) are 0.52's: no backport. With the seven published plugins installed, `plugin check` exit 0, each +1 `unsorted` and nothing else changed, 2023 of their tests green. **Left:** P2–P12 (in their repositories, by their owners); K4 the plugin CI's second kit leg; K5 the `rf-plugin` text; seven open questions in the step doc's §10. |
| 12 Roles as app data | Designed and agreed (decision 27). **Slice 1 built** (`kit/s12-1-matrix-as-data`): the tenant role matrix is `kitRoles` data, the app passes `kit.roles`, kit-core's unit carries it to every ability, `checkMatrix` refuses a bad one at start, unit grants outside their own subjects are logged; behaviour frozen by an answer golden and a 680-call HTTP diff. **Slice 2 built** (`kit/s12-2-conditions`, awaiting merge): cells take rules with conditions and field rules; the actor (`Actor`) rides in every ability; the member's own runs, documents and files are conditions, checked on the instance (server and UI) and, for run lists, as SQL derived from the same rules; the roster returns the fields the role reads; chat asks its own readiness. Pinned first, mutation-proved, 703 HTTP observations and the UI identical on base and branch. **Slice 3 built** (`kit/s12-3-role-rules`, awaiting merge): role properties (`seesAllRows`, `platform`, `countsAsMember`) beside the cells; every rule that compared role names reads the matrix (`seesAllRows`, `holdsIn`, `rolesThatCan`, `runAdminRoles`); the owner backstops and the platform's support row stay code, tested under a matrix granting them away; a kit-only scan lists what still names a role; the member matrix made truthful (no `read ApiKey`/`read ActivityEvent`). 433 pins unchanged, mutation-proved, 303 HTTP probes and the UI identical on base and branch but the member sessions' two rules. As built: the roles doc's "As built". **Slice 4 built** (`kit/s12-4-extensible-roles`, awaiting merge): an app adds a tenant role once, `APP_ROLES = defineRoles({ … })` in shared `units.ts`, carried as `contracts.roles`; `withAppRoles` adds it to the matrix as a copy of its base, then `withCells`; requests validate against the app's roles, responses read a held role leniently; invitations (rank-ordered accept), role changes, `OIDC_ROLE_MAP`, access requests, the join role, API keys, MCP, a run's requester and its subject nudge (the matrix threaded to every caller), the session, pickers, badges, Home's counts and the activity words all read it; a stored role the app no longer declares gets an empty ability, a warning and an activity row, and stays repairable. No migration. 168 live calls identical on base and branch; a fixture role proved on every surface, mutation-proved; the shipped suites and the seven plugins' tests pass in a seven-plugin host with and without an added role; the start-up ceiling is 197 500 for now. Plugin-offered roles not built. **Slice 5 built** (`kit/s12-5-testkit`, awaiting merge): an app that changes a cell, a property or adds a role edits no kit test: the roles conformance suite (`@testkit/conformance/roles`, 13 matrix rules + 3 over the database, every expectation derived from the matrix) runs over the app and four matrices; the kit's default cells are pinned in kit-only or per file (`withKitDefaultRoles`); the shipped suites pass unchanged under three non-default matrices; the test kit's makers compile through `buildAbility` with an actor and take any registered `role`; the app's matrix is a committed table (`pnpm web roles:table`, a staleness test); the unit hooks have a conformance suite (39 of 39 contracts covered); the admin console's member count follows the matrix; a renamed copy without the example domains passes its gate. Mutation-proved (15 code mutations, 7 invalid matrices). **Slice 6 built** (`kit/s12-6-docs`, awaiting merge): `docs/ROLES.md`, the one guide (replace a cell, a condition, a field rule, a property, add a role, what no matrix changes, every start-up refusal with its message, what to run afterwards, plugins, known gaps; every example typechecked in the app's own files and run through `checkMatrix` and the roles conformance suite), linked from CONCEPTS §1, ADAPTING §3, the permissions `CLAUDE.md`, `rf-how-do-i` (a role change is its own hand-off) and `rf-design` (the role question); every doc, rule and skill that stated four fixed roles, `ROLE_LABELS` renames or edits to `abilities.ts` corrected; the five roles porting fragments made consistent (one path for a copy that edited kit role files or tests). **Step 12 is done.** Open, for the owner: built-in role labels and tones have no app setting (a copy that renamed `admin` keeps a patch); plugin-offered roles; published plugins that read role names; the fail-closed upgrade rule (`reviewedAt`) and the upgrade report's Roles section; the route conformance suites encode the kit's member; administer-without-reading unchecked on the kit's admin pages; the start-up ceiling (`197 500`) before 1.0. |

Also done on the branch: the seven fixes from #290 (§16); the three temporary extension points of
decision 26 that needed no design (a run subject, `ctx.nudge`, the run-settled event with
follow-ups); thirteen kit bugs found by spike 4; the plugin compatibility fix.

### The record, slice by slice

Nothing below is in flight: these are the dated entries for each slice as it was built, oldest
first, kept as the record.

| Slice | Local branch |
|---|---|

When each reports: merge `--no-ff`, run `pnpm kit:boundaries`, `pnpm kit:thin-pages` and
`node scripts/release-check.mjs --unreleased`, run the full gate unless the tree is the one it
gated, update this section, remove its worktree and branches. Since step 8 L1: also run
`pnpm kit:ledger --check` after every merge; a slice that changes an exported signature
regenerates `docs/ledger/*` with `pnpm kit:ledger` (never by hand) and reports the rows that moved.

Order from here, from the two step documents (§8 of step 6, §7 of step 7):

- After S3: step 6 S4 (CLI contracts) and step 7 U1 (the assembly; it touches the test helpers S3
  owns, so it starts after S3 merges, and after U4).
- After U1: U2 (query keys), U7 (UI contracts, which replaces step 6 S5; needs S3). After U1 and
  U5: U3 (brand and dev accounts). After U5: U6 (fixed theme names).
- After S4 and U7: step 6 S6 (composers to the shell). Then S7 (config builder). S8 (runtime
  names) after S7, U3 and U6. S9a to S9d (retyping) after S7, in turn.
- U8 (kit-ui entries, the `internal` lint, the single-copy test) last in step 7.

The step 7 design's open questions are settled as it recommends: the forms registry is a prop;
a copy's own unprefixed query families are allowed, checked for collisions; one kit-ui entry per
public module; `config.ts` reads the app's name and slug from `src/brand.ts`; the kit exports
its nav items by id.

Step 6 S6 (composers to the shell) is built on `kit/s6-6-composers-shell`, awaiting merge (as
built: `hybrid-kit-1-0-step-6.md` §11). The five composers, `ai/agent-timeline.ts` and the two
barrels are shell files in the map (`APP_CONTRACT_FILES`); no kit file imported one, and none had
logic to move. The boundary baseline is 3. `kit-contracts` is now 51 files and a kit-only test
holds it off every app-side and unit file of `packages/shared`. `src/plugins/types.ts` had kept
its line because `@rocketflare/shared/plugins` IS the app's barrel; it imports `plugins/types`. The
reference plugin imports only `plugins/api` and `kit/jobs`, and reads merged values from
`testContracts()`, new on `@testkit/unit`. A plugin's seeded `src/host/<id>/**` is the shell's, its
own plugin's edge into it declared, so guide's generated file classifies. Bundles: one module's
init order (the example's shared module imports `../api`); otherwise identical. For U8: with the
sites plugin installed and `dist/ui` built, `sites-bundles.test.ts` fails on `kit/1.0-phase-a`
itself (the admin entry chunk holds `sites.unknown`); earlier plugin runs skipped that block.

Step 6 S8 and step 7 U8 are merged, and the combined tree passes the gate. **Step 7 is done.**
Step 6 S9d (the rest retyped) is merged; with it step 6
is done. U8 fixed the bundle regression below: the plugin's eager contracts (not a
lazy module) had been folded into the app's entry file by U7's chunk change; a third start-up
group keeps plugins' eager modules out of the entry, and the bundle check now fails on a
plugin's module in the entry and on a start-up module only a lazy import reaches.

**S8 stopped on three names and left them translated** (open question 14): the RLS role, the
demo seed's salt and the test-database stamp. The role is the one that needs the owner: the
replant supplement of decision 13 cannot work as written, because `db:migrate` creates the fixed
role before the rename runs. S8 also found that `plugin check` reads a plugin's recorded `uses`
and so does not refuse a deep import added after publishing; the host's `plugins.test.ts` does.
Four doc comments still name the kit and are allowlisted by file (two UI feedback files,
`ai/chat-turn.ts`, `ai/tracing.ts`): reword and drop the entries.

Step 6 S6 is merged: the five composers, the agent timeline composer and both barrels are the
app's; `kit-contracts` is 51 files that import nothing of the app's (pinned). A plugin's seeded
`src/host/<id>/` files are classified as the app's, so the lint passes with plugins installed.

**A regression found by S6's plugin run, on the integration branch itself:** with the commercial
sites plugin installed and the UI built, its test "the admin entry chunk carries no Puck, Tiptap
or blocks" fails: the entry chunk holds `sites.unknown`. Earlier plugin runs skipped that test
because it only runs when `dist/ui` exists. From now on a plugin run builds the UI before the
plugins' config tests. **Fixed by U8** (step 7 §11): the string is a constant of the plugin's
CONTRACTS (`packages/shared/src/plugins/sites/document.ts`), which its eager `ui/index.ts` reads
through the contracts barrel; no editor code was at start. The module was loaded at start before
too, in a shared preloaded chunk (`LogoMark-*` at U1, `units-*` at U3); U7 (bisected: U1, U2
and U3 merged pass, U7 merged fails) folded that chunk into the entry. U8's `plugins` group gives
a plugin's eager code its own start-up chunk, and `check-ui-bundle` now refuses a plugin's module
in the entry chunk and any start-up module only a lazy import reaches.

Step 6 S9a and S9b are merged: kit-core and kit-ai take their own database view and config
slice (kit-ai has a view per context: spend, inference, knowledge, then `AiDatabase`). S9c is merged too: kit-agents
and kit-mcp at zero, and kit-ai no longer reads `agent_runs` (kit-agents hands the spend ledger
the runs to sum, in `services/agents/run-spend.ts`; the rendered SQL is unchanged). Not verified
in any retyping slice: an agent run against a real model, an MCP call with a real token. Removed by S9c (below), with the same
file's `agentSpendToday`.

Step 6 S9c (kit-agents and kit-mcp retyped) is built on `kit/s6-9c-agents-mcp-retyped`, awaiting
merge (as built: `hybrid-kit-1-0-step-6.md` §11). The measure took kit-agents from 129 and 26 and
kit-mcp from 36 and 25 to 0 and 0. The five casts are gone (each a transaction on the package's own
view); four hand-outward sites widen (the agent's `run(ctx)` and its tool context, in the runtime
and in replay; the MCP tool context, twice). kit-ai's ledger no longer reads `agent_runs`:
kit-agents builds the run tree and an agent's runs (`run-spend.ts`) and hands them down as
subqueries, pinned first by a new test, the SQL unchanged. The widening scan and the measure now
see an inline `import('…').Database`, which both missed. UI and CLI byte-identical; the Worker
differs by eight identity calls and the move. For S9d: kit-tools, kit-testkit, kit-evals and
kit-platform-cloudflare are left (36 and 11).

Step 7 U8 is built on `kit/s7-u8-entries`, awaiting merge (as built: step 7 §11). kit-ui's
public modules are listed (`KIT_UI_ENTRIES`, 118, grouped), and a fourth baseline, `internal`, is
empty. The start-up set is pinned by a grouping rule in `vite.config.ts` (the entry, a `vendor`
chunk and a `plugins` chunk, `$initial` modules only): 6 files at start where U7 left 13 and U2
21 (5 counted: the plugins' chunk is theirs), the same 303 modules, 230.5 kB gzip against
235.7 kB; 74 chunks; the same 34 route chunks; the CSS byte-identical. `check-ui-bundle` holds
ceilings on the files and gzip bytes of JavaScript at start and on Home's lazy sections (from
`vite.config.ts`), refuses a plugin's module in the entry and a lazy-only module at start, and
counts copies of each shared library; `ui-single-copy.test.ts` holds resolution to one copy.

Step 7 U3 and U7 are merged. The UI has no boundary line left. With U7 the build is 82 chunks
and the start loads 13 files: the agents composer left the eager set, so the bundler folded ten
of U2's fourteen groups back into the main chunk (main 321 KB → 368 KB; bytes at start
unchanged). U8 still pins the start-up file count. The two slices were gated apart: together,
U3's `dev-accounts` test built an assembly without the `contracts` U7 requires; fixed at the
merge, and the combined tree passes the gate. Found by U3 and left: the document title ignores
`APP_NAME` (it comes from the built `index.html`).

Step 7 U2 is merged. **The UI build went from 78 to 92 chunks.** Removing the import from the
kit's query keys to the app's unit list stopped the bundler folding 14 shared module groups into
the main chunk; all 14 are preloaded at start, so the start now loads 21 files where it loaded 7
(bytes: 644 KB → 647 KB, gzip 197 KB → 202 KB). Nothing moved to lazy loading and the CSS is
byte-identical. U8 restores it: a grouping rule for the modules loaded at start in the app's
Vite config, and a check on the number of files loaded at start in `check-ui-bundle`. A root
declared twice across the kit, the app and the units now stops the app at start; before, one
silently replaced the other.

Step 7 U3 (brand and dev accounts) is built on `kit/s7-u3-brand`, awaiting merge (as built: step
7 §11). The brand is the app's: `src/brand.ts` (name, tagline, dev-account domain, written by the
rename) and `ui/brand/` (the mark, the sign-in drawing and its `.login-art` rules, now at the end
of `index.css`); `LogoMark` is kit-ui, and kit-ui holds none of the kit's brand values. One
`devAccounts(domain)` feeds the quick logins and, through the seed's entry, the seed, whose
library no longer imports the UI. The UI's boundary lines are zero. The chunk names match the
merged base (92); 16 screenshot pairs differ by 0 pixels. For S8: `config.ts` reads `APP_NAME`
from `BRAND.name` (the server's default is still the literal in `config.ts`'s `coreConfig` call), and the
names guard's allowlist needs no `rocketflare.local` in code outside `src/brand.ts` (one seed comment names it). Not
verified: `kit:upgrade` end to end on a rebranded copy.

Step 7 U4 and U5 are merged (as built: `hybrid-kit-1-0-step-7.md` §11). No page is fat. The CSS
split alone emits byte-identical CSS; the token fallbacks add 46 rules and reorder none; 20
screenshot pairs differ by 0 pixels. Not verified: `kit:upgrade` end to end on a rebranded copy
(the move of a copy's theme blocks to `theme.css` is proven by unit tests only); pixels with
plugins installed; a browser without `color-mix`. For U3: `ui/brand/` must join the
`ui-sources` exclusions, and the `.login-art` rules are still in `kit.css`.

Step 7 U6 (fixed theme names) is built on `kit/s7-u6-theme-names` (as built: step 7 §11).
`KIT.fixed` in `rename-lib.mjs` keeps `rocketflare-light` / `rocketflare-dark` through every
translation (rename, `kit:upgrade`, `plugin add`, adopt-look); `theme-names.test.ts` holds the
five files to `THEMES`. A renamed copy now emits the kit's stylesheet byte for byte. Corrected:
a renamed copy did not break the analytics plugin's theme selectors, because `plugin add`
translated them too; so the replant renames installed plugins' files with the copy's own (§18
"Replant"). For U3: its `rename-lib.mjs` edit merges over `KIT.fixed` and the preserve loop.
For S8: the runtime-names allowlist takes `KIT.fixed`. Not verified: `kit:upgrade` end to end on
a copy renamed before the change (the porting note says to rename first); a browser on a deployed
Worker (the browser check used `vite preview` with no API).

Step 6 S9a (kit-core retyped) is built on `kit/s6-9a-core-retyped`, awaiting merge (as built:
`hybrid-kit-1-0-step-6.md` §11). Every kit-core function with a wide parameter takes `KitDatabase`
and `CoreConfig`; the measure took kit-core from 190 and 84 to 0 and 0. Two identity widenings,
`asAppDatabase` and `asAppConfig`, mark where kit-core hands its view to a hook, a resource or a
plugin; a kit-only scan allows no other cast. `withTenantScope` became generic. The `with:` rule
differs from §6: relation parts are not visible on a view. The Worker grew by the two functions
(743 bytes), and is otherwise identical; UI and CLI byte-identical. For S9b to S9d: the measure is
in place; `HomeContext`, the home sections' context, is handed to kit-ai and kit-agents and
stays wide until they are retyped; the governance audit writer is kit-core's one call up into
kit-agents. Not verified: a real `wrangler dev` run (type-only change, bundles compared instead).

Step 6 S9b (kit-ai retyped) is built on `kit/s6-9b-ai-retyped`, awaiting merge (as built:
`hybrid-kit-1-0-step-6.md` §11). The measure took kit-ai from 144 and 48 to 0 and 0. kit-ai's
contexts forbid naming `AiDatabase` below the top one, so each context has its own stacked view
(`AiSpendDatabase`, `AiInferenceDatabase`, `AiKnowledgeDatabase`, then `AiDatabase`). Six
hand-outward sites widen (entity resolvers and the tool context); the egress stub keeps its one
assertion. `HomeContext` stays wide for good: it is a carrier kit-core builds for every unit's
section. The Worker differs by seven identity calls; UI and CLI byte-identical. For S9c:
`AgentsDatabase` builds on `AiDatabase` unchanged.

Step 6 S7 (the config builder) is built on `kit/s6-7-config-builder`, awaiting merge (as built:
`hybrid-kit-1-0-step-6.md` §11). Each kit package declares a config slice; `src/config.ts` is the
app's composition and holds its own typed vars (`appConfig`); no kit package file imports it, and
a kit-only test pins that. A golden recorded on the base over every key passes unchanged; the
issues of an env invalid in several packages' keys are now listed slice by slice. The registry
is filled in `env.ts`; `requestLogger`, `stubToolContext` and `buildInventory` take the loader.
For S8: `APP_SLUG` goes into `coreConfig`'s defaults (`kit-config/core.ts`). For S9: every
package function still takes the whole `AppConfig`.

Step 6 S4 is merged (as built: `hybrid-kit-1-0-step-6.md` §11): the CLI's command
context carries the app's contracts, handed in by `cli.ts`; no kit-cli file imports a composer,
the contracts object or a barrel, and a kit-only test now pins that, and that no kit file but
kit-ui's imports a composer (S3 had only surveyed it). `createContext` requires `contracts`;
`CommandContext` grew one member (the plugin API list records neither type's members, so it is
unchanged). Seven published plugins pass unmodified. Left from it: the server answers an unknown
agent key with the message "Invalid json".

Step 6 S3 is merged (as built: `hybrid-kit-1-0-step-6.md` §11). `kit.contracts` rides on
requests and contexts; every enqueue is validated by the producer; no server-side kit file
imports a composer. To settle or watch:

- `contracts` is threaded beside `units` through about 110 server files, because the feature
  flags sit under sign-in, tenant creation, member ability, MCP, knowledge and the agent
  runtime. The contracts object already holds `units`. Before step 8's ledger fixes the
  signatures, consider one carrier in place of the two parameters.
- `PluginContext.contracts` is a new required member of a published type, and
  `RecordingJobsQueue`'s constructor takes the job contracts. Seven published plugins compile
  and pass unmodified. A plugin that writes a `PluginContext` literal by hand would not compile.
- Rocketpod must port the generic `Platform` and `platformWithContracts`.
- The whole web suite with plugins installed ran on the commit before a one-test fix; after it,
  the driver suite and every plugin's own tests were re-run, not the whole suite.

Step 6 S2 is merged. A context built by hand over its own unit list with no agents unit (say
`units: []`) that then starts a run now throws `AgentDirectoryMissingError`; it used to find
the app's agents through the registry. No published plugin does this; step 11's guidance says
so. To check: the example qualify agent calls no model, yet a run of it fails with "No AI chat
provider" when no provider is configured, because every run goes through the model resolver.
Checked: a bug, on `main` too (0.51.4) — `executeRun` resolved chat before every run since the
agent runtime landed, and `agentCtx` read the model while building its context. Fixed and
merged: no provider now hands the agent a `ctx.chat` that throws the same 503
at first model use; a model-using agent fails as before, a model-free one runs (porting note
`model-free-agent-runs`). A model-using agent now fails at its first model use, so what it did
before that call has run. Left: a live replay still resolves chat up front. Step 6 S3's final
plugin run covered it: seven plugins pass, and the qualify agent ran with no provider.

Step 6 S1 is merged. Owed from it: a real facts-eval re-baseline, three runs per side (the
extraction prompt and the `lookup_facts` tool description now show prefixed type names); the
replant supplement (`scripts/lib/replant-entity-types.mjs`) is proven on Postgres 17, not on Neon.
Old chat transcripts, run events and spans keep a bare type in their stored JSON, so an entity
link in one answers 400 after a copy is renamed; nothing rewrites them.

Thin pages is merged, and the baseline is empty since step 7 U4: every page file is thin by the
measure (`pnpm kit:thin-pages`, a baseline that may only shrink). The last one,
`pages/agents/RunAgentModal.tsx`, is the block `components/agents/RunAgentModal.tsx`; it takes the
app's forms registry as a `formFor` prop (not through the UI assembly, which is eager; step 7 §2),
and kit-ui has `createFormFor` and `jsonForm`. Not checked by thin pages: real clicks and
submissions in a browser (pages were mounted and their data loaded through the built bundle, as
owner, member and global admin); pages behind a feature flag or needing a model; two auth
mutants no test can observe (the run-once guard on `?as=`, the already-signed-in guard).

The guard widening is merged. Every proof uses a fixture tree, since no package exists yet; the
codemod's share is in §18 B1. To confirm before the plugin API doc names packages: the
plugin-facing packages are `kit-sdk`, `kit-contracts` and `kit-testkit`; a package's tests import
the test kit by package name, never `@testkit`; plugin packages are surfaces, not manifest `core`.

The order for steps 8 and 12 together is in `hybrid-kit-1-0-step-8.md` "Slices": L1, L2, C1
beside roles slice 2; then the one-carrier slices and the actor (A1) once slice 2 is merged; roles
slice 3 before the actor retrofit of the recorders and the admin services; roles slice 5 after
the actor reaches the SDK; narrowing last.

**Before 1.0.0 can be cut** (found by step 8 L3's rehearsal): `kit:release 1.0.0` refuses today,
because ten pending fragments are `breaking: true` and name no `app_steps`. They are the step 5
to step 12 notes; settling their form is already listed under "Porting notes" below. The
integration branch's root version is still 0.51.3; `main` is at 0.51.4 and is merged in with the
other pre-merge tasks.

**Decided by the owner, 2026-12-02:**

- **The database role at replant (question 14):** the migrate step's role phase renames an old
  `<slug>_app` role when it finds one; no manual step. To build with the replant tooling (B4),
  with a test on a database that holds the old role, its grants and an enforce-mode URL.
- **Deprecated exports at 1.0.0:** those no published plugin names are removed before 1.0; the
  five that plugins still use are carried into 1.0 as deprecated and removed in 1.1.
- **A job whose enqueuer has lost access is refused**, with an activity row (the default built
  in step 8 A1).
- **Roles slice 1's choices stand:** the matrix rides on kit-core's unit; support keeps one
  platform-wide cell; its note is breaking.
- **The integration branch is pushed with one draft pull request**, so the CI-only jobs run. It
  is not merged without the owner.

**Settled by the orchestrator after roles slice 3 (say if wrong):** the rank used for "accepting
an invitation never demotes" moves to slice 4's role registry; slice 4 threads the matrix to the
run nudge's thirteen callers, closing the gap slice 3 recorded; renaming an organisation and its
settings stay gated on `manage TenantMember`, so an admin's session does not change.
`seesAllRows` off hides restricted rows only: "administer without reading" also needs the run
cell narrowed, and the kit's admin pages are not checked under it.

**Decided by the owner, later on 2026-12-02:** the UI start-up size ceiling is not a constraint
for now: a slice that goes over raises it to the measured value and notes it; the ceiling is set
again before 1.0. The role-change bug found by step 8 C3c (the UI parsed the answer as a whole
member; probably on `main` too) is not patched on `main`; it ships fixed in 1.0.

**Decided by the owner, 2026-12-02 (step 11, plugins):**
- Analytics' dashboards are examples: a consuming app rebuilds them, so they are scaffold and seed
  content, not engine.
- The plugins in BOTH repositories (the two commercial ones included) may be changed as step 11's
  design proposes: an interim, non-breaking minor release of each on today's kit (thin routes and
  pages, the manifest sort, the test split), then each plugin's 1.0 major in Phase B. Tagging a
  release still waits for the owner's go-ahead at the time.
- A kit 0.53 that backports 1.0-only names for plugins: not planned (the design found it is not
  needed); the owner has not ruled on it.

**Decided by the owner, 2026-12-02 (the Neon proxy tests):** no CI job runs the whole suite under
`neon`. The plugins job runs the same gate a copy runs: the suite under `postgres`, the `driver`
conformance suite under both drivers. `GATE_SUITE_DRIVER=neon` stays for on-demand runs, and a
remote Neon gate branch still runs the whole suite. (The whole-suite pass through the local proxy
ran the proxy out of ports once the suite grew; no product fault was found.)

**Still open:** the form of the ten pending notes marked breaking with no `app_steps`
(`kit:release 1.0.0` refuses until each names them).

### Left by step 5, and where each goes

The 28 shell crossings:

| Crossings | Goes to |
|---|---|
| 3 in `kit-ui`, to `LogoMark.tsx` (U3). Navigation, plugin extensions and the 2 sdk type imports of `home-links` went in step 7 U1; the 4 from `query-keys.ts` in U2 | Step 7 |
| 5 contracts composers in `packages/shared` reading `units.ts` (about 130 consumers), and `config.ts` | Step 6 |
| `agent-run-body.ts` and `plugins/api/app-agents.ts` reading the agent registry | Done by step 6 S2: the agents unit carries the directory (`agentDirectoryOf(units)`) |
| ~~`knowledge/registry.ts` reading the app's bare entity types~~ | Done in step 6 S1 (decision 28); the replant renames a copy's rows (§18 "Replant") |
| `plugins/api/identity.ts` reading `units/sso.ts`; sign-in methods | Plugin-only slots a `CoreUnit` does not carry; with step 12 |
| 3 type imports of the shared plugins barrel (cli, sdk, the example plugin's test) | The CLI's done in step 6 S4; the other two with the contracts composers |

Also left:

- The two Cloudflare lines are `mcp/{authorization,tools}.ts` naming `Cloudflare.Env`: plugin
  `ToolCtx.env` is published, so chat stats and MCP consent keep `env`.
- Three test rows the step 5 gaps table lists against S15: tenancy-mode tests, the kit's
  permission model in tests, `test-database.test.ts`.
- `@testkit/unit` builds its platform with `cloudflarePlatform` at six call sites.
- Package database tests stay in the app's `api` projects, because a package's tables exist only
  in the app's migrated database; revisit when a package is extracted.
- `SPLIT` still lists `abilities.ts`, `prompts.ts`, `config.ts`, the shared composers, the fat
  routes, `chat/ChatPage.tsx` and `documents/FactsBrowser.tsx` (both now thin by the §8.2
  measure; the run timeline, form builders and runs table left it when they moved).
- ~~**Decision for thin pages:** `RunAgentModal` and the forms registry.~~ Decided and built in
  step 7 U4: the registry is a prop (`hybrid-kit-1-0-step-7.md` §2 and its "As built").
- The event registry is built from the server units' `shared` half: a plugin with contracts and
  no server half would have no events. The plugin tooling writes every barrel, so none exists.
- A forced cancel announces no settled event.
- A plugin context built without units is filled from `appUnits()`, which throws only when read
  before the app is assembled.
- A plugin context built over a unit list of its own (`units: []`) that starts a run throws
  `AgentDirectoryMissingError` since step 6 S2; before, it found the app's agents through the
  registry. No published plugin's tests do it; step 11 should say so in the plugin guidance.
- The demo seed says it restricts one document to Finance but restricts a conversation's key;
  no document is ever restricted. A kit bug, to fix before 1.0.
- S15 and S16 each passed the published plugins alone; the two together have passed only the
  kit's gate. The guard-widening slice starts by running the plugins on the merged head.

### Working rules learned

- A pin over every role and principal is one test PER case, never one test over all of them:
  three such tests ran about ten seconds each alone and timed out in the gate on a loaded machine.
- A platform slice does a real local run under plain Node (`pnpm seed`) and under wrangler dev
  (`node scripts/wrangler-dev.mjs --port <free>`, `DEV_WORKERS_AI=off`, its own
  `pgvector/pgvector:pg17` container). The test runner aliases `cloudflare:workers`, so an import
  mistake passes every test. Never ports 3000 or 3001, never the shared test database.
- **A slice may not say "plugins are unaffected" from a search for callers.** It installs
  published plugins from their tags into a scratch clone, unmodified, and runs `plugin check`,
  typecheck and their tests. S6 and S11 each broke one that way. It installs by the published
  tag from the repository URL and quotes the plan's `Plugin <id>@<version>` line: a local
  checkout once gave the working tree for a named tag (fixed), and a wrong "refused" was
  reported from it.
- A kit-only test that pins what the app composes compares it without added plugins
  (`tests/kit-only/added-plugins.ts`); the kit's own CI runs those tests with plugins installed.
- A slice's plugin run includes the WHOLE web suite with the two CI canaries installed
  (`.github/ci-plugins.json`, as kit.yml's `plugins` job installs them). A pin that records the
  kit's makeup (open units, packed permissions, prompt or flag counts) passes the kit's own gate and
  fails CI's plugin job; roles slice 3's session pins did. A shipped pin filters the answer to the
  kit's part (core subjects, the fixture's unit, keys by name), so a copy that adds or removes a
  unit passes it too.
- A change to access-control or once-only code proves its tests with mutations and reports the
  table. A refactor pins today's behaviour with tests written against the base first.
- Import a type by name; never derive it with `Parameters<typeof fn>` to keep it out of the lint.
- Never hand-merge a baseline: resolve the source, run `--update`, check no line is new to both
  parents.
- Two slices that change the same functions conflict. Tell the later one which files overlap and
  have it merge the integration branch in before its final gate.
- Text about kit-only tooling goes in kit-only files (`tests/kit-only/kit-only-mentions.test.ts`).
- A CSS change is proven on the built stylesheet: `cmp` against the base, and where bytes are
  added, a postcss rule-by-rule diff (added, removed, shared rules out of order, and the branch
  minus the additions equal to the base). Lightning CSS writes a custom property holding
  `color-mix()` twice (a plain fallback, then under `@supports`).
- Two `wrangler dev` servers side by side need `--inspector-port` on the second.
- A test waits on the event itself, never on a time budget. Three were fixed today.
- `.claude/rules/testing.md` is about 100 characters under the 40,000-character agent-docs cap.
- Every slice named in the #290 table (§16) carries that row as an acceptance check.

### Decided today, beyond the numbered decisions

- The tool-loop admission fix is not backported to 0.51; it ships with 1.0.
- The thirteen kit bugs ship in 1.0.0; there is no 0.51.5 for them.
- `DEV_COOKIE_SCOPE` (`port` by default, `host` in the test environment) is accepted.
- The two in-operation hooks (`onTenantSuspended`, `onMembershipEnded`) are for kit units only.

### Decided and done on 2026-12-03

- **Words settled** (D45): example, scaffold, surface, public API. Step 1 is written.
- **Removing examples is one command:** `pnpm examples` lists them, `pnpm examples remove <id…> | --all`
  plans, `--apply` does it. Each example surface in `.rocketflare.json` carries a `remove` recipe;
  `kit.yml` has an `examples-removed` job. Not tested: a later kit upgrade into a copy that
  removed its examples, which may conflict in the registry files the command edited.
- **Kit 0.52.2 is released** from `main`: the toml patcher's commented-cron bug and the plugin
  upgrade, add and export fixes, backported from this branch. `--rehearse`, the manifest sort
  and the hash checks stay 1.0-only. `main` is merged back into this branch.
- **All four narrowing notes are `breaking: true`.**
- **`AGENTS.md` stays a symlink** to `CLAUDE.md`, which names `KIT.md` in plain words.
- **Analytics' three read routes** (`GET /pages`, `/pages/:id`, `/templates`) stay without a
  role check: members read dashboards.
- **Plugins: all eleven are published.** Public: analytics 3.18.0, connectors 3.17.0, freeagent
  3.18.0, inbox 3.17.0, guide 3.17.0, global-search 3.15.0, web-knowledge 3.18.0, issue-reports
  3.15.0, m365 3.15.0. Commercial: sso 0.12.0 and sites 0.17.0 (0.14.0 to 0.16.0 are never
  tagged). Each note leads with "take kit 0.52.2, then upgrade"; each upgrades from its previous
  tag with zero rejects on 0.52.2; the full gate with all eleven installed passed three times on
  0.52.2 and three times on this branch. The kit's CI plugins point at the new tags.
- **Cron tests were paying for every organisation in the test database** (a per-organisation task
  runs for all of them), which timed out at 5 s on 0.52 and hid under this branch's 20 s limit.
  Each plugin's cron tests now run only their own task for their own organisation. To do in the
  kit: let `runCron` take the tasks and organisations to run, then lower the limit again.
- **Left for Phase B:** the three sites entries in `PUBLISHED_PLUGIN_CROSSINGS`. Three tests are
  built on them, and removing them fails `plugin check` for an app still on sites 0.13.1.
- **Known, not fixed:** `plugin upgrade --to <branch>` records the old `source.version` (tags are
  right); the plugin tooling's message "is not in this kit's surface" still uses the old word.
- **1.0.0 is exempt from upgrading** (owner: "we do not want anyone to upgrade"). A 0.5x app does
  not reach 1.0 by `kit:upgrade` porting notes; it replants (§18). Built:
  - `REPLANT_RELEASE = '1.0.0'` (`scripts/lib/upgrade-lib.mjs`) and a fragment field
    `replant: true` (`docs/upgrades/unreleased/release-1-0-replant.md` carries it). `kit:release`
    exempts that release alone from the `app_steps` rule (the 17 breaking notes without steps
    stop blocking it), refuses the field on any other version, and opens the note with
    `replantNotice`, which is also its CHANGELOG line. Every release after 1.0.0 is held to the
    rule again.
  - `kit:upgrade` refuses a crossing from 0.x to 1.x (`--force` included; a branch target is
    judged by its manifest's version) and names the newest 0.x tag; with no `--to`, a 0.x copy is
    aimed at the newest 0.x release. Within 1.x nothing changes.
  - The update check offers a 0.x copy the newest 0.x release and names 1.0 as a replant.
  - **One place to update when the skill ships:** `REPLANT_GUIDE` (`scripts/lib/upgrade-lib.mjs`)
    names `/rf-replant` and, until it exists, §18 of this plan.
  - A released 0.52.x copy is stopped without a patch: its upgrader hands every run to the
    target's `scripts/upgrade.mjs` (from 0.44.0 on), which is this one. **Phase B must keep
    `scripts/upgrade.mjs` at that path, naming `UPGRADE_ROOT_ENV` and importing only
    `scripts/lib/`** (a stub that refuses will do), or a 0.52 upgrader plans the 1.0 jump itself;
    `tests/kit-only/upgrade-replant.test.ts` pins it. Its SessionStart check still announces
    1.0.0 and suggests `/rf-upgrade`, with the replant notice as the 1.0.0 line, and never
    announces a later 0.52.x: the optional 0.52.3 patch below fixes both.
  - **The 0.52 maintenance branch is cut from tag 0.52.2** just before this branch merges into
    `main`; 0.52.x fixes are tagged from it.
  - Optional 0.52.3 (not built): backport the update-check change and the default-target cap.
    Without it a 0.52.2 copy's plain `pnpm kit:upgrade` stops at the refusal, which names the
    `--to` to use.

### Phase B1: structure agreed on 2026-12-03

The owner agreed the structure of `docs/plans/hybrid-kit-1-0-phase-b1.md` with every
recommendation, on the condition that three folder layouts are tightened and the exact tree is
shown, file by file, before the move (S2) runs.

- **The twelve package boundaries stay; the insides change to one package shape** (§1.4 of the
  design): standard root files, capability folders named for what the code is about, `internal/`
  in the path for kit-internal modules, a `README.md` per package with a `CLAUDE.md` of
  `@README.md`.
- **To tighten before the tree is signed off:**
  - `kit-core/org/` carries too much: activity and notifications get their own folders, and admin
    and home are placed where a reader would look for them;
  - `kit-agents` is not flat: its modules are grouped (runs, runtime, decisions, audit, or better
    names the code suggests);
  - `kit-ai/models/` is split or named more sharply (providers and resolution, prompts,
    decisions, the stream format, reranking).
- **Names:** `kit-core` and `kit-sdk` keep theirs. `kit-contracts/kit/` becomes `registry/`.
- **Nine packages move in B1; `kit-tools`, `kit-testkit` and `kit-evals` move in B2** with the
  new upgrader and the tests. `scripts/` then holds the kit-only maintainer tooling and the
  permanent `scripts/upgrade.mjs` refuser.
- **Plugins' 1.0 majors come after kit 1.0.0.** The old import paths ship in 1.0.0 as deprecated
  stubs and go in the first minor after the last plugin major.
- **The CLI's `members`, `keys` and `activity` commands are sealed kit commands**; the example is
  their registration in `cli.ts`.
- **Tests reach private modules by relative path until B2** moves them.
- **The bundle trade is accepted:** start-up shrinks, Home's view grows past its ceiling, and the
  ceiling is raised to the measured value with the reason. Both ceilings are re-set before 1.0.
- **Branch:** Phase B is `kit/1.0-phase-b`, a draft pull request stacked on `kit/1.0-phase-a`.
- **Built on 2026-12-03, on `kit/1.0-phase-b` (draft pull request #323):** the five preparations
  for the move. Each has an "As built" entry at the end of the Phase B1 design.
  - The two escapes are cut, kit-ui reads no Vite types (the app passes `dev` to the provider), and
    kit-contracts' type tests move with it.
  - `SPLIT` is empty and no surface names a sealed file (51 entries re-pointed). The example
    prompts live with their agents.
  - The map knows a moved package: the folder is the claim, stubs are recognised, and a moved
    package's `exports` is a generated copy of the map's entry lists.
  - Guards find kit files through `scripts/lib/kit-files.mjs`, keyed `<package>/<subpath>`.
  - The exact layout is data (`scripts/codemod/layout.mjs`, 702 files) with a generated tree,
    `docs/plans/hybrid-kit-1-0-phase-b1-tree.md`. **The owner signed it off on 2026-12-03**, with:
    the three large flat folders kept (UI `hooks/`, contract `routes/`, `kit-sdk`); `kit-agents/evals/`
    keeps its name; a file keeps its own name where it repeats its folder (no `index.ts`). Next:
    S0h (re-key the ledgers), then S2 (the move).
- **The re-key is merged (2026-12-03, `kit/b1-rekey`).** The layout lives beside the map
  (`scripts/lib/kit-layout.mjs`); `movedPathOf` is the one lookup. 302 entry strings re-keyed by
  script (185 public, 117 kit-internal). The ledgers regenerate with every hash unchanged: 8394
  rows equal through the key map, 2647 re-keyed (`scripts/codemod/rekey-check.mjs`). kit-ai's
  contexts are folder claims. A scratch move of all nine regenerated the twelve ledgers
  byte-identical. Open for the move: 55 plugin-entry rows of eight kit-internal or private shared
  modules have no stub (dropped only if no published plugin imports them); the path-keyed
  boundary baselines are re-keyed through the map after the move.
- **The move is merged (2026-12-03, `kit/b1-move`).** Nine packages live in `packages/kit-*` in
  the signed-off layout: 702 files, 378 public and 117 kit-internal subpaths in the `exports`
  maps, 207 private. One codemod run (712 files moved, 1,284 rewritten, 82 stubs at the old public
  paths; plugin trees untouched). Package ledgers and CSS byte-identical; the Worker the same code
  apart from paths; start-up JS 195.8 → 189.2 kB gzip, Home's lazy view 23.6 → 25.8 kB (ceiling
  raised to it). The 55 stub-less plugin-entry rows are dropped: no published plugin imports
  them. `kit:boundaries`: 0 known violations, 1 context crossing. The gate passed on the merged
  tree, on a renamed copy and on a renamed copy with every example removed. Not verified: a
  published plugin installed on the moved tree (CI's plugin job is the first). Next: S3 (a README
  and `CLAUDE.md` per package, guidance and docs paths), S4 (guards that still name files).
- **Guards after the move are merged (2026-12-03, `kit/b1-guards2`).** Every guard's scanned
  files were measured before and after the move. Six had gone vacuous and are fixed, each proved
  by a planted violation: `actor-constructions` (read no package), the thin-page api and query
  rules, six platform guards (missed the platform package by name). Never enforced before, now
  tests: `process.env` and Node-only APIs in source (`node-apis.test.ts`; the build never caught
  it), kit-contracts' strict dependency list, which packages carry class names, and each
  package's manifest against its imports. Floors on the non-negotiable scans. For B2: 234
  relative imports into private kit modules from 154 test files. Open: `gate --changed` misses 7
  of 73 repository-reading tests (the full gate runs them); secrets, routes-enqueue and the
  network guard have no path-scoped guard.
- **Package guidance and docs are merged (2026-12-03, `kit/b1-docs`).** Each of the nine
  packages has a `README.md` in one shape (and a `CLAUDE.md` of `@README.md`), ten areas have
  their own guide, and a kit-only test holds the shape, the folder rows, the import lines and
  every named path and subpath to the tree. Eleven `KIT.md` files of emptied folders are folded
  in and removed. Rule `paths:` globs follow the packages, with a test that fails on a glob
  matching nothing. Stale paths in guidance: 269 → 64, none a moved file. `plugin check`'s
  advice answers both the package paths and the paths an earlier plugin climbs to.
- **Open after B1, for the owner before 1.0 freezes the paths** (design doc, "As built: package
  guidance and docs", structure findings 1–12): the file service inside kit-ai's knowledge
  folder; budgets in two packages; the `autonomy_limits` table in kit-ai but administered by
  kit-agents; the audit prune in `runs/sweeps`; `requireMultiTenant` public twice; no public
  `features` subpath; LIKE-pattern helpers not public; `FILE_SCOPES` defined twice; 85 source
  comments naming old paths.
- **Guard gaps, for the guard's own slice:** `packages/kit-*` is steered, not sealed (the plan
  wants a sealed tier naming copy-out, patch and eject); a package's `CLAUDE.md` matches the
  app-guidance glob and passes silently; six steer rules match only moved paths.
- **The layout is not a tight freeze (owner, 2026-12-03):** "you can move all the files … it just
  needs to be internally consistent over time." Small moves need no sign-off; the layout data,
  `exports`, ledgers, stubs, READMEs and tree must agree afterwards. The tree and each package's
  `exports` are now generated from the folders (`node scripts/codemod/layout.mjs --write`); the
  recipe "How to move a module after the move" is in the design doc's "As built: structure fixes".
- **Structure fixes, phase 1, merged (`kit/b1-structure`):** the audit prune in
  `kit-agents/governance/`; one public home for `requireMultiTenant` (`org/tenancy`) and for
  `hasFeature` (`features/flags`); the LIKE helpers public through `kit-sdk/db` and the plugin
  API (882 → 885 members); `FILE_SCOPES` from kit-contracts only; comments outside kit-ai name
  only what exists, held by a test; three guides split under their caps. `BudgetExceededError`
  stays in kit-ai `spend/`. Phase 2 (after the unit split): the file service to kit-core
  `files/`, `autonomy_limits` to kit-agents, kit-ai's comments.
- **Structure fixes, phase 2, merged:** the file service is kit-core's (`files/files`); a unit's
  upload target may carry an `owner` (who may read a file of that scope, why a delete is
  refused), which is how the `documents` rules reach it without kit-core naming knowledge. A
  file whose scope no installed unit claims reads as 404 and deletes by the ordinary rules.
  `autonomy_limits` stays in kit-ai: the tool loop reads it. One `hasFeature(auth, …)`. Every
  kit package's comments are held to zero stale paths and decision numbers. A module that
  changes package is listed in `LAYOUT[id].crossed`.
- **kit-ai is three units, merged (`kit/b1-ai-split`):** `kit:ai` (base), `kit:chat`,
  `kit:knowledge`, each one line in `apps/web/src/kit.ts`. `pnpm examples remove feature-chat` or
  `feature-knowledge` removes the whole feature; a full app generates no migration and loses no
  ledger row; kit-ai has no context crossing left. A removed copy lints, typechecks and builds;
  what fails there is the kit's own tests of the removed feature (B2). Removing knowledge also
  takes the two example domains and two example agents. Open for 1.0: the closed contract sets
  (job types, subjects, the two knowledge flags, the `documents` upload target id) stay whole
  and inert after a removal. Measured, not built: what removing kit-agents would leave.
- **Phase B2 is designed (`docs/plans/hybrid-kit-1-0-phase-b2.md`, 2026-12-03)**: fifteen
  decisions for the owner (Part 0), ten slices (Part 8). Taken as recommended, being naming-level:
  one command file per tool at `packages/kit-tools/bin/<name>`; the test kit's public API is the
  15 helpers app tests import; the guard's present `sealed` tier becomes `generated`; package
  tests join the existing vitest projects; the default nav and Home pins go kit-only. Waiting for
  the owner: two ownership commands instead of four, whole-package eject only, the release
  manifest and lock file, abort on a patch that no longer applies, the exit test redefined,
  provisioning sealed, deleting the 0.x upgrader's suite, package tests in a copy.
- **B2 S1 merged (2026-12-04, `kit/b2-move`):** kit-tools (146 files), kit-testkit (77) and
  kit-evals (18) are packages; twelve in all. Every pnpm script keeps its name (33 re-pointed);
  the Claude Code hooks run `packages/kit-tools/bin/guard.mjs` and `update-check.mjs`;
  `scripts/` holds the kit-only maintainer files, `upgrade.mjs` and copies of the 38 library
  files it needs (S2 removes them). A renamed copy and an examples-removed copy pass the gate;
  two published plugins install and pass. `makeSession`, `renderWithProviders` and `rulesFor`
  must be called inside a hook or a test. Open: `@testkit/*` reaches the test kit's `internal/`;
  the published `install.sh` at release; the test kit's 12 imports of the platform package's
  testing internals.
- **B2 S7 merged (2026-12-04, `kit/b2-sql`):** the migrator applies the composed units' SQL
  supplements after the migrations on every run, in one transaction, as the migration owner; it
  reads them from the app's schema barrel. Before, the one supplement reached a database only
  because its SQL was pasted into a migration. The catalogue of a full app's database is
  unchanged.
- **B2 S3 merged (2026-12-04, `kit/b2-tests`):** 449 test files live in the packages they test
  (placement rules and table: `scripts/lib/test-homes.{mjs,json}`); the same 9,325 tests pass.
  An app keeps 129 test files (25 s on a renamed copy without package tests). No file imports
  another package's private modules, held by `test-imports.test.ts`; 47 modules became
  kit-internal for it. For S5: `testDirs` still lists every package in a copy; in a copy without
  knowledge, `roles-conformance` (2 files), `config/tool-egress` and `agent-run-workflow` fail
  beside the three the design named; app tests may still import kit-internal modules of
  packages other than the test kit.
- **B2 S5, composition half, merged (2026-12-04, `kit/b2-compose`):** an app's tests follow the
  units it composes: `@rocketflare/kit-testkit/fixtures/composition` (`composes`,
  `composedUnits`), each conformance suite names its unit, units declare
  `platformReadTables`, the demo seed writes only what the app has. A renamed copy without
  chat, knowledge or both passes every test under `apps/` with 0 failures.
  `example-agent-summarize-text` requires `feature-knowledge`. Left: 148 kit-internal imports in
  41 app test files, held by a baseline that only shrinks; a copy's full `pnpm test` still runs
  (and fails) the package tests of a removed unit until the gate tiers are built; the two CI
  plugins' own tests were reported failing 9 cases locally where CI passes, to be reconciled.
- **B2 decisions settled (2026-12-04):** the owner agreed every recommendation in the B2
  design's Part 0 (Q1–Q15), "for now": two ownership commands (`kit:verify`, `kit:own`),
  whole-package eject, the release manifest in kit-tools, `.rocketflare.lock.json`, an upgrade
  aborts when a patch no longer applies, the exit test is every package ejected, provisioning
  sealed, the 0.x upgrader's suite deleted with the cut, package tests in a copy run only for a
  patched or ejected package. Started the same day: the 0.x upgrader cut (S2), the manifest,
  lock and `kit:verify` (S4), the copy's gate tiers (rest of S5).
- **B2 S2 merged (2026-12-04, `kit/b2-cut`):** `scripts/upgrade.mjs` is a 30-line refuser over a
  self-contained `scripts/lib/replant.mjs`; whatever the flags it exits 1 and writes nothing.
  Proved from scratch copies at 0.52.2 and 0.52.3. The 38 duplicated `scripts/lib` files, the
  old upgrader and `upgrade-drift` are gone (`scripts/`: 99 tracked files to 61). Kept, because
  they test live code: `release-notes.test.ts` (195 tests) and 41 `upgrade-lib` cases, now in
  kit-tools. Gate: 9,240 tests. Left for the new upgrader (S8): retarget `kit:upgrade`, then
  make the refuser's three files kitOnly (until then they ship to copies); re-cover the four
  release-path containment cases; reuse or delete about a dozen dead 0.x exports in kit-tools'
  `upgrade-lib.mjs`. Left for the replant (B4): the drift normaliser's logic comes back from
  the `v0.52.3` tag. Not run: hand-over from copies older than 0.52.2.
- **B2 S5, gate tiers, merged (2026-12-04, `kit/b2-tiers`):** a copy collects, typechecks and
  lints a package's tests only once `ownership` records it patched or ejected
  (`@rocketflare/kit-tools/gate/test-tiers`; override `TEST_SEALED_PACKAGES=<id>,…|all`). tsc and
  Biome read a written form (tsconfig includes, `biome.json` skip list) that
  `packages/kit-tools/bin/test-tiers.mjs [--write]` checks and rewrites. Renamed copies without
  chat, knowledge or both pass the full gate with 0 failures; a plain renamed copy's gate went
  190 s to 75 s under load. With kit-ai patched on the both-removed copy, 50 files fail, all
  kit-ai host tests of the removed units: the accepted 1.0 limit. `gate --changed` now selects
  tests that read the tree through a tooling module (22 more files, about 10 s). Left:
  `kit:own` must call `writtenFormEdits`; a copy still typechecks sealed packages' source.
- **B2 S4 merged (2026-12-04, `kit/b2-verify`):** `packages/kit-tools/release.json` (generated by
  `pnpm kit:manifest`, committed, checked in Kit checks: full sha256 of every tracked package
  file, 1,507 files), `.rocketflare.lock.json` (written by the rename; package digests and every
  scaffold file as born), and `pnpm kit:verify` as the gate's first step (about 0.1 s; exit 0
  clean, 1 differences, 2 cannot verify). The rename no longer touches `packages/kit-*`, so in a
  copy the packages, `@rocketflare/shared`, the RLS role `rocketflare_app` and the security
  sandbox's names keep the kit's names. **Working rule:** any edit under `packages/kit-*` needs
  `pnpm kit:manifest` before the commit, after the ledger. Open on the frozen formats: the
  dependency check includes devDependencies; how broad the lock's scaffold half is; the shape
  of `overrides`. A 0.x copy's own role name, seed salt and test-database stamp must be carried
  by the replant.
- **Found in CI after the S4/S5 merges, fixed on the branch:** the rename now keeps
  `@rocketflare/plugin-*` as it keeps every sealed package's scope; the CLI and eval unit test
  steps pass when an app has no test files of its own (a copy with every example removed).
  **Working rule:** `packages/kit-tools/release.json` conflicts on every parallel merge; take
  either side and regenerate (`pnpm kit:ledger`, then `pnpm kit:manifest`).
- **B2 S6 merged (2026-12-04, `kit/b2-own`):** `pnpm kit:own <piece> copy-out|patch|eject|release`
  (a plan first, writes with `--apply`), one schema and reader for `ownership` and `overrides`
  (`packages/kit-tools/src/upgrade/ownership.mjs`), the guard's tiers `generated`, `sealed`,
  `open`, `steer` (sealed refuses every time over `packages/kit-*` and `packages/plugin-*`;
  silent for a patched or ejected package), `localEdits` converted on the first run. Copy-out
  lands in `apps/web/src/own/<pkg>/…` by default and refuses a module with identity (found by
  a source scan). `release.json` splits runtime from dev dependencies; dev ones are checked
  only for a patched package. Proved on a renamed copy: tamper, patch round trip, copy-out of
  a UI component and a server module, eject and re-seal, `--all eject`. Left: the upgrader's
  half of each promise (S8); after `--all eject`, kit-core's `env-schema` test expects the
  kit's `APP_NAME` (S9); a converted `localEdits` entry is a patch record with no patch file
  until the replant re-makes the edit (B4).
- **B2 app-test imports merged (2026-12-04, `kit/b2-imports`):** kit-internal imports in app
  files went from 148 in 41 files to 17 in 7, each survivor named with its reason in the
  shrink-only baseline. 13 kit halves of app tests moved to their packages; new public test-kit
  fixtures (`fixtures/agent-runs`, and additions to `ai`, `auth`, `knowledge-facts`, `plugins`,
  `ui`, `bindings`). `@testkit/*` resolves only the test kit's public entries; published
  plugins import only `@testkit/integration` and `@testkit/unit`, so none breaks. Nine modules
  no other package reaches became private. Two public widenings: `actorRef`/`ActorRef`
  (kit-core roles) and `toolProblems`/`ToolProblem` (kit-tools). Gate: 9,315 tests in 680 files.
- **B2 S9, the exit proof, merged (2026-12-04, `kit/b2-exit`):** on a renamed copy,
  `pnpm kit:own --all eject --apply` then the full gate is green in 94 s, running every
  package's tests over the copy's app (7,955 tests). An app whose `ownership` ejects every
  package has left the kit (`leftTheKit` in `ownership.mjs`): the guard stops steering, the
  update check goes silent, `kit:verify` says so; generated files are still refused. New CI
  job `exit`, "Gate on a renamed copy, every package ejected", on every push (about 5
  runner-minutes). With chat and knowledge removed and everything ejected, 309 tests in 77
  package files fail, every one on a removed unit: the accepted 1.0 limit. kit-ui alone and
  kit-tools alone eject and gate green. Left for S8: the new upgrader's refusal when kit-tools
  is ejected.
- **Owner, 2026-12-04, on the exit proof's choices:** agreed. Generated files stay refused after
  an app leaves the kit; ejecting kit-tools alone does not silence the update check; the
  `exit` job runs on every push for now. **CI is slow and expensive: reduce it after 1.0
  ships** (candidates: `exit` only on `main` or when `packages/**` changes; the same look at
  the other renamed-copy jobs and the plugins job).
- **B2 S8, the 1.x upgrader, merged (2026-12-04, `kit/b2-upgrader`):** `pnpm kit:upgrade [--to]
  [--apply] [--no-gate] [--no-fetch]` runs `packages/kit-tools/bin/upgrade.mjs`: a plan by
  default; every check (both release trees against their own `release.json`, every path,
  every patch in memory, every scaffold decision) before the first write; undo is always
  `git checkout -- . && git clean -fd`. It hands over to the target release's upgrader
  (`KIT_UPGRADE_ROOT`), refuses an ejected kit-tools, re-applies patches with exact lines (a
  hunk may move, never fuzz) and re-saves them, replaces untouched scaffold files in the app's
  names, and leaves every changed one alone with the kit's diff. The 0.x refuser's three files
  are now kit-only. The lock's scaffold half no longer holds generated files or
  `CHANGELOG.md`, and hashes the root version as `0.0.0`. Proved across local releases 1.0.0
  → 1.0.1 (patch moved and re-saved, migration generated, gate green) and a 1.0.2 whose patch
  fails (exit 1, tree clean). Open: tags are unsigned; no pnpm catalog, so an install can
  resolve versions the release never tested (`kit:verify` flags them after); a changed kit
  guidance file is left alone with a diff; `kit.repo` must be the kit's GitHub URL or two app
  tests fail; `.rocketflare.json` `format: 1` not added; renamed files, a removed package and
  multi-release jumps tested on fixtures only or not at all. An independent review follows.
- **B2 S10, docs, merged (2026-12-04, `kit/b2-docs`):** CONCEPTS §13 rewritten as "The kit and
  the app"; `KIT.md`, the per-directory guidance, rules, the `rf-*` skills (`rf-upgrade` for
  1.x, `rf-how-do-i` on the four levels and tests), the twelve READMEs, CONTRIBUTING (ledger,
  then manifest, then checks) and 118 unreleased fragments brought to the packaged tree. New
  guard `apps/web/tests/kit-only/doc-references.test.ts`: a missing path, a broken link or an
  undefined pnpm script in tracked Markdown fails (58 hits before, 0 after). Open:
  `kit:release`'s `app_steps` rule has one registered step the 1.x upgrader cannot run; some
  Phase A fragments still read as 0.x ports; `KIT.md` is 286 lines against a 200-line target.
- **B2 review of ownership and the upgrader, merged (2026-12-04, `kit/b2-review`):** an
  independent agent attacked `kit:own`, `kit:verify`, the guard and `kit:upgrade`, then fixed
  what it found, each with a test. Undo holds: SIGKILL at seven points of a ten-write plan,
  `git checkout -- . && git clean -fd` restored identical bytes each time. Fixed: a patch hunk
  with repeated context landing on the wrong copy (now mapped through an edit script); a
  case-only rename losing a file on macOS (refused, in `kit:release` too); a write to a
  git-ignored path (refused); a partial write under a read-only folder (refused first); guard
  bypass by `..`, symlink or case; `kit:verify` missing ignored files in a package and
  escaping patch parts; a moved tag hidden as a fetch failure (refused). Added:
  `.rocketflare.json` `format: 1`; the pin command for each drifted dependency; a `kit.repo`
  mirror no longer breaks tests; `kit:own release --discard`. **Working rule:** a slice that
  can damage a user's tree gets an attacking review by a fresh agent before it counts as done.
  Open for the owner: signed releases; a report section for replaced files that run code;
  file modes in the manifest. 1.0.0 freezes for every later release: tags `X.Y.Z` that never
  move; no case-only path twins, submodules or links out; a `release.json` the 1.0.0 verifier
  accepts; `packages/kit-tools/bin/upgrade.mjs` with today's four flags, `node:` and relative
  imports only, reading the format-1 manifest, lock and `.upgrade/<v>/tree`.
- **Owner, 2026-12-04, on the review's open items:** signed releases "can come later with LTS
  versions" (unsigned for 1.0, said so in the hand-over line and the known gaps); the upgrade
  report lists replaced files that run code; file modes stay out of the manifest;
  `kit:release`'s `app_steps` rule is dropped for 1.0. Docs' leftovers accepted as
  recommended: older fragments stay until the replant guide is written (B4); `KIT.md` is
  trimmed later. All built in the closing slice (`kit/b2-close`).
- **B2 closed (2026-12-04, `kit/b2-close`):** the upgrade plan and report list every scaffold
  file that runs code (`runsCode`, 12 rules in `packages/kit-tools/src/upgrade/runs-code.mjs`),
  printed before `--apply` is offered; `kit:release`'s `app_steps` rule and its one step are
  removed; the hand-over line and the report say releases are unsigned and that signing comes
  with the long-term-support versions; the docs match the reviewed code, and `rf-upgrade`
  lists all 40 refusals, derived from the code. **Phase B2 is complete:** S1 to S10, the
  attacking review and this slice are on `kit/1.0-phase-b`. Left open, none blocking B3:
  `runsCode` proved on fixtures only; 17 kit-internal imports in 7 app test files; the lock's
  scaffold half and the report shape get a last look by the owner before 1.0.0 freezes them;
  CI reduction after 1.0; `KIT.md` at 289 lines; a stray `apps/web/_introspect.mjs`.
- **B3 and B4 designed (2026-12-04):** `hybrid-kit-1-0-phase-b3.md` (plugins become sealed
  packages) and `hybrid-kit-1-0-phase-b4.md` (the replant), each with a decisions table for the
  owner (Q1–Q18, R1–R15), not yet answered. **The order changes:** B3's kit-side slices P1 to
  P7 must ship inside kit 1.0.0 (21 plugin-API members are written by the app, and plugin
  engines import their own routes and pages: neither can hold in a sealed package); the plugin
  majors follow 1.0.0. The "hash warning" for published plugins does not exist: an app cannot
  compare hashes until it carries a generated API table. B4's inventory of nine copies
  (letters only): 47% to 97% of files identical to the kit at the pin; edited sealed code from
  2 to about 80 files per copy; twelve missing seams listed, for the owner to choose which
  enter 1.0.0; the replant starts from 0.51.0 or later with no hop to 0.52; the pilot is the
  lightest copy. Started: B3 P1 (kit-sdk forms of the app-written members), needed under
  every option.
- **B3 P1 merged (2026-12-04, `kit/b3-p1`):** 26 plugin-API members were defined in app files
  (the design counted 21); 25 now have a kit-sdk form that takes the context (new subpath
  `kit-sdk/units`; `allTables(db)`, `extensions(ctx, key)`, `listAgents(ctx)`,
  `listBindableAgents`, the two UI extension hooks, `ToolCtx.platform`), and the app's old
  names are deprecated adapters over them. `workflowCtx` stays the app's: a sealed plugin will
  export a class factory (described, not built). `plugin check` warns
  `<id>:app-written:<entry>:<symbol>` with the form to use (35 across the nine public
  plugins; 0 failures before and after); a kit-only test fails on any new app-written member.
  The example imports none. Surface: 892 members. Not run: the commercial plugins against
  this branch; any published plugin on the new forms.
- **B3 and B4 decisions settled (2026-12-04):** the owner: "all as recommended, we can ignore
  rocketpod for now". B3 Q1 to Q17 stand as recommended; Q18 (the fork) is set aside. Read as
  also covering B4's R1 to R15 and the missing seams to build for 1.0.0: nav badges from
  units, user-menu items from units, response headers from config, a document filter on
  knowledge search, and the richer side nav model; the sign-in frame and the rest wait for the
  pilot. Started: B3 P2 (assembly helpers), P3 (plugin packages sealed and owned), P4 (the API
  hash table), and the five seams.
- **B3 P2 merged (2026-12-04, `kit/b3-p2`):** `@rocketflare/kit-sdk/assembly`: `withRoutes` and
  `withPages` (with `PluginRoutes`, `PluginPages`) attach a scaffold's routers and pages to its
  engine and return the same unit type; a wrong prefix or an empty assembly does not compile.
  The manifest gains `scaffold.assembly { server, ui, cli }`, from which the barrel lines are
  derived. An old-shape plugin loads unchanged with one `no-assembly` warning. Once a plugin
  declares an assembly, an engine file importing its own scaffold fails `plugin check` and the
  units test. The example is converted (`server.ts`, `ui.ts`; the engine's UI half is
  `ui/engine.ts` until P7). Read against the other eleven plugins: the helpers fit all but the
  commercial site builder, which needs its own design. Surface: 896 members. Not run: any
  published plugin converted; `plugin upgrade` from the old shape to an assembled release.
- **Five app seams merged (2026-12-04, `kit/b3-seams`):** on the existing unit slots, with an
  app form in `createKitUi` and the app's composition. Nav badges (`navBadges`, a unit-keyed
  source, tones `warning`/`accent`, no polling); user-menu links (`userMenu`); the side nav
  model (`NavGroup.section`, `.action`, `.rows`; `NavItem.activeOn`/`notActiveOn`); response
  headers (`responseHeaders` middleware after the security headers: adds only, refuses the
  kit's security headers and cookies at start; `NO_INDEX` in config, `true` in the staging
  toml); a knowledge filter (`KnowledgeFilter`, `searchKnowledge({ filters })`,
  `knowledgeSearchTool` for a unit's narrowed tool: it can only narrow). Each used once in
  the example domains. Against the nine copies' edits: knowledge 2 of 2 replaced, headers 2
  of 3, badges 2 fully and 2 partly, side nav 2 and 3, user menu 0 and 2. Not run: the
  filter under the neon driver; the nav in a browser.
- **B3 P4 merged (2026-12-04, `kit/b3-p4`):** `packages/kit-tools/api.json`, the API table
  (5,338 members with hashes and state; about 380 KB; written by `pnpm kit:ledger`, sealed,
  swapped on upgrade). `compareWithApiTable` decides: a removed or missing member refuses
  `plugin add|upgrade` (exit 6, nothing written) and fails `plugin check`; a member whose own
  signature changed refuses unless `--accept-changed`; a change only in a reached type warns;
  a plugin with no hashes is compared by name. `plugin export` records `hashes` and
  `hashesFrom` in an app. `scripts/plugin-api-range.mjs` prints the kit range a plugin fits.
  **Working rule, the order after a package edit:** `pnpm kit:ledger` (writes the table too),
  the plugin API doc, `pnpm plugin export example-feature --in-place`, `pnpm kit:ledger`
  again if the export changed, then `pnpm kit:manifest`. Open: `peers#allTables` hashes the
  app's whole schema, so its hash moves in a host with plugins installed.
- **B3 P3 merged (2026-12-04, `kit/b3-p3`):** one definition of a sealed package
  (`sealedPackageOf` in `release-manifest.mjs`: `packages/kit-*` and an installed
  `packages/plugin-<id>`, sealed when it has its own `release.json` or a lock row; with
  neither it is the app's own plugin and nothing checks it). `buildPluginRelease` writes a
  plugin's `release.json` (keyed `plugin`, with a `scaffold` map); the lock gains `plugins`
  (still format 1); `kit:verify` checks each plugin against its own manifest; `kit:own
  plugin-<id> …` works as for a kit package (`patches/plugin-<id>.patch`). `kit:upgrade`
  never writes a plugin package or its lock row, and refuses `--apply` on
  `plugin-incompatible` or `plugin-clash`. Joined to P4 on the branch:
  `comparePluginWithKit` reads the target release's `api.json` (removed → refuse; own
  signature changed → refuse; no table or no hashes → a warning). Chosen: `--all eject` and
  `leftTheKit` count kit packages only; the vendored example is the kit's and gets no
  `plugins` row. Proved on a fixture plugin only. Found: `agent-run-settled`'s depth-limit
  test takes 3.2 s alone.
- **Slow tests fixed at the cause, merged (2026-12-04, `kit/b3-slow`):** a production bug found
  by measuring: each mount's middleware was registered on both `prefix` and `prefix/*`, and
  in Hono `/x/*` also matches `/x`, so a request to a mount's own path ran auth, the unit
  door, the feature gate and a public mount's rate limit twice (9 queries where 6 are needed;
  a rate limit counted double). Now registered once, held by
  `apps/web/tests/api/mount-middleware-once.test.ts`. Tests: matrices that sent 20 to 150
  independent requests in series now send them together; three tests that waited on real
  pauses take an injected one (`retryDelayMs`, `idleCapMs`); the depth-limit test went from
  3.2 s to about 190 ms alone. Ten touched files: 141.9 s to 41.4 s summed at load 18 to 20.
  One of four gates still failed, at load 39, with 28 timeouts in one minute, cause not
  proved; the suspect is a new Postgres connection per request in the test stand-in for
  Hyperdrive. Reported, not changed: an agent run makes about 65 queries.
- **B3 P5 merged (2026-12-04, `kit/b3-p5`):** `pnpm plugin convert <id>`
  (`packages/kit-tools/bin/plugin-convert.mjs`, library in `src/plugins/convert/`): a plan by
  default; exit 3 when items are left for the author, each with its kind and fix. The example
  converts with 0 items left and typechecks alone with 0 errors (a kit-only test does it in a
  scratch copy; the conversion itself is not committed until P7). Four public plugins
  converted in scratch clones: every file placed, 3 to 16 items left each (app-written
  members, the missing assembly, engine/scaffold crossings); none runs its tests until its
  author writes the assembly files. `allTables` is name-only in the API table. New public
  names: `KitSchema`, `KitConfig` (kit-sdk types) and five knowledge-resolver exports. Chosen:
  scaffold tests stay at `apps/web/src/plugins/<id>/tests/`; convert writes no `release.json`.
  Left for P6/P7: `pluginRoots` and eight tests still know only tree plugins.
- **B3 P6 merged (2026-12-04, `kit/b3-p6`):** `pnpm plugin add|upgrade|remove|export|list|check`
  for a plugin that is a sealed package (`packages/kit-tools/src/plugins/package/`), on the
  upgrader's own functions, parameterised (`extractTree`, `verifyReleaseTree`, `writeEntry`,
  `patchTarget`). A source is a package when it has `plugin.json` beside `package.json`; tree
  plugins keep the old path. Proved on a renamed copy with a fixture plugin at three releases:
  add, verify, gate; a scaffold edit and a `kit:own` patch; upgrade (patch carried, edited
  file left with the diff, new file added); a release that breaks the patch refused with a
  clean tree; remove returning the tree to the renamed copy as born. Refused, with manual
  steps: moving an installed tree plugin to its package major. Remove needs
  `--force-app-owned` for a patched or ejected package or app-changed files. Fixed at the
  merge: `plugin check` treats a package with neither a release manifest nor a lock row as
  unsealed (the convert test and the new check disagreed). To reconcile in P7:
  `docs/plugins/<id>/**` in the surface's `paths` (convert lists it, add does not). An
  attacking review follows.
- **B3 review of the plugin tooling, merged (2026-12-04, `kit/b3-review`):** a fresh agent
  treated a plugin release as an adversary, then fixed what it found, with 42 attack tests.
  Fixed: scaffold landing outside the plugin's own folders (`.github/workflows`,
  `.claude/hooks`, `scripts/`, another unit): now three fixed folders only; a scaffold file
  byte-identical to an app file claimed as the plugin's, then deleted by `remove`; a package
  name shadowing `react` or a kit package, or breaking a barrel import with a quote: now
  `@<scope>/plugin-<id>` only; unchecked assembly paths; control characters forging plan
  lines; a plugin made to look app-owned by deleting its manifest and lock row (the surface
  record now keeps it sealed); the API check trusting declared `uses` over actual imports; a
  patch base not checked against the lock row. Added: `plugin.json` `format: 1`; the plan
  prints a trust line, the release's install scripts and its dependencies. Undo holds under
  SIGKILL at six points each of add, upgrade and remove. Tree plugins: 0 differing output
  lines against the base across add, check, upgrade, remove. The tree-to-package upgrade
  stays a refusal, now with a read-only report (the app's changed files, their diffs and new
  homes, the table comparison). **Working rule confirmed:** a local gate never has other
  plugins installed; a test that reads `plugin check` or the plugin lists must hold in a host
  with others. Open for the owner: `--accept-changed` per member; one-step tree-to-package
  upgrade (needs tree `remove` as a planner); a lock against two commands at once; the
  three-folder rule excludes a plugin that ships a host file elsewhere.
- **B3 P7 merged (2026-12-04, `kit/b3-p7`): the kit side of B3 is complete.** The example
  plugin is `packages/plugin-example-feature/` (`@rocketflare/plugin-example-feature`, at the
  kit's version), sealed by the kit's own `release.json`: no `release.json` of its own, no
  `plugins` row; verified, owned and upgraded as a kit package; its scaffold at its app paths
  and, byte for byte, under the package's `scaffold/`. `pluginRootsOf` and thirteen tree-only
  assumptions widened to both shapes. Convert and add write one surface record
  (`packageSurfacePaths`); one definition of `uses` (`usesOfSources({ packages: true })`) for
  export, convert and the declared-against-actual check. Found by the copy proof and fixed:
  removing the example in a copy; `kit:verify` and `kit:upgrade` over a removed example;
  `kit:release` now stamps every package's version (it never had). Proved on a renamed copy:
  as born, a patch round trip, every example removed, every package ejected. 13 packages.
  Left: P8 (kit 1.0.0, the owner's call), P9 to P12 (plugin majors, after 1.0.0), P13 (remove
  the deprecated stubs and tree-plugin support). Small follow-ups: `plugin check <id>`
  scoped to the named plugin; `--accept-changed=<member,…>`; a lock against two plugin
  commands at once; the one-step tree-to-package upgrade before the first plugin major.
- **B4 R1 merged (2026-12-04, `kit/b4-r1`):** `node scripts/replant/inventory.mjs <copy>`
  (kit-only; `scripts/replant/{inventory,classify,normalise,git-read}.mjs`): every file of a
  0.x copy gets one class (identical, own, edited with its 1.0 home, test, guidance,
  regenerated, carry, plugin, deleted) and a stable id. It reads the copy only through git
  with `GIT_OPTIONAL_LOCKS=0` (a plain `git status` rewrites the index), translates with the
  pin's own rename rules extracted from the kit's history, and formats both sides with one
  Biome. A scratch copy from tag 0.51.4 with five hand edits: 1,614 files, the five classed as
  expected, no false edit, about 3 s. The rename map: the layout wins where its path exists
  in 1.0, otherwise git (102 disagreements; the layout data is stale for the 12
  `agents/tools` files, which are in kit-ai). A pin below 0.51.0 is inventoried and told the
  replant will refuse it. Not run: a real copy; a copy that reached 0.51 through several
  upgrade hops.
- **B4 R3 merged (2026-12-04, `kit/b4-r3`):** `node scripts/replant.mjs check|inventory|plant|
  status|refresh` (kit-only; one file per command in `scripts/replant/`). `plant` makes a
  branch `replant/<version>` in a new worktree beside the copy, in three commits (plant: the
  release tree verified, renamed with the copy's names, the lock as born, `replanted`
  stamped; install; examples), each with `Replant-*` trailers. The copy's HEAD, index,
  working tree and refs are never written; nothing is pushed. State at
  `<worktree>/.upgrade/replant-<version>/state.json`, rebuilt from the trailers when lost;
  killed at any step, the next run resumes or restarts. A real run from tag 0.51.4: check
  2.5 s, plant 6.8 s, `kit:verify` clean over 13 packages, typecheck and lint green; the
  planted app's gate green only step by step (two timeouts at load 43). Not built yet:
  `next`, `db`, `finish`, placing the skill.
- **B4 R5 merged (2026-12-04, `kit/b4-r5`), the database step.** Proved on Postgres 17, tests
  kept: grants, default privileges, memberships and policies follow `ALTER ROLE … RENAME`
  (the OID is unchanged; the rename is server-wide); an MD5 password is cleared, SCRAM
  survives; it needs CREATEROLE and ADMIN OPTION on the role. The role phase renames
  `<snake>_app` to `rocketflare_app` when only the old one exists and `.rocketflare.json`
  `replanted.legacyRole` names it; refuses while a session is connected as the old role,
  when the old role can log in until `APP_DATABASE_URL` names the new one, and for a
  privileged or owner role; "both exist" changes nothing and says what to check. **The
  settled design was wrong on one point:** carried migrations cannot stay unrewritten, since
  `CREATE POLICY … TO "<snake>_app"` fails on every fresh database; `carry-migrations`
  rewrites the role name in the SQL and the snapshots' policy roles (the journal untouched),
  after which `db:generate` emits no policy statements instead of 51 `ALTER POLICY`. Also
  `db-check` (refuses destructive SQL without a recorded reason) and `parity`. Fixed in
  kit-tools: `db:generate`'s scratch check left `rocketflare_app` behind. Ships in 1.0.0:
  the role phase's change, the `replanted` key, that fix; the rest is kit-only. Proved end to
  end under both drivers from a 0.51.4 database with demo data: renamed, parity equal,
  isolation holds as the new role, the reverse rename restores 0.51.4. Not verifiable
  locally: Neon's control plane (rename rights, branch inheritance). Open for the owner:
  rewriting carried migrations; whether "both exist" gets an explicit move step; a database
  rolled back to 0.x is frozen on its 0.x line.
- **Found in CI after the B4 merges, fixed on the branch:** the replant database suites that
  run drizzle-kit and a whole crossing against the kit's own schema skip in a host with other
  plugins installed (third failure of this kind). **Working rule:** a test that reads the live
  schema, surfaces, tomls or plugin folders holds in a host with other plugins or skips there
  with a stated reason; agents say which of their tests read the live tree.
- **B4 R2 merged (2026-12-04, `kit/b4-r2`):** `node scripts/replant.mjs rewrite <replant
  worktree>` over `scripts/replant/maps.mjs` (a path map and a symbol map per pin and target,
  built from the pin's sources and the ledger, cached outside the copy: for 0.51.4, 1,336
  paths; per name 5,112 public entry, 1,006 kit-internal, 1,337 private, 318 gone, 2 renamed).
  It rewrites imports, exports, dynamic imports and `vi.mock` paths, renames through the AST
  with a shadowing check, gives kit names back, and raises the rest as items by kind
  (`internal`, `private`, `gone`, `app-added-to-kit-module`, `ambiguous-split`,
  `mock-of-sealed`, `unsafe-rename`, `deprecated`). Always rewritten from the copy's own
  text, so a re-run is stable and a hand fix is never undone. Measured on the kit's own example
  domains as written at 0.51.4: 125 import declarations, 124 as the maintainers wrote them for
  1.0, the one difference a code change; 0 items; they typecheck in a 1.0 tree. The layout
  lookup now follows a pin path through git renames to the layout's base (disagreements 20
  to 7, all retired files). Stress run over 315 kit tests as if own code: 907 items, as
  expected of code that reaches kit internals. Not run: a real copy.
- **B4 R6 merged (2026-12-04, `kit/b4-r6`):** `node scripts/replant.mjs guidance|tests <replant
  worktree>`. Guidance: the copy's own text goes below `@KIT.md` in the same folder's
  `CLAUDE.md`, to `.claude/rules/app/<name>.md` with its `paths:`, to `docs/app/…`, or (an
  edited `rf-*` skill) to `docs/app/kit-edits/`; a folder that is gone or sealed in 1.0 parks
  its text where nothing loads it; a glob that matches nothing in 1.0, a stale 0.x path, text
  resembling a kit line (kept in a comment beside it) and a file over 40,000 characters each
  become an item. Tests: unchanged kit tests dropped; a changed one by its home (carried as
  the app's with three texts to reconcile; dropped where 1.0 made the pin app data; linked to
  the sealed edit it travels with; whole added blocks extracted to `<name>.app.test.<ext>`);
  own tests carried, with each now-internal helper listed. A file changed since the plant is
  a conflict, never overwritten. A real run from tag 0.51.4: 385 unchanged kit tests dropped,
  the rest as designed, second runs commit nothing. Hand-kept lists to watch: `MAKEUP_PINS`,
  `TESTKIT_REPLACEMENTS`.
- **B4 R4 merged (2026-12-04, `kit/b4-r4`):** `node scripts/replant.mjs carry <replant
  worktree> [--only <seam>]`: twelve seams, one module and one commit each (migrations with
  the role rewrite, tomls, dev-vars, config, brand, theme, runtime-names, hooks, ci, assembly,
  provenance, own). It reads the app only through git at the branch point, checks every write
  before the first, and turns what a seam cannot do into a `carry-leftover` item, with a
  proposal where one helps. A real run from tag 0.51.4 with an own domain: 12 commits, 21
  writes, 5 items (`db:generate`, the Env types, the untracked `.dev.vars`, the brand's other
  name sources, the scaffold tests that pin the bundled brand); `kit:verify` clean, lint
  green, one typecheck error, the own domain's import, which `rewrite` takes. §18's replant
  text differs from the 1.0 tree in ten places, listed in the As-built entry. Found: 1.0's
  scaffold tests pin the bundled brand name and tagline (`brand-pins`, `brand-assembly`,
  `runtime-names`, `health`, `oauth-consent`), so an app that sets its own must edit them.
- **B4 R7 merged (2026-12-04, `kit/b4-r7`):** the item loop, `node scripts/replant.mjs next|done|
  finish`. `next` prints one item with what it needs (the old diff, the 1.0 home, a three-way
  proposal for a scaffold edit, three texts for a test, the ownership ladder with each rung's
  evidence and command for a sealed edit) and marks it doing; `done <id> --note … [--rung r]`
  refuses unless the item's paths changed, `kit:verify` is clean and the rung's record exists,
  then commits with `Replant-Item`; `finish` refuses with open items, runs the install,
  `kit:verify` and the gate, writes `docs/app/replant-<version>.md`, removes the skill and
  prints the database and hand-over commands without running them. The skill
  `.claude/skills/rf-replant/` is placed in the worktree by `plant`, never committed. The
  refusal a 0.x copy prints now gives the exact clone, install and check commands with the
  repository read from the copy's own provenance, tried as printed. Rehearsed by hand on a
  scratch copy from 0.51.4 with one edit per rung and an own domain: 12 items closed
  (obsolete, a seam, a move, a copy-out, a patch, a scaffold proposal), 223 s to the last
  `done`, the planted app's gate green, `main` fast-forwarded by the printed hand-over. Found
  and fixed: the entry point ran nothing through a symlinked path; the rewriter skipped own
  files the carry had written. Open: own files moved out of an emptied folder must land in
  the importing domain (the unit boundary failed the final gate once); the inventory's item
  estimate undercounts; a 0.52.3 copy prints its own older refusal. Not run: a Claude session
  following the skill; a real app.
- **B4 R8 merged (2026-12-04, `kit/b4-r8`):** `node scripts/replant.mjs plugins <replant
  worktree> [--check] [--plugin-source <dir>]`. The kit's reference plugin is 1.0's package;
  a published plugin keeps its tree shape, each unedited file written as 1.0's `plugin add`
  writes the release, each edited one kept with the 0.x names given back and a deferred
  `plugin-edit` item; the app's own plugin goes through the import rewriter and is recorded
  `appOwned`. One rule for "the app's own" (`pluginOrigin`): its `source.repo` is absent,
  `local`, `.` or one of the copy's own remotes (0.51 recorded an app's plugin with its
  repository like any other). The first 0.x app with real plugins on the 1.0 tree: a scratch
  0.51.4 copy with analytics 3.18.0, web-knowledge 3.18.0 (one file edited) and an own
  plugin replants to a tree where `kit:verify` is clean, `plugin check` has no failures,
  `db:generate` emits nothing on a plugin's table, and the gate is green. **Found in 1.0's
  test kit:** a tree plugin's server test whose first import enters the plugin reads the
  server barrel half-loaded (`UnitListError`, 27 to 91 failures) until
  `import '@/plugins/api/peers'` comes first; the step adds that line. Also found:
  `plugin upgrade` on an `appOwned` tree surface says "no reachable source";
  `plugin-list-agents.test.ts` fails when run alone.
- **1.0 polish merged (2026-12-04, `kit/polish`):** seven kit-side fixes. (1) A tree plugin's
  tests load in any order: `apps/web/src/plugins/api/peers.ts` imported the unit list, which
  imports the server barrel, which imports the plugin still loading (`UnitListError`); it now
  reads the assembled app from `units/app-units.ts`, the shared test projects load the app
  first (`apps/web/tests/shared-setup.ts`), and isolated files get it through
  `provideTestApp(loader, { wanted })`. CI had passed only because a fresh runner has no
  vitest results cache, so the one test that enters a plugin first never ran first. (2) Three
  files that passed in the suite and failed alone, same cause; 477 config and api files now
  pass isolated. (3) The app's brand tests read `BRAND` from `@/brand`; the kit's own values
  are pinned in kit-only `brand-values.test.ts`; a renamed copy with its own name and tagline
  gates green. (4) `plugin upgrade` on the app's own tree plugin exits 0 and says so. (5)
  `plugin check <id>` scopes findings and exit code to the named plugin. (6)
  `--accept-changed=<entry>#<name>[,…]`; the bare flag is refused with the flag to copy. (7)
  One lock for every command that writes a tree, `.upgrade/tree.lock`
  (`packages/kit-tools/src/upgrade/tree-lock.mjs`): a second writer refuses, a dead holder is
  taken over, plans take none. **Working rule:** `pnpm -s test` makes
  `package-typecheck-gate.test.ts` fail falsely; run tests without `-s`.
- **B4 R9 merged (2026-12-04, `kit/b4-r9`), the dress rehearsal.** A scratch copy shaped like
  the measured middle-to-heavy copy (one real upgrade hop to 0.51.4, two own domains,
  analytics and web-knowledge with one edit, an own plugin, 47 edited kit files, a seeded
  two-tenant database in its own container) replanted by following the guide and the skill
  literally: scripted phases about 6 minutes, the loop 79 items in about 21 minutes for one
  agent, the database step 5 minutes. `kit:verify` clean, no own test lost, 157 plugin tests
  green, parity equal, isolation holding as the renamed role, the app answering on 1.0, the
  rollback working. Sealed edits: 3 obsolete, 10 by a seam, 2 moved, 3 patches; no copy-out,
  no eject. **Verdict: ready for a supervised pilot, not an unattended one.** `finish` needed
  five gate runs, each failure a kit test that a new patch, a role cell or a changed route
  brought into the gate and the loop never ran. Fixed with tests: own files from an emptied
  folder go into the importing domain; the item estimate (57 where the old formula said 24);
  the symlinked-path entry guards; `next` offering the plugins phase; a kit test file dropped
  whole with the copy's own block in it; parity reading a NULL ACL as no grants. The inserted
  test-order line is removed (the polish slice fixed its cause); the replant's writers take
  the tree lock. **Design correction:** one domain named after the app cannot hold its
  registrations (ids must start with the domain's id; a domain imports only its own folder):
  each feature becomes its own domain. **Kit items found:** a kit-core test pins `AppConfig`
  to the kit's four slices; kit-core tests read the app's `@/kit` and pin default role cells;
  a hue-only rebrand fails kit-ui's contrast floor (2.88:1); `ROLE_PINS_WRITE` rewrites
  escapes; the conformance suite has no per-case waiver; no CLI test helpers. Not exercised:
  enforced tenant scope, Neon, a staging deploy, the copy-out and eject rungs.
- **Kit fixes from the rehearsal, merged (2026-12-04, `kit/kitfix`):** package tests hold in an
  app that changes its brand, config, roles, domains and plugins. Proved on five renamed
  copies with every package ejected (base; an app with its own name, hue, `appConfig` slice,
  cells, role, domain and analytics; chat and knowledge removed; two heavy role matrices).
  Fixed: `AppConfig` pinned to four slices (now "extends"; the exact pin is kit-only); a
  rules test reading the app's cells (a fixture matrix); brand-tooling tests assuming hue 35;
  72 package test files and 10 scaffold tests expecting the kit's default cells
  (`withKitDefaultRoles()`). Left, correctly: 312 tests of removed units (the accepted limit)
  and an app's own unregenerated files. The `--flare` fallback failed the 3:1 floor at 206
  of 360 hues in the dark theme; it is now `color-mix(in srgb, warning 40%,
  neutral-content)`, passing at every hue (a test sweeps all 360). One `isEntry`
  (`packages/kit-tools/src/repository/repo-paths.mjs`) replaces a path comparison that made
  19 scripts and bins do nothing when started through a symlinked path, among them release,
  ledger, manifest, the deploy bundler and the security audit's guard hook. The role-pins
  writer is byte-stable. A global type's ledger hash no longer depends on which files are in
  the program. New: `@rocketflare/kit-testkit/fixtures/cli`; `FetchLike` in
  `kit-cli/plugins/api`. Docs: one domain per feature; code two domains share goes under
  `packages/shared/src/` (a shared folder under `apps/web/src/` is refused, with a
  misleading message). Designed, not built: a per-case waiver in the route conformance suite
  (`RouteHost.waive`). Open for the owner: the kit's default roles applied at test-kit setup
  for every package test, not per file; the waiver in 1.0.0 or 1.1.
- **CI failure after the kit fixes, fixed on the branch (2026-12-04):** one replant test failed
  once with ENOENT while `cpSync` copied a fixture repository straight after a kit-sized
  commit; inferred cause, not reproduced: git's detached `gc --auto` moving objects under the
  copy. The two fixture builders that copy repositories now set `gc.auto=0` and
  `maintenance.auto=false`. If it recurs, the diagnosis was wrong.
- **Default roles by rule, and the conformance waiver, merged (2026-12-04, `kit/kitfix2`):**
  (1) Every test under a `kit-*` or `plugin-*` package's `tests/` runs under the kit's default
  role cells, set by `packages/kit-testkit/src/setup/kit-roles.ts` in every web project and
  read from kit-core, never `@/kit`; the per-file line is gone from 117 files;
  `withAppRoleMatrix()` is the named opt-out (two files). App-owned tests ask the matrix for
  a role (`roleThatCan`, `roleThatCannot`, `roleWhere`, `roleCan`, `tenantRoleKeys`) and
  skip with a reason when none fits; seven keep `withKitDefaultRoles()` with the reason in a
  comment. A renamed copy with every package ejected and a heavily changed matrix: 0
  failures. (2) `RouteHost.waive`: `'<contract> <case id>'` to a reason of at least 30
  characters; the case is skipped with the reason shown; an unmatched waiver fails. 134 named
  cases, classified in `conformance/routes/cases.ts`: 74 behaviour (waivable), 47 permission
  (only as `{ reason, replacedBy }` naming an app test that holds the case key), 12
  authentication and every generated sign-in case, and 1 tenant isolation (never). The case
  keys are public (`packages/kit-testkit/ROUTE-CASES.md`, generated), renamed only through
  `ROUTE_CASE_ALIASES`. Surface: 916 members.
- **CI lesson:** `gitleaks` scans every commit, so a fixture that moves keeps its former path in
  `.gitleaks.toml` beside the new one.
- **Found by the preparations, to do:**
  - S2 must rewrite CSS `@import` (the UI build breaks otherwise), write each `exports` from
    `expectedExports`, add kit-ui's React and Vite dev types, and rewrite the path in
    `scripts/lib/ledger-hash.mjs` that carries no extension.
  - Removing chat or knowledge leaves their jobs and the `documents` upload target, because kit:ai
    is one unit. The owner (2026-12-03): few will remove chat or knowledge, but a copy that does
    should be clean; so split it, as its own slice after the move, not before.
  - The kit tests that pin the default nav and Home fail in a copy that removed a feature; settle
    where they live with the test move (B2).
  - `agent-run-settled`'s depth-limit test drives nine runs in a row (1.8 s alone): seed the chain
    near the limit.
  - For `/rf-replant`: the list at the end of the S0b/S0c "As built" entry (old anchors, kit files
    a 0.52 copy deleted that return sealed, prompts to move to `AGENT_PROMPTS`).
- **0.52.3 is released** (2026-12-03): the replant refusal and the update-check change, backported
  from this branch. `main` is merged into `kit/1.0-phase-a` and on into this branch.


### Open, as it stood at the end of Phase A

This list predates Phase B and is kept as its record. What is open today is in "What is left, in
order", "Waiting on the owner" and "Known gaps" above. Of the items below: the draft pull
requests exist and CI runs every job; the upgrader applies SQL supplements; the replant covers
the domain move, the handler ids and the older-release guidance mode; the brand, the role-shaped
choices and the security headers have their seams. The product gaps at the end are unchanged.


- **Not yet agreed:** pushing the integration branch with one draft pull request so the
  "Gate on a renamed copy" and "CI plugins" jobs run. Nothing is pushed without the owner's say.
- **Unverified:** the whole suite under `neon` with the two CI plugins installed, as the kit's
  CI runs it. Locally the Neon proxy answered `Control plane request failed` for 183 unrelated
  tests; nobody has chased it. The same run with inbox and the two commercial plugins added
  fails five kit-only tests that are unchanged from `main` (cron lists, the host-seams fixture,
  two plugin docs naming a kit-only script); they matter only if one of those joins the CI list.
- **Unexplained:** one kit-only test failed once during the rename slice and passed on the rerun
  and both gates; nobody captured which. Watch for it.
- **To re-check, then correct:** S7 saw wrangler dev keep a parked Workflow instance across a
  restart; `.claude/rules/cloudflare.md` and `SETUP.md` §2.5 say it loses them.
- **Unverified against the real service:** the Neon organisation-key and `org_id` fixes; the
  Resend record names; two Workers AI error codes; the toast-over-modal and phone-title fixes in
  a browser; a real first deploy with the SQLite-backed hub.
- **Porting notes:** the step 5 notes say `breaking: false`, yet a copy calling a changed service
  with `env` would not compile, and the Workflow factory now needs a host with `units`. Copies
  take none of Phase A (they replant), so these notes are input to `/rf-replant`; settle their
  form before Phase B.
- **For the Phase B upgrader and `/rf-replant`:**
  - a SQL supplement is pasted into a generated migration by hand today, and a copy that applies
    the generated `DROP` unedited loses the key silently: the upgrader applies supplements;
  - a copy that predates domains has its own code inside kit folders: a "move the app into a
    domain" step, deciding by provenance and never by path;
  - an app's event handlers change subscriber id from `app:<name>` to `handler:<domain>:<name>`,
    and a delivery queued under the old id is acked, not run;
  - check agent keys against the registry before `db:generate` (§16);
  - the normaliser needs a "matches an older kit release" mode.
- **Still in the code, each with its slice:** plugin upload targets carry `R2Bucket` beside the
  neutral store (deprecated, kept for plugins); `agent-run.ts` stays where it is because it is a
  surface anchor, and moves in Phase B with the manifest; replay runs with a no-op admission;
  there is no `sdk.ts`, because `export *` hid the SDK from a plugin evaluated inside the barrel
  cycle; a context a plugin builds by hand gets the app's platform and a real admission
  judgement at run time.
- **Business choices still inside blocks (spike 4):** who may read AI readiness; the default
  model; the default chat prompt; the roster's fields; the security header set; kit cron
  cadences; brand rendering in the sign-in card and the nav. Step 12 covers the role-shaped
  ones; the rest need a home before 1.0.
- **Product gaps found and left:** a support admin can enter a suspended tenant; a plain member
  cannot leave an organisation; an admin can revoke but not resend a pending owner invitation;
  revoking a revoked key re-stamps it; malformed ids on knowledge actions answer 404 to every
  role; the default matrix says a member can read API keys and activity while the services
  refuse both; nothing in the gate enforces the ban on Node-only APIs.
