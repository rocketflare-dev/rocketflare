---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Job, cron and email dispatch now read one `kit.units` list, the kit's own units first, and every cron task must declare in its type whether it runs per organisation or for all of them.

- `packages/kit-core/src/units/units.ts` (new) defines `CoreUnit` (`id`, `kind: 'kit' | 'plugin' | 'domain'`, `jobHandlers`, `onJobDropped`, `scheduledTasks`, `emailHandlers`), the kit unit ids `kit:core`, `kit:ai`, `kit:agents` and `kit:mcp`, and `checkedUnits`. The kit units are `api/kit-unit.ts`, `services/ai/kit-unit.ts`, `services/agents/kit-unit.ts` (`createKitAgentsUnit(agents)`) and `services/mcp/kit-unit.ts`. Between them they hold every kit job handler and cron task that `coreHandlers` and `CORE_SCHEDULED_TASKS` used to hold. A kit unit is never governed: the kill switch, grants and Settings → Domains never see one.
- `src/kit.ts` gains `units`, a live list of the four kit units followed by `serverUnits`. `CoreHost` (`packages/kit-core/src/platform/host.ts`) is `{ units }`. `dispatchScheduled(host, inv, cron, registry?)`, `dispatchEmail(host, inv, message, registry?)` and `processJobsBatch(batch, { …, units })` build their tables from it on each tick, batch or message. `SCHEDULED_TASKS`, `CORE_SCHEDULED_TASKS`, `EMAIL_HANDLERS` and `coreHandlers` are gone from `api/`. The document status update for a dropped job is now `kitAiUnit.onJobDropped`.
- No module on the job, cron or email path reads a unit list at import. `PROMPT_REGISTRY` and `PROMPT_KEYS` are merged on every read, and `AGENTS` is merged on first use. A barrel entry still `undefined` when the list is read fails with `UnitListError`, which names the list and the position, for example `serverPlugins (src/plugins/server.ts)[1] is undefined`. Before this change it failed as `Cannot read properties of undefined` in whichever registry read it first.
- `ScheduledTask` is `PerTenantScheduledTask | AllTenantsScheduledTask`, so a task with neither `perTenant: true` nor `allTenants: true` no longer compiles. When one organisation turns a unit off, the unit's per-tenant tasks skip that organisation only. An all-tenants task is handed `ctx.tenantsOff` and skips whatever it does for each organisation in it. Only work that is nobody's behaviour, such as a retention prune, may still cover an organisation that is off. An untyped or cast task with neither is still refused, as before, wherever its unit is off.
- On the nightly cron `prunePendingUploads` now runs fourth, straight after `pruneEvents`, because tasks run unit by unit. The other tasks keep their order. Jobs map to the same handlers as before.
- `runPruneAgentTurns`, `runPruneAuditEvents`, `runSweepLostRuns(db, runs, agents, logger)` and `runSendReminders(db, agents, logger)` moved from `api/scheduled.ts` to `services/agents/sweeps.ts`, and now take the agent directory.
- The plugin API is unchanged apart from `ScheduledTask` becoming a union type. `@testkit/integration` keeps `dispatchScheduled(cron, env, ctx, registry?)` and `SCHEDULED_TASKS`, which is now a read-only live view over `kit.units`.
- Rationale and gaps: `docs/CONCEPTS.md` §1 ("Domain access and the kill switch") and §20.

## How to apply

