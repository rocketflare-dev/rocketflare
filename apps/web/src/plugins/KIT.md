# The plugin seam

A plugin is a **git repository copied into an app** as a workspace package
(`packages/plugin-<id>/`, `plugin.json` beside `package.json`), never from a registry; this is the contract for writing one. Design: `docs/CONCEPTS.md` §16 · importable symbols: `docs/plugin-surface.json`, by
job in the `/rf-plugin` reference ("What you want to do") · example: `example-feature/` ·
**`/rf-plugin`** for anything procedural (add, upgrade, remove, `check`).

The seam is **six barrel lines** — install writes them, remove deletes them; nothing else in the
host ever names a plugin.

| Barrel | Exports | Read by |
|---|---|---|
| `packages/shared/src/plugins/index.ts` | `SHARED_PLUGINS` / `sharedPlugins` | `packages/shared/src/units.ts` (`SHARED_UNITS`: plugins, then the app's domains; `CONTRACT_UNITS`: the example agents' unit, then those), which the five composers hand to the kit's builders and `config.ts` and `prompts.ts` read |
| `server.ts` | `SERVER_PLUGINS` / `serverPlugins` | `src/units/server.ts` (`serverUnits`), composed into `kit.units` (`src/kit.ts`), which every reader is handed — never kit-core's `db/internal/rls.ts` (a cycle) |
| `ui.ts` | `UI_PLUGINS` / `uiPlugins` | `src/units/ui.ts` (`uiUnits`), assembled by `src/ui/kit.ts` (`kitUi`, gated by domain) and read through it — `useKitUi()` in `SideNav`, `SettingsLayout`, `Home`; `kitUi.units` in `App.tsx`, `agents/forms/index.ts`; its query families merged into `kitUi.queryKeys` |
| `schema.ts` | one `export *` per plugin | `db/schema/index.ts` (a duplicated name is TS2308) |
| `worker-exports.ts` | one `export *` per plugin | `src/worker.ts`, the only place Cloudflare resolves a `class_name` from |
| `apps/cli/src/plugins/index.ts` | `CLI_PLUGINS` / `cliPlugins` | `cli.ts` |

- **The two `export *` barrels carry an empty marker** (`export {}`) — never delete it: with no
  plugin line the file becomes a SCRIPT and its importer fails TS2306.
- **Two names per barrel, not style**: the `as const` TUPLE in a type position (`SERVER_PLUGINS`),
  the widened list in a loop (`serverPlugins`) — an EMPTY tuple indexes to `never`.
- `ServerPlugin<S>` / `UiPlugin<S>` are generic over the plugin's `SharedPlugin`: `jobHandlers`,
  `agents`, `prompts`, `agentForms` must cover exactly the keys it declared. Only the merge is cast.

## Engine, scaffold and the assembly

