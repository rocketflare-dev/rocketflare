# @rocketflare/kit-sdk

What a domain or a plugin is handed to build against: the context family (the `ctx` a route, a
job, a cron task, a tool, an agent, a hook or an email handler receives: `ctx.db`, jobs, events,
AI, knowledge, runs, storage…), the plugin slot types (`ServerPlugin`, `UiPlugin`, and the domain
forms of both), `defineDomain`, the plugin UI kit, and the build-time table symbols a table file
needs. "SDK" here means exactly that: the software a unit is written against.

**Not here:** the capabilities themselves (kit-sdk is a thin, stable face over `kit-core`,
`kit-ai`, `kit-agents` and `kit-ui`, which do the work); the contracts a unit declares
(`kit-contracts`, and the app's `packages/shared`); the app's own half of the plugin API, which
needs things only the app has (`apps/web/src/plugins/api/`, below). Writing a plugin:
`apps/web/src/plugins/KIT.md`, and for its UI `.claude/rules/kit/plugin-ui.md`. Writing a domain: `docs/CONCEPTS.md` §20. The importable members,
generated from source: `docs/plugin-api.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`, `@rocketflare/kit-ui`.

Imported by: `@rocketflare/kit-tools` and `@rocketflare/kit-testkit` (the unit types the plugin
checks and the fixtures read). The app imports it: the plugin API entries under
`apps/web/src/plugins/api/` re-export it, and the app's unit lists (`apps/web/src/app.ts`,
`app-ui.ts`, `plugins/server.ts`, `plugins/ui.ts`) take their types from `plugin-types`.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: one module per member of the context family (`ctx.<name>` → `<name>`), the plugin slot types, the schema symbols |

kit-sdk has no folders: one module per member of the context family, named as a plugin writes it
(`ctx.knowledge` → `knowledge`), so the map from what a unit uses to where it is defined is one to
one. The modules:

