---
breaking: false
migrations: []
areas: [tests, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`runCron` in `@testkit/integration` takes a scope, so a test fires a cron tick for its own unit's tasks and its own organisations only, still through the real dispatcher.

- New fourth argument `CronScope`: `{ unit?, tasks?, tenants?, registry? }`. `unit` keeps the tasks that unit registers under the expression, `tasks` keeps tasks by name, and either throws when the expression registers nothing it names. With `tenants`, every other organisation counts as off: a `perTenantTask` is never called for one, and an all-organisations task finds it in `ctx.tenantsOff`. Organisations where the unit really is off stay off.
- `registry` replaces the derived table with a test's own. A bare cron table as the fourth argument, the older form, still works. An empty object `{}` is now an unscoped tick, not an empty table.
- `CronScope` is exported from `@testkit/integration`. The deprecated alias `dispatchScheduled` takes the same arguments.
- Without a scope, a tick runs every unit's tasks under the expression for every organisation in the database. By the end of a suite the shared test database holds about a thousand, so a plugin's cron test took seconds. The kit's own cron tests are now scoped. The `0 4 * * *` test runs kit-core's tasks only, and the Worker-handler test fires a fixture expression instead of the nightly one.

## How to apply

- Take the kit's `packages/kit-testkit/src/fixtures/entry-points.ts` and `packages/kit-testkit/src/integration.ts`.
- In each of the copy's own tests that fires a cron for one unit, pass the scope: `runCron(cron, env, ctx, { unit: '<unit id>', tenants: [tenant.id] })`.
- A test that hands `runCron` (or `dispatchScheduled`) only its own tasks and spies on each task's `run` to add every other tenant to `tenantsOff`: replace the spy and the hand-built table with `{ unit: '<unit id>', tenants: [...] }`.
- Optional: write a bare table argument as `{ registry: { … } }`.

## Conflicts to expect

- `packages/kit-testkit/src/fixtures/entry-points.ts`, in a copy that edited `runCron`: keep the edits, and take the scope handling around them.

## Verify

- `pnpm test api packages/kit-platform-cloudflare/tests/api/scheduled.test.ts` passes, including `runCron scoped to a unit, tasks and organisations`.
- `pnpm gate` passes.
