---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The app's composition file is `apps/web/src/kit.ts`, exporting `kit`, so its name no longer collides with the plugin import entry `@/host/<id>/*`.

- Every entry point takes the app's `kit`: `worker.ts` exports `createAgentRunWorkflow(kit)`, `queueHandler(kit)`, `scheduledHandler(kit)` and `emailHandler(kit)`, and `api/index.ts` mounts `kit.platform`, `kit.units` and `kit.database`.
- The types the entry points accept keep their names: `CoreHost`, `EnvHost` and `Invocation` in `apps/web/src/platform/host.ts`.
- A test or script that needs the app's unit list or platform imports `{ kit }` from `@/kit` and reads `kit.units`, `kit.platform(env, config)`, `kit.database(env, config)` or `kit.config(env)`.
- The other notes in this release already name `src/kit.ts`. Pre-release builds of this line called the file `src/host.ts` and its export `host`.

## How to apply

- If the copy has no `apps/web/src/host.ts`, follow the other notes of this release, which create `apps/web/src/kit.ts`. Nothing else is needed.
- If the copy has an `apps/web/src/host.ts` from a pre-release build, rename it to `apps/web/src/kit.ts` and rename its export `host` to `kit`.
- In each file that imported it (`apps/web/src/worker.ts`, `apps/web/src/api/index.ts`, `apps/web/src/units/plugin-doors.ts`, `apps/web/tests/helpers/entry-points.ts` and the copy's own tests and scripts), import `{ kit }` from `./kit`, `../kit` or `@/kit`, and read `kit.` where the file read `host.`. The dynamic `import('../host')` in `plugin-doors.ts` becomes `import('../kit')`.
- Leave `apps/web/src/platform/host.ts` and parameters named `host` in kit code alone.

## Conflicts to expect

- A copy's own test that declared a local `const kit` beside the new import → a duplicate identifier error → rename the local.

## Verify

- `grep -rn "from '@/host'\|from '\.\./host'\|from '\./host'\|import('\.\./host')" apps/web` prints nothing.
- `pnpm gate` passes.
