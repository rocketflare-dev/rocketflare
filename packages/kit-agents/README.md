# @rocketflare/kit-agents

Durable agent runs: what an agent is, the runtime, runs as people read and act on them, asks,
budgets above the engine, governance and the audit record, and the readers of AI traffic (traces,
feedback, evals). An agent's `run()` executes on a durable workflow engine (Cloudflare Workflows in
the shipped app), survives retries, deploys and days-long waits for a person, and records every
model call, tool call and decision so a run can be inspected and replayed.

**Not here:** the model clients, the tool loop and the checks before each tool call, prompts and
`ctx.decide`'s engines (`kit-ai`; this package drives them); the Cloudflare Workflow class and the
engine binding (`kit-platform-cloudflare`'s `agent-run.ts` and `runs.ts`); the app's own agents and
their registry (the app's `apps/web/src/api/services/agents/`); running eval suites (the app's
`apps/evals`). How agents work and their known gaps: `docs/CONCEPTS.md` §9.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`.

Imported by: `@rocketflare/kit-mcp`, `@rocketflare/kit-platform-cloudflare`, `@rocketflare/kit-sdk`,
and the tooling and the test and eval kits, `@rocketflare/kit-tools`, `@rocketflare/kit-testkit`,
`@rocketflare/kit-evals`.

The app imports it too: `apps/web/src/kit.ts` builds the agents unit with
`createKitAgentsUnit(agentDirectory, AGENT_PROMPTS)`, the app's agent routes
(`apps/web/src/api/routes/agents.ts` and its neighbours) call the entry points, and the app's
agents take their types from `@rocketflare/kit-agents/definition`.

The kit packages are ordered kit-contracts, kit-core, kit-ai, kit-agents, kit-mcp,
kit-platform-cloudflare, kit-ui, kit-sdk, kit-cli. A package imports only packages earlier in that
order, and never the app.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the standard files, and `definition` (what an agent is: the type every other module takes) |
| `internal/` | the package's database view (`internal/database.ts`) |
| `runtime/` | executing a run: the Workflow step bodies and the primitives an agent's run() is handed (decide, spawn, fanout, journal, cancel, versions) |
| `runs/` | runs as people read and act on them: start, read, stream, settle, visibility, triggers, the timeline, stats, Home |
| `interrupts/` | asks: a run waiting for a person, who may answer, reminders and expiry |
| `budgets/` | budgets above the run (agent, domain, tenant) and the run’s own meter |
| `governance/` | the audit record, autonomy limits, the tool inventory, loop admission |
| `evals/` | reading AI traffic to improve it: traces, thumbs feedback, promotion to eval cases |

Inside a folder, `internal/` holds its kit-internal modules and `tables/` its tables, one file per
table.

## Public, kit-internal and private

Every module has one of three tiers, and its path shows which:

- **Public:** listed in `package.json` `exports` and not under an `internal/` folder. An app, a
  domain or a plugin imports it by name, `@rocketflare/kit-agents/<subpath>`
  (`@rocketflare/kit-agents/definition`). The kit records every public name and its signature, and
  changes one only through a deprecation.
- **Kit-internal:** listed in `exports` under an `internal/` folder
  (`@rocketflare/kit-agents/runs/internal/runs`). Another kit package may import it; an app or a
  plugin never does.
- **Private:** not listed in `exports`, so it does not resolve by name at all. Only this package's
  own files import it, by a relative path.

An app or a plugin imports public subpaths only. An import containing `/internal/` is wrong outside
the kit, and an import of a private module does not resolve. A plugin starts runs through `kit-sdk`, not
this package: its context's `ctx.startAgentRun` (built by `agentRunStarter`,
`@rocketflare/kit-sdk/agent-runs`).

## How it works

One table of runs (`agent_runs`), one event log (`agent_run_events`), one Workflow class, and a
directory of agents the app hands in. A person (or an event) starts a run through `runs/`, which
inserts a `queued` row and asks the engine for an instance. The engine runs `runtime/`'s durable
body: claim, then `execute#N` rounds that call the agent's `run(ctx)`, a park whenever it asks a
person (`interrupts/`), and `finish`. The database row is the truth and the WebSocket only a nudge.

The detailed guides:

- `src/runtime/README.md`: the durable body, the step bodies, every `ctx` primitive, the rules for
  writing an agent's `run()`, and when to bump `meta.version`.
- `src/runs/README.md`: the run store, reading, starting, cancelling, streaming, visibility,
  follow-ups.

The root and the smaller folders:

| File | What |
|---|---|
| `definition.ts` | what an agent is. `AgentEntry = { meta, triggers?, bindable? }` (platform-neutral: what the services read), `AgentDefinition = AgentEntry + run(ctx)`; `AgentDirectory<Def = AnyAgentEntry>` is `keys()` (registry order), `get(key)` (`undefined` for an uninstalled key; `Object.hasOwn`, so `toString` is no agent) and `unitOf(key)`; `createAgentDirectory(table, unitOf?)` (read live; `unitOf` defaults to `core`), `isInstalledAgent`, `agentOf` (throws `Unknown agent: <key>`), `agentDefinitions`. `AgentContext`, what `run(ctx)` is handed: `db`, `cfg`, `env`, `platform` (`{ ai }`: the hosted models; pass it to `ingestText` and the resolvers), `tracer` (the step's recorder), `input`, `emit`, `checkCancelled`, `signal` (aborts on a cancel), `chat { client, model, maxOutputTokens }`, `tools`, `checkpoint { load, save }`, `journal` (the tool loop's), `admission` (the loop's judgement, required by `runToolLoop`), `once(label, fn, { replay?, inputs? })`, `interrupt` / `steering` / `artifact` / `approvals`, `decide`, `prompt(vars, promptKey?)` (a second key resolves ANOTHER registry prompt, to run another agent's body), `step`, `scope` / `map`, `recordUsage`, `subject` (the record the run is about, or `null`), `nudge(entity, id?)` (a tenant-wide `entity.changed`; the entity must be `<the run's unit>:<name>`, else it throws) |
| `unit.ts` | the agents unit, `createKitAgentsUnit(agents, prompts, { sweepCron? })`: its crons (`runs/sweeps.ts` on `sweepCron`, default `DEFAULT_AGENT_SWEEP_CRON` = hourly `16 * * * *`, which both tomls must carry; `governance/audit-retention.ts` nightly), Home's agents section, one event subscriber per trigger, the suspension hook, the agents' prompts, and it CARRIES the directory. `agentDirectoryOf(units)` reads the directory back for kit code holding only a unit list (the Workflow body's default, a plugin context's `startAgentRun` / `startBoundAgent`); a list with no agents unit throws `AgentDirectoryMissingError` |
| `config.ts` | the config slice: run caps (`AGENT_RUN_MAX_TOKENS`, `AGENT_RUN_MAX_COST_USD`), `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`, `AGENT_INTERRUPT_TIMEOUT`, `AGENT_TRANSCRIPT_RETENTION_DAYS`, `AGENT_AUDIT_RETENTION_DAYS`, `AGENT_AUDIT_FULL_ARGS` |
| `schema.ts` · `relations.ts` · `supplements.ts` | the schema slice; the relation parts the app's `relations()` spreads; SQL the table files cannot declare (today the foreign key from kit-ai's `ai_usage.agent_run_id` to `agent_runs.id`, since kit-ai may not import this package's table), which `db:migrate` applies on every run because the slice exports it |
| `interrupts/asks.ts` | a person's side of the asks: `answerInterrupt(deps, { runId, interruptId, status, payload })` in eight steps (a visible run → the ask → `canAnswerAsk` / `canAnswerRun`, else 403 → `validateAnswer`, else 400 → a compare-and-set, else 409 → an `interrupt.resolved` row → resume only when nothing is pending → activity and nudges), `listInterruptInbox(scope, query)` → `{ items, total }` with `canAnswer` per item, `addressedToSql(scope)` (`&mine=true`). Steps 4–8 are `settleAnswer` in `runs/internal/unit-door.ts`, shared with a unit's own door (`RequestCtx.answerAgentRun`). Its own module because the run store imports `internal/hitl.ts` and `internal/interrupts.ts` |
| `interrupts/internal/interrupts.ts` | `requestInterrupt` (**create-or-read on `(run_id, key)`**), `resolveInterrupt` (**one** compare-and-set on `pending`; null means 409), `expireInterrupts`; both mark the ask's `agent_run_awaiting_input` notifications read (`ASK_NOTIFICATION_TYPE`, by `data.interruptId`) and, given `realtime`, nudge `notification.read`, so the bell never counts an ask that is over. `approvalsForRun` (settled asks by `toolCallId`; `expired` reads as a decline), `interruptExpiryFrom` (`AGENT_INTERRUPT_TIMEOUT`; unparseable means no deadline, never a failure). `reason` is written ONLY by `aguiReasonFor`; `responseSchema` is DERIVED from `interruptPayloadSchema(spec)`, never hand-written. `validateAnswer(spec, status, raw)` checks a person's answer (400 `Invalid answer`; an `editedInput` is re-checked against the tool's stored schema by `checkEditedToolInput`, 400 `Invalid edited tool input`) |
| `interrupts/internal/hitl.ts` | ask timing and routing: `askTiming(cfg, meta.hitl)` → `{ expiresAt, remindAt }` (the timeout capped at `AGENT_INTERRUPT_TIMEOUT`; no reminder at or after the deadline); `notifyApprovers` (`{ reminder }`) over `recipientsFor`: the assignees (users, and `group_members` of `groupIds`, filtered to tenant members), else the `approvers` rule, **never nobody while the tenant has an admin**; `canAnswerAsk` (an assigned ask: an assignee or admin-level, else the `fallback`, `canAnswerRun`); `assignedToSql` / `runAssignedTo` (the inbox and read visibility); `claimReminder` (a compare-and-set on `reminded_at`); `TIMEOUT_REJECTION_NOTE` |
| `budgets/internal/meter.ts` | the run's meter. `createRunMeter` starts from `runTreeSpend`; `check()` before each call (`meta.budget` over `AGENT_RUN_MAX_TOKENS` / `AGENT_RUN_MAX_COST_USD`, then the agent's and the domain's daily caps when `RunBudget.agentDaily` / `domainDaily` are set (`chainRunBudget` adds them), then `AGENT_TENANT_DAILY_COST_USD` through `tenantAgentSpendToday`) throws `AgentBudgetExceededError` (never retried, so `failed`, with event `code: 'agent_budget_exceeded'`); `record()` writes one usage row with the run id and `deps.domain` (the run's unit), AWAITED. `meterChatClient(client, meter, { feature?, billedToPlatform? })` wraps the traced client OUTSIDE the trace (a refused call opens no span): it is `ctx.chat.client`, and `ctx.decide`'s chat fallback through `resolveDecisions`' `wrapChat`. `assertTenantDailyBudget` / `TenantBudgetExceededError` (429 `ai_budget_exceeded`) is the enqueue-time half; kit-ai's `BudgetExceededError(scope, key, used, max)` is the same 429 for any level, with `details: { scope, key, limit, spent, usedUsd, maxUsd }` |
| `budgets/budgets.ts` | budgets above the run. The chain, tightest first: run → agent → domain → tenant. Each level above the run has a CEILING from code or config (`meta.budget.dailyCostUsd` / `maxActiveRuns`, `defineDomain({ budget })`, `AGENT_TENANT_DAILY_COST_USD` / `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`), and a tenant admin may lower an agent's or a domain's with one `budget_overrides` row, never raise it. `resolveBudgetChain` reads the overrides for one (agent, domain) in one query; `assertChainCapacity` is the enqueue-time check; `chainRunBudget` hands the daily caps to the meter |
| `budgets/internal/run-spend.ts` | spend by run set, reading `agent_runs` here (never in kit-ai's usage module): `runTreeSpend` (a run and its descendants), `agentSpendToday` |
| `governance/audit.ts` | the audit record (`audit_events`): `auditedTools(tools, deps)` (a `tool.called` row BEFORE the handler runs, so a call whose row fails does not run, and its outcome after; wrapped once, so `ctx.tools` plus `ctx.admission` never record a call twice), `recordRunSettled` (inside `settle()`'s transaction), `recordDecision` (after the row, and again on every replay: a no-op by `dedupe_key`), `recordApprovals` (inside `resolveInterrupt` / `expireInterrupts`), `recordAudit` (admin changes, in the change's transaction), `exportAudit` (a keyset reader) and `exportAuditAs` (`GET /api/agents/audit/export`: `read ActivityEvent` on the tenant role (owner, admin, support, global admin; a unit's own admin is not enough), asserted when the export is ASKED for, so the 403 precedes the stream; it answers the run, bound to the tenant). Never `waitUntil`. The prune is `runPruneAuditEvents` in `governance/audit-retention.ts` |
| `governance/audit-retention.ts` | `runPruneAuditEvents`: the nightly retention of `audit_events` past `AGENT_AUDIT_RETENTION_DAYS`, one statement across every tenant; private, called only by the unit's cron |
| `governance/internal/loop-admission.ts` | the ONE construction of a judging `ToolLoopAdmission`: `runLoopAdmission(meta, tenantLimit, toolAudit, logger)` (`admitAgentTools` before the first turn, `tightenTools(auditedTools(…))` for the handlers) is `ctx.admission`; `admissionOutsideRuntime(ctx, agents)` is the same for an agent context the runtime did not build (kit-sdk's `agentCtx`): the run `ctx.runId` names in the tenant supplies the agent's `maxAutonomy`, its limit and the audit facts, else the strictest limit the organisation set anywhere and agent key `unknown`. Never an open admission |
| `governance/autonomy-limits.ts` | `autonomy_limits` (the table is kit-ai's `tool-loop/tables/`): an organisation lowering one agent's or one unit's tier (`approve` forces approval, `suggest` refuses the loop). `tenantAutonomyFor` is read by `executeRun` at every attempt. `setAutonomyLimitAs` / `removeAutonomyLimitAs` (behind `apps/web/src/api/routes/agents-autonomy.ts`) assert `manage Group` first, write the limit and its `autonomy.changed` audit row in one transaction, and the activity row (`autonomy_limit.set` / `.removed`) through the REQUIRED `defer` |
| `governance/inventory.ts` | the unit inventory (`tenantInventory` for `GET /api/agents/inventory`, `rocketflare agents inventory`, Settings → Domains → Agents and tools; the public functions come from the app's `apps/web/src/units/public-functions.json`, written by `node packages/kit-tools/bin/unit-doors.mjs`, which the route hands in as `publicFunctions`) and `governanceFindings`, the gate's warnings over it (`packages/kit-testkit/checks/config/tool-governance.test.ts`, and `pnpm plugin check` through `apps/web/scripts/tool-egress.ts`) |
| `evals/traces.ts` | reading the local trace store (`ai_spans`, which kit-core writes) for `GET /api/traces`: every query carries the tenant predicate first; `listTracesAs` / `getTraceAs` assert `read Trace` (owner, admin, support; never a member, since a span carries other people's prompts) |
| `evals/feedback.ts` | thumbs feedback on an assistant message or a run: the rater must be able to read what they rate (a foreign or unknown id is a 404); every vote also lands in the rated answer's trace as a `feedback` span |
| `evals/evals.ts` | promotion from real traffic: one assistant message or one run becomes a DRAFT eval case (`GET /api/evals/export`, read by `rocketflare evals promote`), with what the knowledge tools actually retrieved as its context and the observed answer as a starting point a person corrects |

**Why `evals/` lives here.** Traces, feedback and promotion all read runs and the conversations
around them, joining spans to runs, so they sit with the runs. They are one loop with the app's
`apps/evals`, which runs the suites the promoted cases feed (`docs/EVALS.md`).

**How `budgets/` differs from kit-ai's `spend/`.** `spend/` is the engine every model call uses:
the usage ledger, the neutral `BudgetExceededError` and the chat caps. `budgets/` is the levels only
agents have: the run's own meter, and the agent, domain and tenant caps above it, with the
overrides a tenant admin sets.

## Where a new thing goes

- **A new agent:** not here. An agent is the app's or a domain's: its key and schemas in the
  domain's contracts (the examples' in `packages/shared/src/ai/example-agents.ts`), its definition
  and prompt in `examples/<key>.ts` or the domain's `server/agents/`, typed from
  `@rocketflare/kit-agents/definition`, then an entry in the app's
  `apps/web/src/api/services/agents/registry.ts` (`CORE_AGENTS`, `AGENT_PROMPTS`) or the domain's
  unit. No migration. Writing its `run()`: `src/runtime/README.md`.
- **A new `ctx` primitive:** `runtime/`, wired into `AgentContext` in `definition.ts`.
- **A new way to read or act on runs:** `runs/`, as an entry point that asserts its own action and
  applies `runs/internal/visibility.ts`.
- **A new rule about asks:** `interrupts/`. **A new budget level or cap:** `budgets/`. **A new
  audit row or governance check:** `governance/`.
- **A new table:** the owning folder's `tables/`, re-exported from `schema.ts`; a tenant table calls
  `tenantIsolation()`.
- **A new cron:** on `unit.ts`, its body in the module of the concept it cleans (`runs/sweeps.ts` for runs, `governance/audit-retention.ts` for the audit record).

## Rules you must not break

- **Routes enqueue, never run:** never call an agent's `run()` from a route.
- **A service never imports the app's registry:** it takes `agents: AgentDirectory` (the entry type
  unless it calls `run`), and its caller passes it on: a deps-object `agents` (`enqueueRun`'s
  input, `RunStartDeps`, `RunSettleDeps`, `SpawnDeps`, `StartContext`, `InventoryOptions`,
  `executeRun`'s options), else an `agents` parameter right after `db` / `cfg`
  (`resolveBudgetChain(db, cfg, agents, …)`, `tenantAutonomyFor(db, agents, …)`, `runTimeline(db,
  cfg, agents, run)`). A test hands in the app's `agentDirectory` or a hand-built one
  (`createAgentDirectory`, `packages/kit-testkit/src/internal/agent-directory.ts`). Guarded by
  `packages/kit-agents/tests/config/agent-directory.test.ts`.
- **An access rule and its ability check live in the service**, never in the app's route
  (`src/runs/README.md`). Guarded by `packages/kit-agents/tests/api/agent-run-rules.test.ts`.
- **Claim is the row, not the queue; the three status lists diverge on purpose; exclusive is the
  partial unique index** (`src/runs/README.md`).
- **A step retry or a resume re-enters `run()` from the top:** side effects go through
  `ctx.once`, asks are keyed, the journal and the checkpoint resume a loop
  (`src/runtime/README.md`).
- **Usage is the meter's, never the agent's;** every model call is metered and traced by the
  runtime.
- **The audit record is written in the same transaction as what it records**, and a tool call
  whose audit row fails does not run.
- **Tenant isolation:** every query filters by the tenant from the run or the caller; every tenant
  table calls `tenantIsolation()`; a tool's scope is the run's requester's, built at execute time.

## Testing it

The package's tests live in it, under `tests/<project>/`, and run in the package projects
(`pkg-*`, the counterparts of `api`, `ui`, `config`) over the test kit's fixture app
(`packages/kit-testkit/kit-app/`), never over the checkout's app. A test reaches its own package by a
relative path (its private modules included), another kit package by name (a public or
`internal/` entry, never a relative path out), the test kit by `@rocketflare/kit-testkit/…`, and
the fixture app by `@kit-app/<module>` (never `@/…`). `devDependencies` names the kit packages the tests import beyond the
package's own dependencies. In the kit repository, kit-only
tests hold that list and the import rule. The API tests need the test database (`pnpm test` starts it).

`tests/api/` (runs, the Workflow body, interrupts, governance, budgets, the run
routes) and `tests/config/` (the agent keys' types, the tool-loop journal, recordings). The
example agents' own tests stay with the app's examples.

In the kit repository every package's tests run in `pnpm test` and the gate. In an app the
gate never runs them, an edited package's included: they ran when the kit released it
(`docs/CONCEPTS.md` §13.6). To run them in an app (after editing the package, or after an upgrade merged a release into the edit): `pnpm test --kit kit-agents api config packages/kit-agents/tests`
(`all` names every package).
`@rocketflare/kit-tools/gate/test-tiers` answers which packages run.

- All of them: `pnpm test api config packages/kit-agents/tests`.
- One file: `pnpm test api packages/kit-agents/tests/api/agent-run-rules.test.ts`.
- The package alone: `pnpm --filter @rocketflare/kit-agents typecheck`.
- An agent's code against its past runs, read-only: `pnpm web agent:replay <agent> --tenant <slug>`.
