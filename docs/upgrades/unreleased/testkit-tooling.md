---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: [feature-agents, demo-seed]
requires_surfaces: []
manual: false
---

## What changed

The test kit gets the app from `tests/test-app.ts`, the seed, agent replay and egress report become kit libraries behind thin app entries, and the test kit gains `runCron` and `makeAgentToolContext`.

- New `apps/web/tests/test-app.ts`, owned by the app. It registers a loader with `provideTestApp` (new `tests/helpers/test-app.ts`). On first use the loader imports `@/kit`, the schema barrel, `@/plugins/server` and `@/app`. Every test project lists it first in `setupFiles` and in `globalSetup`, and `apps/evals/setup.ts` imports it. The harness (`setupTestDatabase`), `request()`, the cron and email runners, `withServerPlugins` and `makeWorkflowCtx` read the app through it and no longer import the app themselves. A setup file preloads it in `beforeAll` (new `tests/kit-only/setup.ts` in the kit), so a test file's `vi.mock` of an app module still applies. Reading a unit-derived value at file scope, while the file is being collected, throws an error that names the fix: read it inside a test or hook.
- `tests/api-fixtures-setup.ts` belongs to the app. The fixture helpers (`fixture-agents.ts`, `fixture-events.ts`) type their barrels structurally.
- The binding fakes (`tests/mocks/bindings.ts`, `cloudflare-workers.ts`) are the Cloudflare package's testing entry. `scriptPlatformChat` moved there from `tests/helpers/ai.ts`, which still re-exports it. New `withWorkersAi(runtime)` puts a `ModelRuntime` in a test env as `AI`; the eval env uses it for its REST runtime.
- `scripts/seed.ts`, `scripts/agent-replay.ts` and `scripts/tool-egress.ts` are now short app entries. Each hands the app (database opener over its schema, units, agents, platform) to a library: `scripts/lib/seed.ts` (`runSeed`), `scripts/lib/agent-replay.ts` (`runAgentReplay`) or `scripts/lib/tool-egress.ts` (`toolEgressReport`). The commands, flags, output and exit codes are unchanged. The replay borrows Workers AI through `kit.platform(env, config).ai` instead of reading `env.AI`. `runPluginSeedHooks` takes any `SeedUnit` (an id and the seed hooks).
- `@testkit/integration` gains `runCron(cron, env, ctx, registry?)`, the old `dispatchScheduled` under a name that no longer clashes with the kit's own `dispatchScheduled(host, inv, cron)`. `dispatchScheduled` stays exported as a deprecated alias of it. The tests' email helper is `receiveEmail`.
- `@testkit/unit` gains `makeAgentToolContext(options)`, what a `tools(ctx)` builder and `buildAgentTools` take. It accepts `makeToolCtx`'s options plus `overrides` for any field, and `makeToolCtx` is now this context passed through the `toolCtx` adapter.

## How to apply

- Take the kit's new `apps/web/tests/test-app.ts`, `apps/web/tests/helpers/test-app.ts`, `apps/web/scripts/lib/seed.ts`, `apps/web/scripts/lib/agent-replay.ts` and `apps/web/scripts/lib/tool-egress.ts`.
- Take the kit's `apps/web/tests/helpers/{db,entry-points,request,server-plugins,fixture-agents,fixture-events,plugins,ai}.ts`, `tests/kit/{unit,integration}.ts`, `tests/mocks/bindings.ts`, `tests/setup.ts`, `tests/api-setup.ts`, `tests/api-fixtures-setup.ts`, `tests/config/setup.ts`, `tests/ui/setup.ts`, `apps/evals/setup.ts`, `apps/evals/kit/env.ts` and `apps/web/scripts/lib/seed-features.ts`.
- In `apps/web/vitest.config.ts`, add `'./tests/test-app.ts'` as the first entry of every project's `setupFiles`, except `api-fixtures`: there it goes after `./tests/api-fixtures-setup.ts`. Make every `globalSetup` `['./tests/test-app.ts', './tests/setup.ts']`.
- Copies that edited `scripts/seed.ts`: move the edits into `scripts/lib/seed.ts`. Read the units from the `app` argument (`app.units`) and open the database with `app.openDatabase(url)`. Then take the kit's thin `scripts/seed.ts`. Do the same for `scripts/agent-replay.ts` and `scripts/tool-egress.ts` if you edited them.
- A test of the copy's own that reads `testHost.units`, `SCHEDULED_TASKS` or a value derived from them at file scope: move the read into the test or a hook.
- Optional: replace `dispatchScheduled` from `@testkit/integration` with `runCron`. Use `makeAgentToolContext` wherever a test writes an `AgentToolContext` literal by hand.

## Conflicts to expect

- `apps/web/vitest.config.ts`, in a copy that added projects or setup files: keep them, and put `./tests/test-app.ts` first (after `api-fixtures-setup.ts` in `api-fixtures`).
- `apps/web/scripts/seed.ts`, in a copy that seeds its own data there instead of in a domain's `hooks.seedDemo`: the body moved to `scripts/lib/seed.ts`.
- `.rocketflare.json`: the `demo-seed` and example surfaces name `scripts/lib/seed.ts#seedDemo`, and `feature-agents` lists `scripts/lib/agent-replay.ts`.

## Verify

- `pnpm test` passes, and `pnpm test api apps/web/tests/api/scheduled.test.ts` shows `runCron` and the alias are the same function.
- `pnpm seed --demo` prints the same summary as before, and a second run adds nothing.
- `pnpm web agent:replay` with no arguments prints its usage and the agent list, and exits 2.
- `pnpm --filter @rocketflare/web exec tsx scripts/tool-egress.ts` (what `pnpm plugin check` runs) prints one JSON document.
