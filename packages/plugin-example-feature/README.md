# @rocketflare/plugin-example-feature

The kit's reference plugin: a notes list that fills every slot a plugin has. **Read it first and delete it
second**: nothing in the app depends on it. In a real app a notes list is the app's own concept, so it
would be a domain (`docs/CONCEPTS.md` §20). The rules for a plugin: `apps/web/src/plugins/KIT.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`; its tests also `@rocketflare/kit-core` and
`@rocketflare/kit-testkit`.

Imported by: the app's plugin barrels and its scaffold.

## Folders

| Folder | What lives there |
|---|---|
| `src/` | the engine, one folder per kind of slot |
| `scaffold/` | the files an app is handed once and owns, each at its path in the app |
| `skills/` | `example-feature`, how to exercise the plugin |
| `tests/` | the engine's tests, one folder per project |

## Public and private

Public is what `package.json` `exports` lists; everything else is private.

- `./server` and `./ui`: the engine's halves. Only the scaffold's two assemblies import them
- `./public`, `./ui/public`: what the scaffold's routes and pages call
- `./contracts`, `./schema`: what the shared, CLI and schema barrels read

## How it works

**The scaffold composes the engine, never the reverse.** `apps/web/src/plugins/example-feature/server.ts`
attaches the routers to the engine with `withRoutes`, and `ui.ts` beside it the page with `withPages`. The
barrels import those two.

In the kit the scaffold exists twice, under `scaffold/` and at its app paths, byte for byte the same: edit
both.

**Where to see each slot:**

| Slot | Here |
|---|---|
| a flag gating the mount, the page and the nav | `src/contracts/`, the two assemblies |
| subjects and grants | `src/contracts/`, `src/server.ts` |
| a thin route over an `…As(ctx, …)` service | the scaffold's `api/routes.ts`, `src/services/notes.ts` |
| a public route that proves its caller | the scaffold's `api/public.ts`: a signed state, the flag checked again, then a job |
| signing people in, the SSO policy (**development only**) | the scaffold's `api/sso.ts`, `src/services/sso-policy.ts` |
| a tenant table | `src/schema/` |
| a job, loaded on its first call | `src/jobs/ping.ts`, `lazyHandler` in `src/server.ts` |
| an event and its idempotent handler | `src/events/` |
| an agent started by an event, with no model call | `src/agents/note-stats.ts` |
| a tool for chat, agents and MCP | `src/tools/` |
| a knowledge entity type | `src/knowledge/` |
| tenant and demo-seed hooks | `src/services/hooks.ts` |
| query keys shared with the server's nudge | `src/shared.ts`, `src/ui/` |
| CLI commands | `apps/cli/src/plugins/example-feature/index.ts` |
| a tenant-isolation test | `apps/web/src/plugins/example-feature/tests/api/routes/notes.test.ts` |

Asking a person (`ctx.interrupt`) is not shown: see the example agents in
`apps/web/src/api/services/agents/`.

## Where a new thing goes

- **A route or a page:** the scaffold, calling a service or a hook exported from `src/public.ts` or
  `src/ui/public.ts`
- **A job type, event, feature, subject or agent key:** `src/contracts/` first, then its handler, registered in
  `src/server.ts`
- **A table:** `src/schema/`. The app generates the migration; the package ships none
- **A test that drives a route or renders a page:** the scaffold's `tests/`. Any other: `tests/<project>/`
- **A scaffold file:** `scaffold/<its app path>`, matched by a glob in `plugin.json` `scaffold`

## Rules you must not break

- **The engine imports only a plugin's kit entries and itself**, never the scaffold or an app file.
  `src/registry.test-d.ts` is for the package's own typecheck
- Everything is named with the plugin's id (`example_*`, `example-feature.*`, `/api/example-feature`,
  `example-feature:*`)
- `./ui` ships in the main bundle: `@rocketflare/kit-sdk/ui-wiring` and nothing heavier
- After changing what the engine imports, run `pnpm plugin export example-feature --in-place`

## Testing it

- The engine: `pnpm test --kit plugin-example-feature`. The scaffold's tests run with the app's
- The package's shape and imports: `pnpm plugin check example-feature`
- **Deleting it** proves the seam: `pnpm plugin remove example-feature --apply`, `pnpm db:generate` (it drops
  `example_notes`: read it), `pnpm db:migrate`, `pnpm gate`