- Take the kit's new files: `packages/kit-core/src/units/units.ts`, `packages/kit-core/src/unit.ts`, `apps/web/src/api/services/{ai,agents,mcp}/kit-unit.ts`, `packages/kit-agents/src/runs/sweeps.ts`, `packages/kit-core/src/units/live-record.ts`, `packages/kit-core/tests/config/units-dispatch.test.ts` and `apps/web/tests/config/units-import-order.test.ts`.
- Take the kit's versions of `packages/kit-core/src/jobs/internal/consumer.ts`, `packages/kit-core/src/email/internal/inbound.ts`, `packages/kit-core/src/platform/host.ts`, `apps/web/src/platform/cloudflare/{queue,scheduled,email}.ts`, `apps/web/src/units/{server,live-list}.ts`, `packages/kit-ai/src/prompts/internal/registry.ts`, `packages/kit-testkit/src/fixtures/entry-points.ts` and `packages/kit-testkit/src/integration.ts`.
- `packages/kit-core/src/jobs/internal/scheduled.ts`: take the kit's file. If the copy added its own tasks to `CORE_SCHEDULED_TASKS`, move them into a unit. The simplest home is the copy's own domain (`scheduledTasks` in its `defineDomain`). For a task that belongs to no domain, add it to `scheduledTasks` in `packages/kit-core/src/unit.ts` and record that file as a local edit. Any `run…` helpers the copy added move with their tasks.
- `apps/web/src/api/services/agents/registry.ts`, the app's own: wrap the `AGENTS` object in `onceRecord(() => ({ … }) as Record<AgentKey, AnyAgentDefinition>)`. Import it from `../../utils/core/live-record`. Replace the `AGENT_UNITS` map with a function that builds it on first call. Keep the copy's own agents.
- `apps/web/src/kit.ts`, the app's own: add the `units` line and its imports, as in the kit's file: `const kitUnits = [kitCoreUnit, kitAiUnit, createKitAgentsUnit(agentDirectory), kitMcpUnit] as const` and `units: liveList<CoreUnit>(() => [...checkedUnits<CoreUnit>('kitUnits (src/kit.ts)', kitUnits), ...serverUnits])`. Then change `satisfies EnvHost<AppBindings>` to `satisfies CoreHost & EnvHost<AppBindings>`.
- Convert every cron task in the copy's own plugins and domains. Choose `perTenantTask(name, ctx => …)` from `@/plugins/api` when the task does something for each organisation: the kit calls it once per organisation and never where the unit is off. Choose `{ name, allTenants: true, run }` when one run must span every organisation. Such a task reads `ctx.tenantsOff` and skips each organisation in it for anything it does on that organisation's behalf, such as enqueueing its work, starting its runs or writing its rows. `pnpm typecheck` lists every task that still has neither, because it no longer compiles.
- Copy-owned code that called `dispatchScheduled(inv, cron)` or `dispatchEmail(inv, message)` passes `kit` first. Code that read `SCHEDULED_TASKS` or `EMAIL_HANDLERS` from `api/` calls `scheduledTasksOf(kit.units)` or `emailHandlersOf(kit.units)`. A test that calls `processJobsBatch` adds `units: kit.units` to its deps. A test that called `unitMayRun(db, job)` passes `jobDispatchOf(kit.units)` as the third argument.
- A copy that added a job type to `coreHandlers` moves the handler into the `jobHandlers` of `packages/kit-core/src/unit.ts`, or better into the domain that owns the job.

## Conflicts to expect

- `packages/kit-core/src/jobs/internal/scheduled.ts` → the copy's own tasks in `CORE_SCHEDULED_TASKS` → move them into a domain's `scheduledTasks` as above, then take the kit's file.
- `packages/kit-core/src/jobs/internal/consumer.ts` → the copy's own entries in `coreHandlers` → move them into a unit's `jobHandlers`, then take the kit's file.
- `apps/web/src/kit.ts` and `apps/web/src/api/services/agents/registry.ts` → the copy's own list and host → keep them and add only the changes above.
- A copy's cron task typed `ScheduledTask` with neither choice → a compile error naming the task → convert it as above.

## Verify

- `pnpm test config packages/kit-core/tests/config/units-dispatch.test.ts apps/web/tests/config/units-import-order.test.ts apps/web/tests/config/units.test.ts` passes. It checks that every job type has exactly one handler, that no kit unit is governed, and that an `undefined` unit is named.
- `pnpm test api packages/kit-core/tests/api/domain-access.test.ts packages/kit-platform-cloudflare/tests/api/scheduled.test.ts packages/kit-core/tests/api/jobs-consumer.test.ts` passes.
- Under `pnpm dev`, `curl "http://localhost:3000/cdn-cgi/handler/scheduled?cron=0+4+*+*+*"` logs `scheduled run complete` with every task `ok`, the kit's first.
- `pnpm gate` passes.
