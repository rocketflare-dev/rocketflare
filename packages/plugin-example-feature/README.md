# @rocketflare/plugin-example-feature

The kit's reference plugin: a notes list that fills every slot a plugin has, on the smallest thing
that could need one. **It exists to be read first and deleted second.** Nothing in the app depends
on it. It is a plugin because it demonstrates the plugin seam; in a real app a notes list is the
app's own concept, so it would be a domain (`apps/web/src/example-hr/` and
`apps/web/src/example-sales/` show that form, and `docs/CONCEPTS.md` §20 moves an app-owned plugin
into one). It ships with the kit and upgrades with it (`pnpm kit:upgrade`), at the kit's version.
A plugin from its own repository has the same shape and upgrades with `pnpm plugin upgrade`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`. Its tests also import
`@rocketflare/kit-core` and `@rocketflare/kit-testkit` (`devDependencies`).

Imported by: the app's plugin barrels (`apps/web/src/plugins/schema.ts` and
`packages/shared/src/plugins/index.ts` import the package; `server.ts`, `ui.ts` and the CLI barrel
import the scaffold's assembly files), and its scaffold (below). No other unit calls `./public`.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine; at its root the entries: `server.ts`, `public.ts`, `shared.ts` (constants both halves need), `registry.test-d.ts` |
| `src/agents/` | `example-feature.note-stats`, the agent a new note starts (no model call) |
| `src/contracts/` | the `SharedPlugin`: features, subjects, job types, events, agent keys, and the zod schemas the routes and the CLI parse |
| `src/events/` | the handler for its own `example-feature.note.created` |
| `src/jobs/` | `example-feature.ping`, the smoke job |
| `src/knowledge/` | the `example-feature.note` knowledge entity type |
| `src/schema/` | `example_notes`, the plugin's one table |
| `src/services/` | what routes call with the request context whole (`notes.ts`), the tenant and demo-seed hooks, the SSO policy |
| `src/tools/` | `list_example_notes`, its agent and MCP tool |
| `src/ui/` | the engine's UI half: query keys, and the hooks the page calls (`ui/public.ts`) |
| `scaffold/` | the files an app is handed, each at its path in the app (below) |
| `skills/` | `example-feature`, how to exercise the plugin |
| `tests/` | the engine's tests, one folder per test project (`api`, `config`, `ui`) |

## Public and private

Public is what `package.json` `exports` lists; every other module is private. A plugin has no
kit-internal tier.

- `./server`: `./src/server.ts`, the engine's `ServerPlugin` (no routes); only the server assembly imports it
- `./public`: `./src/public.ts`, what the scaffold's routes and tests call
- `./ui`: `./src/ui/index.ts`, the engine's UI half (no pages); only the UI assembly imports it, and it ships in the main bundle
- `./ui/public`: `./src/ui/public.ts`, the hooks a page calls; lazy, never in the main bundle
- `./contracts`: `./src/contracts/index.ts`, the `SharedPlugin` and its schemas; the shared barrel, the CLI and the scaffold import it
- `./schema`: `./src/schema/index.ts`, the tables, which the schema barrel re-exports

## How it works

The package is the ENGINE, the part every app shares and none edits; the SCAFFOLD is the example
an app is handed to rewrite. `pnpm plugin add` copies `scaffold/` into the app once, each file at
the path it shows, and from then on those files are the app's. In the kit the scaffold sits at its
app paths too, byte for byte the same as `scaffold/` (a kit-only test holds the two together).
`plugin.json` `scaffold` lists the scaffold (`files`, `tests`) and its two assembly files
(`assembly`), from which the barrel lines are written.

**Composition runs from the scaffold.** The server assembly
(`apps/web/src/plugins/example-feature/server.ts`) imports the engine's `ServerPlugin`
(`./server`) and attaches the routers with `withRoutes`; the UI assembly (`ui.ts` beside it)
imports the engine's UI half (`./ui`) and attaches the page and nav item with `withPages`; the
barrels import those two. The scaffold reaches the engine only through `./public`, `./ui/public`
and `./contracts`. The engine imports no scaffold file (`pnpm plugin check` fails one that does).

| Slot | Here |
|---|---|
| `SharedPlugin.features` | `example-feature`, one flag gating the nav item, the page and the mount (the kit ships none) |
| `SharedPlugin.subjects` | `ExampleNote`, granted per role by `ServerPlugin.grants`: admin-level `manage`, member `read` + `create` |
| `SharedPlugin.jobs` | `example-feature.ping`, the smoke job; the shortest handler in the kit is `src/jobs/ping.ts`, registered as `lazyHandler(() => import('./jobs/ping'), 'handleExamplePing')` so it loads with its first job, not at Worker startup |
| schema | `example_notes`: `tenantRef()` + `timestamps()` + `tenantIsolation()`, indexes led by `tenant_id`. The app generates its migration (`pnpm db:generate`); the package ships none |
| `ServerPlugin.mounts` | `/api/example-feature` CRUD behind `requireFeature(EXAMPLE_FEATURE_FLAG)`, attached in the server assembly: the gate is on the MOUNT, 404 not 403. Thin routes (the scaffold's `api/routes.ts`): each makes one call to an `…As(ctx, …)` service in `src/services/notes.ts`, which takes the request context whole and guards, checks the id, finds the row and applies the own-row rule, in that order |
| `ServerPlugin.publicMounts` | `/api/hooks/example-feature/ping`, with NO session: `POST /api/example-feature/ping-link` mints a `signState` URL carrying the tenant, the public handler `verifyState`s it, re-checks the flag with `ctx.features(tenantId)` (no `requireFeature` can run without auth) and enqueues. The shape of every consent callback and webhook |
| `ServerPlugin.loginMethods` + `identityFor` | **development only**: "Example SSO" on the login page goes to `/api/hooks/example-feature/sso/start?email=`, which plays an IdP (signs a pretend assertion with `signState`); `/sso/callback` verifies it and returns `identityFor(c, id).signIn(...)`. The scaffold's `apps/web/src/plugins/example-feature/tests/api/routes/sso.test.ts` drives it; `packages/plugin-example-feature/tests/api/identity.test.ts` drives `provisionFor` |
| `ServerPlugin.ssoPolicy` | `src/services/sso-policy.ts`: `@sso-required.example.test` must use that method, development only |
| `ServerPlugin.jobHandlers` | `src/jobs/ping.ts`, checked to cover exactly the job types the contracts declare |
| `SharedPlugin.events` + `ServerPlugin.eventHandlers` | `example-feature.note.created`, emitted by `POST /notes` with the key `note:<id>`; `src/events/note-created.ts` audits it (idempotent on the note); listed in `plugin.json` `"events"` |
| `ServerPlugin.agents` / `prompts` + `triggers` / `bindable` | `example-feature.note-stats` (`src/agents/note-stats.ts`, no model call): started by the event unless the title starts "draft", and bindable to it for a picker |
| `ServerPlugin.tools` | `list_example_notes` on chat, every agent run's `ctx.tools` and the MCP server while the organisation has the flag (`ToolCtx.features()`: a dark feature costs no prompt tokens), bound to the run's `AccessScope` |
| `ServerPlugin.knowledgeEntityTypes` | `example-feature.note` over `example_notes` (`labelColumn: title`, facts `due_date` + `contact_name`) in `src/knowledge/entity-types.ts`; `packages/plugin-example-feature/tests/api/knowledge-entity-type.test.ts` pins that the kit's default resolver finds a note by title in its tenant and never another's |
| `ServerPlugin.hooks` | `onTenantCreated` (one welcome note when the deployment ships the flag, idempotent by "only when there are none") and `seedDemo` (two notes + the flag at 50 % rollout). `src/services/hooks.ts` reaches `feature_flags` through `allTables(ctx.db)` |
| `UiPlugin.routes` / `nav` | `/example-feature`, `lazy()`, above the kit's "Organisation" group, attached in the UI assembly; route and nav share ONE guard |
| `UiPlugin.queryKeys` | `example-feature:notes`, the same string the server's `entity.changed` nudge carries, declared once in `src/shared.ts` |
| `CliPlugin.register` | `rocketflare example-feature ping` and `… notes list` (the scaffold's `apps/cli/src/plugins/example-feature/index.ts`) |
| `"skills"` | `example-feature`: how to exercise this plugin (flag, notes, ping, public link). `skills/example-feature/`, installed at `.claude/skills/example-feature/` |

`ctx.interrupt` is not shown here: the kit's built-in agent examples cover it. It imports no
member the app writes: `toolCtx`, `agentCtx`, `publicCtx`, `identityFor`, `provisionFor`,
`listBindableAgents` and `allTables` come from `@rocketflare/kit-sdk`.

The scaffold:

- `apps/web/src/plugins/example-feature/server.ts`: the server assembly
- `apps/web/src/plugins/example-feature/ui.ts`: the UI assembly (route table and nav)
- `apps/web/src/plugins/example-feature/api/routes.ts`, `api/public.ts`, `api/sso.ts`: the authed routes, the public ping link, the pretend IdP
- `apps/web/src/plugins/example-feature/ui/pages/ExampleFeaturePage.tsx`: the page
- `apps/web/src/plugins/example-feature/tests/api/routes/` and `apps/web/src/plugins/example-feature/tests/ui/routes/`: the tests that drive a route or render the route table (`notes.test.ts` pins that tenant B can neither list, read nor delete tenant A's notes; `notes-order.test.ts` pins the order of the checks)
- `apps/cli/src/plugins/example-feature/index.ts`: the CLI commands

## Where a new thing goes

- A route, or a change to one: the scaffold (`api/`), calling a service exported from `./public`.
  A new service goes in `src/services/` and is exported from `src/public.ts`.
- A page: the scaffold (`ui/pages/`), listed in the UI assembly; the hooks it calls go in
  `src/ui/hooks/`, exported from `src/ui/public.ts`.
- A job type, event, feature, subject or agent key: `src/contracts/index.ts` first, then its
  handler in `src/jobs/`, `src/events/` or `src/agents/`, registered in `src/server.ts`.
- A table: `src/schema/`, re-exported from `src/schema/index.ts`; the app generates the migration.
- A test of the engine alone: `tests/<project>/`. A test that drives a route or renders the route
  table: the scaffold's `tests/{api,ui}/routes/`.
- A new scaffold file: `scaffold/<its app path>`, and a glob in `plugin.json` `scaffold` that
  covers it. In the kit, also the same file at its app path.

## Rules you must not break

- The engine (`src/`) imports only the kit packages a plugin may import and itself: never the
  scaffold, never an app file. The one exception is `src/registry.test-d.ts`, which augments the
  kit's registries for the package's own typecheck and is never loaded by an app.
- Tables, job types, events, routes and query keys are namespaced with the plugin's id
  (`example_*`, `example-feature.*`, `/api/example-feature`, `example-feature:*`).
- `./ui` ships in the main bundle: it imports `@rocketflare/kit-sdk/ui-wiring` and nothing heavier.
  Components and hooks belong to a lazy page.
- `plugin.json` `uses` says which kit members the engine imports, and `kit` the range of kit
  releases it builds on. After changing what it imports,
  `pnpm plugin export example-feature --in-place` writes `uses` again.

## Testing it

The engine's tests are in `tests/<project>/`. In the kit they run with every other package's; in an
app when the app edits the package, or when asked (`TEST_KIT_PACKAGES=plugin-example-feature pnpm test`). The
scaffold's tests are the app's and always run there. `pnpm plugin check example-feature` checks the
package's shape and its imports; `pnpm --filter @rocketflare/plugin-example-feature typecheck`
compiles the package alone.

**Deleting it** is the point of it, and the check that the seam works: `pnpm plugin remove
example-feature` (plan, then `--apply`: `/rf-plugin` §5), then `pnpm db:generate` (it writes
`DROP TABLE "example_notes"`; read it, then `pnpm db:migrate`), then `pnpm gate`. Nothing else in
the app names it.
