# The plugin seam

A plugin is a **git repository copied into an app** as a workspace package
(`packages/plugin-<id>/`, `plugin.json` beside `package.json`), never from a registry. Design:
`docs/CONCEPTS.md` §16 · importable names: `docs/plugin-api.md` · the pattern:
`packages/plugin-example-feature/` · anything procedural (add, upgrade, remove, `check`,
`convert`): **`/rf-plugin`**. Plugin or app domain: root `KIT.md`, "Domain or plugin?".

The seam is **six barrel lines** (the files in this folder, `packages/shared/src/plugins/index.ts`
and `apps/cli/src/plugins/index.ts`): `pnpm plugin` writes them, and nothing else in the host
ever names a plugin. Never hand-edit one.

- **`schema.ts` and `worker-exports.ts` carry an empty marker** (`export {}`): never delete it.
  With no plugin line the file becomes a SCRIPT and its importer fails TS2306.
- **Two names per barrel, not style**: the `as const` TUPLE in a type position (`SERVER_PLUGINS`),
  the widened list in a loop (`serverPlugins`). An EMPTY tuple indexes to `never`.

## Engine and scaffold

A plugin is an **engine** (the package, the same in every app) and a **scaffold** (routes, pages,
nav, settings tabs, CLI commands and their tests: copied into the app under `src/plugins/<id>/`,
then the app's). **The engine imports no scaffold file**; `plugin check` fails one that does.
Composition runs the other way, through the scaffold's assembly files: `server.ts`
(`withRoutes`, `@rocketflare/kit-sdk/assembly`) and `ui.ts` (`withPages`,
`@rocketflare/kit-sdk/ui-wiring`). A mount outside `/api/<id>` (public: `/api/hooks/<id>`) does
not compile; a path another party fixes (a vendor's webhook URL) is an `outsideMounts` entry, an
exact path below `/api` with `access` and a `reason`, which the app checks when it is built and
`plugin check` lists as a warning (`docs/CONCEPTS.md` §16, "Outside mounts"). A protocol router (paths fixed by an outside specification) stays in the engine's own
`mounts`. Edit a package file directly when no seam fits: `kit:verify` lists it and `plugin
upgrade` merges it.

## Boundaries

- **No deep import across a plugin boundary**, in either direction, except the barrel lines. A
  plugin's published entries are its package's `exports` that the kit wires; a subpath of its own
  (`./engine`) is for its own files only.
- **A plugin imports the kit only from a DECLARED entry** (`docs/plugin-api.md`: kit-sdk's, the
  contracts' and CLI's plugin entries, `@testkit/*`, and `@/host/<id>/…` for its OWN seeded host
  files), and receives everything else as injected context. Never an app path (`@/…`,
  `@rocketflare/shared/*` but its own contracts).
- **Annotate a request context explicitly** (`const ctx: RequestCtx = requestCtx(c)`):
  `ctx.notFound()` narrows (`never`) only on an explicitly typed target.
- **Use `ctx.platform`, never `env`**, for the queue, store, hub, models and run engine; `ctx.env`
  is for the plugin's own bindings. A context a test builds by hand (`{ db, cfg, env, scope }`)
  has no platform, units or contracts, and the kit-sdk forms refuse it: build it with
  `makeAgentToolContext` / `makeJobCtx`. A Workflow class is built outside any context, so the
  package exports a class factory the app's worker barrel calls with `kit`.
- **`ctx.userId` on a Bearer request is the key's CREATOR**: every key one person made shares it.
  Key a per-client limit or audit line on `ctx.apiKeyId`.
- **Who acts is `ctx.actor`**: read it and pass it on (`recordActivityAs(db, input, ctx.actor)`);
  never build one.
- **Module-evaluation order is the trap the type system cannot see.** The app's unit lists,
  `src/kit.ts` and `api/services/agents/registry.ts` read the barrels at module scope; a plugin
  module reading one of their values at its own module scope closes a cycle, and one side holds
  `undefined` (a crash at import). Use `import type` for anything only a type, and import the
  file that defines a value, not a barrel that re-exports it. Its shared module imports no
  composer at runtime (`packages/shared/KIT.md`).
- **It ships no migration** (the host generates the DDL) and **edits no toml, no `package.json`
  and never `src/worker.ts`**: bindings, crons, `[vars]`, dependencies and dev-server needs are
  declared in `plugin.json`; `coreEdits` is refused. A DO or Workflow class is re-exported from
  `src/plugins/<id>/worker-exports.ts` and named in `workerExports`.
- **It never renames anything across releases**: expand/contract only. drizzle-kit's rename
  prompt has no non-interactive answer, so a rename stops an unattended install.
- **It composes, never redefines**: core tables, auth, tenancy and cross-cutting middleware are
  core changes. A tenant credential goes through `sealSecret` / `openSecret`, never its own crypto.
- **Compatibility is a range, checked by name**: `"kit"` in `plugin.json` and `uses` (written by
  `pnpm plugin export`, **never by hand**). A kit outside the range warns, never refuses; `plugin
  check` compares each name the source imports with the kit's ledger, then runs the package's
  own `typecheck`.

## Namespacing

The id is `^[a-z][a-z0-9-]*$`, never contains `rocketflare` (the rename rewrites it), never a barrel
filename or `api`, and everything carries it. Tables are prefixed with the id's first
hyphen-separated segment (`example-feature` → `example_*`; no two installed plugins may declare one
table name); job types `<id>.verb`; CASL subjects; prompt, agent and feature keys; query-key roots
`<id>:…`; `/api/<id>`; public routes `/api/hooks/<id>` (a path another party fixes: a declared
outside mount); the CLI command `<id>`; skills `<id>` /
`<id>-<what>`; AG-UI CUSTOM events `<id>.`. **Never `kit.`**, the core namespace.

The server slots are `.claude/rules/kit/plugin-server.md`; the UI's are
`.claude/rules/kit/plugin-ui.md`. Both load with a plugin's files.

## What a plugin owns

- **Agent skills at `skills/<dir>/` in the package, declared in `"skills"`**, never under its own
  `.claude/` (never copied). Anything a person must set up or operate deserves one.
- **Hooks for the host's coding agent are `"claudeHooks"`**: the command is only `node
  "$CLAUDE_PROJECT_DIR/.claude/skills/<dir>/<script>.mjs"` (plain flags allowed) over a script a
  declared skill ships; never `pnpm`, `cd` or `&&`.
- **Content the developer owns is `"hostFiles"`**: seeded once, never touched by `upgrade`, left by
  `remove`. Never put something the plugin must keep in step there: the developer may have edited
  or deleted it.
- **A tenant-isolation test** under `src/plugins/<id>/tests/api/` for every tenant-scoped table: a
  second organisation can neither list, read nor delete the first's rows. The host cannot write
  it; `plugin check` only proves it exists. A plugin with its own query surface (the analytics
  plugin's cubes) owns the test that proves it scopes.
- **A cron test scopes its tick to the plugin**: `runCron(cron, env, ctx, { unit: '<id>', tenants:
  [tenant.id] })` (`@testkit/integration`). Unscoped, a tick runs every installed unit's tasks for
  every organisation in the shared test database.
- Analytics plugin conventions (dashboards, cubes, fact tables), once installed:
  `analytics/CLAUDE.md` and the ones beneath it.
