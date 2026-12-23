# `@rocketflare/kit-sdk/jobs`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/jobs.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Background work.

**Functions:** [`backgroundMethods`](#backgroundmethods) · [`cronCtx`](#cronctx) · [`jobCtx`](#jobctx) · [`perTenantTask`](#pertenanttask)

**Interfaces:** [`BackgroundMethods`](#backgroundmethods-1) · [`CronCtx`](#cronctx-1) · [`JobCtx`](#jobctx-1) · [`PerTenantTaskOptions`](#pertenanttaskoptions) · [`StartAgentRunInput`](#startagentruninput) · [`StartedAgentRun`](#startedagentrun) · [`TenantCronCtx`](#tenantcronctx)

**Types:** [`JobEnvelope`](#jobenvelope) · [`JobHandler`](#jobhandler) · [`JobInput`](#jobinput) · [`JobOf`](#jobof) · [`JobType`](#jobtype) · [`ScheduledTask`](#scheduledtask) · [`StartAgentRun`](#startagentrun)

## backgroundMethods

function.

Shared by `JobCtx`, `CronCtx`, `EmailCtx` and the public-mount context (`./public`).

```ts
function backgroundMethods(ctx: PluginContext): BackgroundMethods
```

## BackgroundMethods

interface.

What every background context can do, tenant supplied per call.

```ts
interface BackgroundMethods
```

- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Enqueue follow-on work.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>`
- `nudge(tenantId: string, entity: string, id?: string): Promise<void>` — Tell one organisation's open tabs that a family of rows moved.
- `durableObject<Id, Stub>( namespace: DurableObjectNamespaceLike<Id, Stub>, tenantId: string, key?: string ): Stub` — A per-tenant Durable Object stub, with the tenant prefix built here rather than by the caller.
- `features(tenantId: string): Promise<readonly string[]>` — The feature keys one organisation has — what `auth.features` is on a request, resolved here for a tenant named per call.
- `storage(): StorageService` — R2 (the `FILES` bucket), or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `readonly integrations: BackgroundIntegrations` — The integrations of the organisation each call names (`ctx.integrations.client({ tenantId, integration })`), as the context's own actor.
- `startAgentRun(input: StartAgentRunInput): Promise<StartedAgentRun>` — Start an agent run for one organisation and return its id — `POST /api/agents/runs` from a job, through the same `enqueueRun`.
- `emit: Emit` — Emit a declared plugin event for one organisation.

## cronCtx

function.

Adapt the core `TaskContext`.

```ts
function cronCtx(ctx: TaskContext): CronCtx
```

## CronCtx

interface.

One cron run.

```ts
interface CronCtx extends PluginContext, BackgroundMethods
```

- `readonly kind: 'cron'` — See `JobCtx.kind`.
- `waitUntil(promise: Promise<unknown>): void`

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`BackgroundMethods`](#backgroundmethods-1).

## jobCtx

function.

Adapt the core `JobContext`.

```ts
function jobCtx(ctx: JobContext): JobCtx
```

## JobCtx

interface.

One queue message.

```ts
interface JobCtx extends PluginContext, BackgroundMethods
```

- `readonly kind: 'job'` — Which background context this is.
- `readonly ai: JobAi` — One structured model call in the organisation it names, on this unit's own prompt, as the job's actor.

Inherited from [`PluginContext`](types.md#plugincontext).

Inherited from [`BackgroundMethods`](#backgroundmethods-1).

## JobEnvelope

type. Declared in `packages/kit-contracts/src/registry/jobs.ts`.

```ts
type JobEnvelope = JobEnvelopeFrom<RegisteredUnits>
```

## JobHandler

type. Declared in `packages/kit-core/src/jobs/internal/consumer.ts`.

```ts
type JobHandler<T extends JobType> = ( job: Extract<JobEnvelope, { type: T }>, ctx: JobContext ) => Promise<void>
```

## JobInput

type. Declared in `packages/kit-contracts/src/registry/jobs.ts`.

```ts
type JobInput = JobInputFrom<RegisteredUnits>
```

## JobOf

type. Declared in `packages/kit-contracts/src/registry/jobs.ts`.

```ts
type JobOf<T extends JobType> = Extract<JobEnvelope, { type: T }>
```

## JobType

type. Declared in `packages/kit-contracts/src/registry/jobs.ts`.

```ts
type JobType = JobEnvelope['type']
```

## perTenantTask

function.

A unit's cron task, run by the kit once per organisation — and never for a suspended one or one where the unit is turned off.

```ts
function perTenantTask( name: string, run: (ctx: TenantCronCtx) => Promise<void>, options: PerTenantTaskOptions = {} ): ScheduledTask
```

## PerTenantTaskOptions

interface.

`perTenantTask`'s options.

```ts
interface PerTenantTaskOptions
```

- `feature?: string` — A feature flag the task belongs to.

## ScheduledTask

type. Declared in `packages/kit-core/src/jobs/internal/scheduled.ts`.

A cron task.

```ts
type ScheduledTask = PerTenantScheduledTask | AllTenantsScheduledTask
```

## StartAgentRun

type. Declared in `packages/kit-sdk/src/agent-runs.ts`.

```ts
type StartAgentRun = (input: StartAgentRunInput) => Promise<StartedAgentRun>
```

## StartAgentRunInput

interface. Declared in `packages/kit-sdk/src/agent-runs.ts`.

```ts
interface StartAgentRunInput
```

- `agentKey: AgentKey` — A core agent's key or one an installed plugin declared in its `SharedPlugin.agentKeys`.
- `tenantId: string` — The organisation the run belongs to — from the job's payload, never ambient.
- `input: unknown` — Validated against the agent's `inputSchema` here, and again before `run()`.
- `idempotencyKey?: string` — At most one run EVER per (tenant, agent, key).
- `concurrencyKey?: string` — At most one ACTIVE run per (tenant, agent, key) — the exclusive slot, narrowed.
- `triggeredBy?: string | null` — The user the run is on behalf of — `agent_runs.requested_by_user_id`, and the requester whose CURRENT access the run's tools are scoped to.
- `subject?: RunSubject | null` — The record the run is about (`{ type: '<unit id>:<name>', id }`) — stored on the run, listed by (`?subjectType=&subjectId=`) and nudged on each state change to the people who may see the run.

## StartedAgentRun

interface. Declared in `packages/kit-sdk/src/agent-runs.ts`.

```ts
interface StartedAgentRun
```

- `runId: string`
- `status: AgentRunStatus` — `queued` for a new run; whatever the existing run's status is when `deduplicated`.
- `deduplicated: boolean` — The run already existed — the same `idempotencyKey`, or an active run holding the exclusive slot — and `runId` is THAT run.

## TenantCronCtx

interface.

One organisation's turn of a `perTenantTask`.

```ts
interface TenantCronCtx extends CronCtx
```

- `readonly tenantId: string` — Never a suspended organisation, nor one where this unit is turned off.

Inherited from [`CronCtx`](#cronctx-1).