| Module | What |
|---|---|
| `types.ts` | the base every execution context extends, and the handful of types a unit must be able to name rather than receive |
| `http.ts` | `RequestCtx`: everything a route handler needs, as one injected object (`requestCtx(c)`) |
| `public.ts` | `PublicCtx`: a public route (`ServerPlugin.publicMounts`, at `/api/hooks/<id>/…`): no session, no API key |
| `db.ts` | database access and the lifecycle contexts that have a `db` but no request (`HookCtx`, `SeedCtx`). One client per unit of work, closed by whoever opened it; a unit never opens one. Also the driver-seam readers (`rows`, `affected`, `pgErrorCode`) and the escaped `LIKE` patterns (`containsPattern`, `prefixPattern`, `escapeLike`) |
| `jobs.ts` | `JobCtx` for a queue handler, `CronCtx` for a scheduled task. Await everything: there is no `waitUntil` in a queue consumer |
| `email.ts` | `EmailCtx` for an inbound email handler |
| `emit.ts` | `ctx.emit` and `EventCtx`: unit events, durable, declared and tenant-scoped, that other units and agents subscribe to |
| `events.ts` | realtime nudges, notifications, activity and Durable Objects. The database is the truth and the WebSocket a nudge: an id and a family root, never a payload |
| `realtime-step.ts` | a nudge from somewhere with no `waitUntil` (a queue handler, a cron task, a Workflow step) |
| `auth.ts` | who is asking and what they may do: an ability (may this role do this kind of thing), visibility (may this reader see this row) and tenancy, kept apart |
| `access.ts` | row visibility for a unit's own rows: always a SQL predicate ANDed with the tenant predicate |
| `identity.ts` | `identityFor(c, pluginId, sso)`: signing a person in and provisioning memberships without touching sessions, cookies or `tenant_users` |
| `ai.ts` | agent tools and agents as a unit writes them (`AgentCtx`, `ToolCtx`, `Tool`), and `ctx.ai.structured`, a unit's one-shot structured model call (`UnitAi`, `JobAi`) |
| `agent-runs.ts` | `startAgentRun` from somewhere with no request (a job, a cron task, an email, a webhook), and event triggers |
| `chat.ts` | `streamChat`: a scoped, streamed chat turn for a unit's route, in AG-UI |
| `knowledge.ts` | putting text into the knowledge base from a unit (a connector's synced message or file) |
| `storage.ts` | `storage()`: the one body behind every context's method of that name |
| `uploads.ts`, `upload-targets.ts` | a unit's upload target (`ServerPlugin.uploadTargets`): files uploaded straight to the unit's bucket, adapted to kit-core's own upload targets |
| `secrets.ts` | `sealSecret` / `openSecret`: a tenant's credentials at rest, with the kit's own key |
| `observability.ts` | logging and tracing as a unit sees them. A logger is always injected (`ctx.logger`) |
| `workflow.ts` | `WorkflowCtx`: a unit's half of a durable multi-step run (no unit uses it yet) |
| `errors.ts` | the HTTP error classes, for code outside a route (a tool, a job, an agent step) |
| `domain.ts` | `defineDomain`: how an app domain declares its server half, the same slots a plugin fills |
| `plugin-types.ts` | `ServerPlugin`, `UiPlugin`, their domain forms (`AnyServerDomain`, `AnyUiDomain`) and `PluginRouteTier`: generic over the unit's `SharedPlugin`, so `jobHandlers`, `agents` and `prompts` are checked against the keys it declares |
| `assembly.ts` | `withRoutes` / `withPages`: a plugin's scaffold attaches its routes and pages to its engine (`server.ts`, `ui.ts` beside it) and gets back the `ServerPlugin` / `UiPlugin` the barrels list, so the engine never imports app files. Types only at module scope, so `ui-wiring.ts` can re-export `withPages` |
| `schema-symbols.ts` | the build-time symbols a table file needs at module scope (`tenantRef`, `timestamps`, `tenantIsolation`, `membershipIsolation`, and the kit tables a foreign key points at: `tenants`, `users`, `tenantUsers`, the group tables, `activityEvents`): one of the two things that cannot be injected |
| `ui-wiring.ts` | the wiring half of the plugin UI kit (`NavItem`, `NavGroup`, `NavGuard`, `TabConfig`, `QuickLink`, `useNavGuard`, `featureGuard`, `defineDomainUi`): the only kit module a unit's UI entry imports, because that file ships in the main bundle |
| `ui-kit.ts` | the components half of the plugin UI kit (the shared blocks, `showToast`…), for a unit's pages only |
| `registry.test-d.ts` | the type registrations this package's own typecheck compiles against, in place of an app's `apps/web/src/env.ts`. Test-only |

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin may import it by name, `@rocketflare/kit-sdk/<subpath>`
  (`@rocketflare/kit-sdk/plugin-types`). The kit records every public name and its signature, and
  changes one only through a deprecation. Every module here but `registry.test-d.ts` is public.
- **Kit-internal:** listed in `exports` under an `internal/` folder. kit-sdk has none.
- **Private:** not listed in `exports`, so it does not resolve by name at all.

An app or a plugin imports public subpaths only. In practice a unit imports this package through
the declared plugin entries, which stay at the paths plugins have always written:

- **`@/plugins/api`** (`apps/web/src/plugins/api/index.ts`): the app's file over this package. It
  re-exports the SDK's members unchanged. The members it writes itself (and those of
  `@/plugins/api/peers` and `@/plugins/api/ui`) are deprecated adapters over forms here that take
  the context instead of closing over the app: `listAgents(ctx)`, `listBindableAgents(ctx, event)`,
  `extensions(ctx, key)` (`./units`), `allTables(db)` (`./db`), `identityFor` asking the SSO policy
  of the request's own units, `toolCtx` and `agentCtx` refusing (or judging) a context with no
  host parts rather than filling in the app's, and the UI hooks `useUiExtensions`,
  `useUiExtensionSources`. A plugin that imports this package directly imports no app file.
  `workflowCtx(step, env, …)` alone stays the app's: a Workflow class is built outside any
  context.
- **`@/plugins/api/ui-wiring`**, **`@/plugins/types`** and **`@/db/schema/kit`**: one-line stubs,
  `export * from` this package's `ui-wiring`, `plugin-types` and `schema-symbols`. They are kept for
  published plugins built against an older kit, and go once each plugin has its next major. A
  table file imports `@/db/schema/kit` (or `@rocketflare/kit-sdk/schema-symbols`) by a path
  drizzle-kit can follow.

## How it works

kit-sdk holds no capability of its own. Each module adapts a capability of a lower package to the
shape a unit writes: a context built by the kit for each invocation (a request, a job, a cron run,
a tool call, a hook, an inbound email, a public webhook, a Workflow step), carrying `ctx.db` (the
right handle, scoped to the tenant), `ctx.platform` (the neutral `Platform`: queue, store, hub,
models, run engine), `ctx.actor` (who acts), `ctx.logger`, and the methods for that context's
kind. A unit's runtime needs arrive through that context; what it needs to name (a `Tool`, a
`Database`, an `AccessScope`) is a type exported here. The kit builds every context; a unit never
builds one, and never reads a binding through `env` for something the platform offers.

