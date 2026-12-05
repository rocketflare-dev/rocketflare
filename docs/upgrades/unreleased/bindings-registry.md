---
breaking: false
migrations: []
areas: [shared, api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The app's binding type moved to a new `apps/web/src/env.ts`, which registers it in the kit's type registry, so kit code types `env` as `RegisteredBindings` and names no Cloudflare type.

- `apps/web/src/env.ts` (new) holds `AppBindings` (`Cloudflare.Env & { HYPERDRIVE?: Hyperdrive }`), the `declare global { namespace Cloudflare { interface Env { AI: Ai } } }` block that was in `api/types.ts`, and `declare module '@rocketflare/shared/kit/registry' { interface KitRegistry { bindings: AppBindings } }`.
- `packages/shared/src/kit/registry.ts` exports `RegisteredBindings`: the registered type, or `Readonly<Record<string, unknown>>` with nothing registered. The shared package still names no platform type.
- In `packages/kit-core/src/http/types.ts`, `AppBindings` is a deprecated alias of `RegisteredBindings` and `AppEnv`'s `Bindings` is `RegisteredBindings`; `PluginBindings` (`plugins/api/types.ts`) is `RegisteredBindings`. In the app each is the identical type it was, so no route, service or plugin changes; `tests/config/bindings-registry.test.ts` proves it for every context that carries `env`.
- `src/worker.ts` imports `AppBindings` from `./env`. `apps/evals/tsconfig.json` includes `../web/src/env.ts`.
- `env` joins the kit module names a domain id may not take (`KIT_ROOT_NAMES`, `packages/kit-tools/src/plugins/internal/units.mjs`).
- Rationale: `docs/CONCEPTS.md` §13 (the boundary lint) and §12 (the registry).

## How to apply

- Take the kit's `apps/web/src/env.ts` as it is. If the copy added members to the `declare global { namespace Cloudflare { interface Env … } }` block in `packages/kit-core/src/http/types.ts`, or changed `AppBindings` there, make the same change in `env.ts` instead.
- Take the kit's `packages/shared/src/kit/registry.ts` and `packages/shared/type-tests/` (`kit-alone/alone.ts`, `kit-fixture/fixture.ts`, `kit-fixture/registry.ts`).
- Take the kit's `packages/kit-core/src/http/types.ts` header, imports and `AppBindings` / `AppEnv` lines, and delete its `declare global` block; keep the copy's own `AppVariables` and `AuthContext` fields.
- Take the kit's `packages/kit-sdk/src/types.ts` import and `PluginBindings` lines, and the `AppBindings` import line in `apps/web/src/worker.ts`.
- Add `"../web/src/env.ts"` to `include` in `apps/evals/tsconfig.json`.
- Take the kit's `apps/web/tests/config/bindings-registry.test.ts` and `packages/kit-tools/src/plugins/internal/units.mjs`. A copy with an app domain whose id is `env` renames that domain first.
- A copy's own code that names `AppBindings` from `api/types` keeps compiling; its own files may import it from `@/env` instead.

## Conflicts to expect

- `packages/kit-core/src/http/types.ts` → the `declare global` block moved to `src/env.ts` → keep the copy's `AppVariables` and `AuthContext` edits and move any `Env` member it added to `env.ts`.

## Verify

- `pnpm typecheck` passes, and `apps/web/worker-configuration.d.ts` is unchanged after it.
- `pnpm test config apps/web/tests/config/bindings-registry.test.ts` passes.
- `pnpm gate` passes.