A plugin is an **engine** (what every app shares; a package once the plugin is one) and a
**scaffold** (routes, pages, page routes, nav, Home links, settings tabs, CLI commands and their
tests: copied into the app, then the app's). **The engine imports no scaffold file.** Composition
runs the other way, through two scaffold files the manifest names in `scaffold.assembly`:

```ts
// server.ts — the server barrel line imports this
export const ordersServer = withRoutes(ordersEngine, {   // @rocketflare/kit-sdk/assembly
  mounts: [['/api/orders', ordersRouter, requireFeature(ORDERS_FLAG)]],
  publicMounts: [['/api/hooks/orders', ordersHooksRouter]],
})
// ui.ts — the UI barrel line imports this; main bundle, pages lazy
export const ordersUi = withPages(ordersUiEngine, { routes, nav })   // @rocketflare/kit-sdk/ui-wiring
```

Each returns the `ServerPlugin` / `UiPlugin` every registry reads. A mount outside `/api/<id>`
(public: `/api/hooks/<id>`) or an empty assembly does not compile. A protocol router (paths fixed by
an outside specification, e.g. analytics' Cube API) stays in the engine's own `mounts`. An
engine file importing the scaffold FAILS `plugin check`. `packages/plugin-example-feature/` is
the pattern.

**A plugin copied as files (`rocketflare-plugin.json`) is refused** by `add`, `upgrade` and
`check`; convert it first. **Into a package: `pnpm plugin convert <id>`** (plan; `--apply`
writes it on a clean tree, undo is git's). The engine moves to `packages/plugin-<id>/src/` and its tests to `tests/<project>/`;
scaffold files stay at their app paths, with a copy under `scaffold/`. Imports become kit package
names, the package's own subpaths or relative paths; what cannot is listed by file, line and kind
with its fix (most often `engine-imports-scaffold`: write the assembly above; `app-written`: use
the kit form named). `plugin.json` moves to the package root, without `paths`, `anchor`,
`subdir`, `registries` and `entries`, gaining `package`. `/rf-plugin` walks it.

**A plugin package** (`packages/plugin-<id>/`: `plugin.json` beside `package.json`): `plugin add`
checks the release against its own `release.json`, installs the package byte for byte and its
`scaffold/` in the app's names, and wires each barrel to the assembly file or the package subpath
(`@rocketflare/plugin-<id>/server`). Edit it directly when no seam fits (`kit:verify` lists the
edits); upgrade merges package files and treats the scaffold as `kit:upgrade` does.

## Plugin or app domain?

A **plugin** is a reusable capability that works across domains and across apps; this app's own
concepts and logic go in an **app domain** instead (`apps/web/src/<id>/`, `defineDomain`, one
hand-written line in `src/app.ts` and its twins — `docs/CONCEPTS.md` §20). An app-owned plugin
stays a plugin unless its owner moves it with the recipe in `docs/CONCEPTS.md` §20 (copy the trees,
`pnpm plugin remove --apply --allow-dirty`, `defineDomain`). Both are units: same slots, same namespaces, and one boundary check
(`packages/kit-tools/src/plugins/internal/units.mjs`) — a plugin never imports a domain, never shares a domain's id, and never
defines a table in a domain's namespace. A reader takes the server list as a required
argument (`unitsOf(c)` on a request, `ctx.units` elsewhere — a plugin context carries it as
`PluginContext.units`), the UI reads the assembly's units (`useKitUi().units`, `kitUi.units`); a new registry does the same, never the plugin barrel.
The closed sets (job variants, agent keys, flags) come the same way, as `PluginContext.contracts`
(`contractsOf(c)` on a request); a context a plugin builds by hand without them is refused by the
kit-sdk forms.

## Boundaries — what a plugin imports, and what it may never do

- **Published entries are the package's `exports`** — `@rocketflare/plugin-<id>/server`, `./ui`,
  `./contracts`, `./schema`, `./public`… (`packages/plugin-example-feature/package.json`), wired
  by the scaffold under `src/plugins/<id>/` and the barrel lines. **No deep import across a plugin
  boundary**, in either direction, except the six barrel lines.
- **A plugin imports the kit only from a DECLARED entry, and receives everything else as injected
  context.** The entries are kit packages: `@rocketflare/kit-sdk/*` (`packages/kit-sdk/README.md`),
  `@rocketflare/kit-contracts/plugins/api` for its contracts, `@rocketflare/kit-cli/plugins/{api,types}`
  for its commands, `@testkit/{integration,unit}` for its tests, and `@/host/<id>/…` (its OWN id)
  for the host files it seeded; never an app path (`@/…`, `@rocketflare/shared/*` but its own
  contracts). Server: `const ctx: RequestCtx = requestCtx(c)` in a route (`/http`), `jobCtx` /
  `cronCtx` (`/jobs`), `toolCtx` / `agentCtx` (`/ai`), `workflowCtxOn` (`/workflow`), `publicCtx`
  / `emailCtx` elsewhere, `HookCtx` / `SeedCtx` in hooks, `DetachedCtx` for a callback that
  outlives the handler. A table file reaches `tenantRef` / `tenantIsolation` through
  `@rocketflare/kit-sdk/schema-symbols`; a page the UI kit (`/ui-kit`, `/ui-wiring`).
  `packages/kit-testkit/src/fixtures/plugins.ts` enforces it. **Annotate
  the context explicitly**: `ctx.notFound()` narrows (`never`) only on an explicitly typed target,
  so `const ctx = requestCtx(c)` leaves the row possibly undefined. **Every context carries
  `ctx.platform`** (the neutral `Platform`): its queue, store, hub, models and run engine are what
  `enqueue`, `storage()`, `nudge` and the helpers use, never `env` — `ctx.env` is for the plugin's
  own bindings. kit-sdk imports nothing from `@rocketflare/kit-platform-cloudflare`.
- **Every kit-sdk form takes what it needs from the context, never the app**: `listAgents(ctx)`,
  `extensions(ctx, key)` (`/units`), `allTables(ctx.db)` (`/db`),
  `stepRealtime(ctx.platform.realtime)`, and on a page `useUiExtensions(key)`,
  `useNavigationEntries()` (`/ui-kit`). A context a test assembled by hand (`{ db, cfg, env, scope }`)
  has no platform, units or contracts, and the forms refuse it: build it with
  `makeAgentToolContext` / `makeJobCtx`. `agentCtx` judges the loop of a context the runtime did
  not build as the runtime judges a run's (trifecta, autonomy limit, audit), never runs it open.
  A Workflow class is built outside any context, so a plugin package exports a class factory the
  app's worker barrel calls with `kit`, and builds its context with `workflowCtxOn`.
- `ctx.apiKeyId` names the API
  key a Bearer request came in on (`null` for a browser session; never the secret) — key a
  per-client limit or audit line on it, because `ctx.userId` is the key's CREATOR and every key
  one person made shares it.
- **Who acts is `ctx.actor`** (`Actor`, `@rocketflare/kit-sdk/types`): required on every context
  the kit builds, a tool's `ToolCtx` included (the chatting person, the MCP client's person, a
  run's requester or its unit). Read it and pass it on (`recordActivityAs(db, input, ctx.actor)`);
  never build one.
- **Module-evaluation order is the one trap the type system cannot see.** The app's unit
  lists (`src/units/server.ts`, `src/units/ui.ts`), `src/kit.ts` and
  `api/services/agents/registry.ts` read the barrels at MODULE SCOPE; a plugin module reading one of their values at its own module scope
  closes a cycle and one side holds `undefined` — a crash at import. Avoid it with **`import type`**
  for anything only a type (`AgentToolContext`, `Tool`) and by **naming the file directly** rather
  than a barrel that re-exports the plugin (the module that defines the value, not `db/schema`).
- **Its shared module imports no composer at runtime** (the five above): two zod modules in a cycle
  crash at module evaluation. Whole-declaration `import type` is fine; `import { type X } from` is
  not (`tests/config/shared-imports.test.ts`). Host side, for the same reason: **a registry a plugin
  composes into is a FUNCTION over the list, not a const** (`visibilityResources(units)`); a VALUE a plugin needs moves
  to a leaf (kit-core's `permissions/internal/access-sql.ts`).
- **A plugin declares `relations()` for its OWN tables only** — a second `relations()` on a core
  table silently strips `with:` from that table's queries app-wide (`schema.ts` header).
- **It ships no migration** — the HOST generates it. Its `migrations/` holds plain-SQL DATA
  fragments (backfills), never DDL — a foreign snapshot makes the next `db:generate` drop app
  tables.
- **It edits no toml, no `package.json` and never `src/worker.ts`.** Bindings, crons, `[vars]` and
  dependencies are declared in `plugin.json`; `pnpm provision cloudflare <env>` writes BOTH tomls
  (`.claude/rules/kit/cloudflare.md`). What it needs from the dev server and the build (an alias,
  a watcher or a build step of its own; its routes are its `apiPrefixes`, nothing is proxied) is
  its manifest's `dev` block, which the kit reads at start-up — it never edits a kit file, and `coreEdits` is
  refused (`docs/CONCEPTS.md` §16). A DO / Workflow class is re-exported (nothing else) from
  `src/plugins/<id>/worker-exports.ts` and named in `workerExports`.
- **It never renames anything across releases** — expand/contract only; drizzle-kit's rename prompt
  has no non-interactive answer, so a rename stops an unattended install dead.
- **It composes, never redefines** — core tables, auth, tenancy, cross-cutting middleware are CORE
  changes. A tenant credential goes through `sealSecret` / `openSecret`, never its own crypto.
- **Compatibility is a range, checked by name**: a top-level `"kit"` semver range in
  `plugin.json` (`">=1.0.0 <2"`) and `uses` (written by `pnpm plugin export`, **never by hand**;
  export turns an old `minKit` floor into a range). A kit outside the range is a warning in `add`,
  `upgrade` and `check`, and an item in `kit:upgrade`'s report, never a refusal. `plugin check`
  re-derives `uses` from your source and compares each name with this kit's ledger
  (`docs/ledger/<package>.json`): a name the kit lacks fails, with its replacement import when it
  moved; a deprecated one warns; an import outside the kit's plugin entries warns. Then it runs
  the package's own `typecheck` script, the proof either way.
- **Changed a member of a declared entry** (kit-sdk, the contracts' or CLI's plugin entries,
  `@testkit/*`)? Run `node packages/kit-tools/bin/plugin-api-doc.mjs`, commit its output.

## Namespacing

The id is `^[a-z][a-z0-9-]*$`, never contains `rocketflare` (the rename rewrites it), never a barrel
filename or `api` (the host's dir), and everything carries it. Tables are prefixed with the id's
first hyphen-separated segment (`example-feature` → `example_*`; longer is fine — the CHECK is that
no two installed plugins declare one table name); job types `<id>.verb`; CASL subjects;
prompt/agent/feature keys; query-key roots `<id>:…`; `/api/<id>`; public routes `/api/hooks/<id>`;
the CLI command `<id>`; skills `<id>` / `<id>-<what>`; AG-UI CUSTOM events `<id>.` — **never
`kit.`**, the core namespace.

## Server slots (`ServerPlugin`)

The server half — routes, jobs, crons, hooks, tools, agents, events, uploads — is
`.claude/rules/kit/plugin-server.md`, which loads with a plugin's server files.

## UI (`UiPlugin`: the assembly `src/plugins/<id>/ui.ts`, else `ui/index.ts`)

The browser half — the entry, nav groups, header items, Home cards, query keys, lazy chunks, CSS —
is `.claude/rules/kit/plugin-ui.md`, which loads with any file under a plugin's `ui/`.

## Skills and tests a plugin owns

- **Agent skills live at `skills/<dir>/` in the plugin repo, declared in `"skills"`** — never under
  its own `.claude/`, which is never copied. Anything a person must SET UP or OPERATE deserves one
  (`/rf-plugin` §6; `.claude/skills/example-feature/`).
- **Hooks for the host's coding agent are `"claudeHooks"`** (`{ "Stop": [{ "command", "timeout"? }] }`),
  merged into `.claude/settings.json` by `plugin add`, replaced by `upgrade`, removed exactly by
  `remove`. The command is only `node "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>.mjs"`
  (plain flags allowed) over a script a declared skill ships — never `pnpm`, `cd`, `&&`.
- **Content the developer owns is `"hostFiles"`** (`[{ "path", "from" }]`): seeded once into
  `docs/<id>/`, `apps/web/public/<id>/` or `apps/web/src/host/<id>/`, never touched by `upgrade`,
  left by `remove`. Plugin code reads the last as `@/host/<id>/…` — its own id only. Never put
  something the plugin must keep in step there: the developer may have edited or deleted it.
- **A tenant-isolation test** under `src/plugins/<id>/tests/api/` for every tenant-scoped table — a
  second organisation that can neither list, read nor delete the first's rows. The host cannot write
  it; `plugin check` only proves it exists. Every tenant table calls `tenantIsolation()`. A plugin
  with its own query surface (the analytics plugin's cubes) owns the test that proves it scopes.
- **A cron test fires its tick scoped to the plugin**: `runCron(cron, env, ctx, { unit: '<id>',
  tenants: [tenant.id] })` from `@testkit/integration` dispatches the expression the manifest
  declares through the host's real dispatcher, runs only this plugin's tasks, and only for the
  organisations named. Unscoped, a tick runs every installed unit's tasks for every organisation
  in the shared test database — seconds, for work the test never asserts.
- Analytics plugin conventions (dashboards, cubes, fact tables), once installed:
  `analytics/CLAUDE.md` and the ones beneath it.


## Adding a SLOT (a field on `ServerPlugin` / `UiPlugin` / `SharedPlugin` / `CliPlugin`)

The field in `plugins/types.ts` (or the shared/CLI one), with a doc comment saying what it merges
into and what the host does NOT do; the consumer reads the widened list (a CLOSED set becomes `X =
[...CORE_X, ...plugin X]`); **then, not optional**, a case in `tests/config/plugins.test.ts` (or the
registry's core test) as a pure helper over a FIXTURE — a rule that runs only when a plugin is
installed proves nothing — and `docs/CONCEPTS.md` §16 + the matching `.claude/rules/kit/*.md`, same
commit. Never a slot that lets a plugin revoke a grant (`cannot`), write a migration or edit a toml.