The slot types in `plugin-types.ts` are the whole seam a unit plugs into: routes (`mounts`,
`publicMounts`), jobs, crons, agents, tools, prompts, event handlers, email handlers, upload
targets, login methods, the SSO policy, Home sections and settings tabs on the server; routes, nav
groups, header items, home cards, agent forms and settings tabs on the UI. A domain fills the
same slots through `defineDomain`.

## Where a new thing goes

- **A new member of the context family:** a module named for it (`ctx.<name>` → `<name>.ts`),
  re-exported from the app's `@/plugins/api`. Derive it from what a unit demonstrably needs, and
  add nothing speculative.
- **A new slot** (a field on `ServerPlugin` or `UiPlugin`): `plugin-types.ts`, then the reader
  that consumes it in the owning package, then the domain form, then
  `apps/web/src/plugins/KIT.md` ("Adding a slot"). A slot of the shared or CLI half is
  kit-contracts' `plugins/types.ts` or kit-cli's `plugins/types.ts`.
- **A new way to put a plugin together** (a slot the scaffold, not the engine, supplies): a
  join in `assembly.ts` (`withRoutes` or `withPages`), never a new helper per slot.
- **A capability:** not here. It belongs to the package that owns the concept (kit-core, kit-ai,
  kit-agents); this package only adapts it.
- **A component for unit pages:** kit-ui, then re-exported through `ui-kit.ts` (pages) or
  `ui-wiring.ts` (only what a main-bundle entry may carry).

## Rules you must not break

- **A unit imports the host only through a declared entry, and receives everything else as
  injected context.** Changing a member of a declared entry changes the plugin API: regenerate
  `docs/plugin-api.md` and `docs/plugin-surface.json` (`node packages/kit-tools/bin/plugin-api-doc.mjs`). Tests:
  `apps/web/tests/config/plugins.test.ts`, `apps/web/tests/config/plugin-api-load-order.test.ts`.
- **The SDK imports nothing of the platform.** Its files take the neutral `Platform` from the
  context; the app's `@/plugins/api` is where the Cloudflare objects are accepted. Test:
  `packages/kit-sdk/tests/config/plugin-context-platform.test.ts`.
- **`ui-wiring.ts` stays light.** It ships in the main bundle for every reader; it carries the nav
  and guard vocabulary and nothing that renders. The plugin UI kit never reaches the Home page
  through any import, type-only included. Test: `apps/web/tests/config/plugin-ui-kit-graph.test.ts`.
- **Every context carries the tenant.** Every query a context issues is scoped to the tenant of the
  auth context, job or run it was built for; a table file calls `tenantIsolation()` (from
  `schema-symbols.ts`) for every tenant table. Test: `apps/web/tests/api/rls-coverage.test.ts`.
- **Module-evaluation order:** a module here never reads a unit barrel's value at module scope (a
  cycle leaves one side `undefined`); type-only imports for what is only a type.

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the web app's vitest
projects (`api`, `ui`, `config`): the app is their host. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the app's shell by `@/…`. `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository,
`apps/web/tests/kit-only/kit-package-manifests.test.ts` holds that list and
`apps/web/tests/kit-only/test-imports.test.ts` the import rule. The API tests need the test
database (`pnpm test` starts it).

`tests/api/` (the contexts end to end), `tests/config/` (the seam's shape) and
`tests/ui/`. The app's plugin guard (`apps/web/tests/config/plugins.test.ts`) stays in the
app. A plugin's own tests use `@testkit/integration` and `@testkit/unit`.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app, a
sealed package's tests are not collected: they ran when the kit released it. They join the
app's gate once the app patches or ejects the package (`.rocketflare.json` `ownership`,
`docs/CONCEPTS.md` §13). To run them over an
app anyway: `TEST_SEALED_PACKAGES=kit-sdk pnpm test api config ui packages/kit-sdk/tests` (`all` names every
package); a host test of a unit the app removed can then fail.
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test api config ui packages/kit-sdk/tests`.
- One file: `pnpm test api packages/kit-sdk/tests/api/public-sites.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-sdk typecheck`.
