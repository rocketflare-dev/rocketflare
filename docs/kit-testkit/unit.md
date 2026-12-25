# `@rocketflare/kit-testkit/unit`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/unit.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`@testkit/unit` — builders for the plugin context family.

**Functions:** [`buildAgentTools`](#buildagenttools) · [`expectOwnContributions`](#expectowncontributions) · [`isOwnContribution`](#isowncontribution) · [`makeAgentToolContext`](#makeagenttoolcontext) · [`makeCronCtx`](#makecronctx) · [`makeEmailCtx`](#makeemailctx) · [`makeJobCtx`](#makejobctx) · [`makeRequestCtx`](unit-2.md#makerequestctx) · [`makeToolCtx`](unit-2.md#maketoolctx) · [`makeWorkflowCtx`](unit-2.md#makeworkflowctx) · [`ownContributions`](unit-2.md#owncontributions) · [`testContracts`](unit-2.md#testcontracts)

**Classes:** [`MemoryInboundEmail`](unit-2.md#memoryinboundemail) · [`MemoryLocks`](unit-2.md#memorylocks) · [`MemoryPublicSiteSwitches`](unit-2.md#memorypublicsiteswitches) · [`MemoryRateLimiter`](unit-2.md#memoryratelimiter) · [`MemoryStorage`](unit-2.md#memorystorage) · [`RecordingConverter`](unit-2.md#recordingconverter) · [`RecordingJobsQueue`](unit-2.md#recordingjobsqueue) · [`RecordingMailer`](unit-2.md#recordingmailer) · [`RecordingModelRuntime`](unit-2.md#recordingmodelruntime) · [`RecordingRealtimeHub`](unit-2.md#recordingrealtimehub) · [`RecordingRunEngine`](unit-2.md#recordingrunengine)

**Interfaces:** [`AgentToolContextOptions`](#agenttoolcontextoptions) · [`BackgroundCtxOptions`](#backgroundctxoptions) · [`CronCtxOptions`](#cronctxoptions) · [`InboundEmailInit`](#inboundemailinit) · [`RecordedAgentRun`](unit-2.md#recordedagentrun) · [`RecordedJob`](unit-2.md#recordedjob) · [`RecordsAgentRuns`](unit-2.md#recordsagentruns) · [`RequestCtxOptions`](unit-2.md#requestctxoptions) · [`ToolCtxOptions`](unit-2.md#toolctxoptions) · [`WorkflowCtxOptions`](unit-2.md#workflowctxoptions)

**Types:** [`FakeCronCtx`](#fakecronctx) · [`FakeEmailCtx`](#fakeemailctx) · [`FakeJobCtx`](#fakejobctx) · [`FakeRequestCtx`](#fakerequestctx) · [`FakeWorkflowCtx`](#fakeworkflowctx) · [`RecordedSend`](unit-2.md#recordedsend)

## AgentToolContextOptions

interface.

```ts
interface AgentToolContextOptions extends ToolCtxOptions
```

- `overrides?: Partial<AgentToolContext>` — Any field of the context over the one built from the options above.

Inherited from [`ToolCtxOptions`](unit-2.md#toolctxoptions).

## BackgroundCtxOptions

interface.

What every background builder accepts beyond the base.

```ts
interface BackgroundCtxOptions extends BaseOptions, UnitOption
```

- `startAgentRun?: StartAgentRun` — Replace the run starter.

Inherited from `BaseOptions` (`packages/kit-testkit/src/unit.ts`):

- `db: Database` — From `setupTestDatabase()` — see the file header.
- `env?: TestEnv` — Defaults to a fresh `createTestEnv()`.
- `config?: AppConfig`
- `logger?: PluginLogger`
- `actor?: Actor` — Who the context acts for (`ctx.actor`), when the default is not the one the test wants.
- `tracer?: Tracer` — The invocation's tracer — what `ctx.ai.structured` opens its spans on.
  - `readonly enabled: boolean` — `true` when spans go somewhere — an OTLP backend, the local store, or both.
  - `startTrace(params: TraceParams): TraceHandle`
  - `flush(): Promise<void>` — Ship what is batched.

Inherited from `UnitOption` (`packages/kit-testkit/src/unit.ts`):

- `unit?: string` — The unit doing the work — a plugin's id, a domain's — whose system actor the context carries when it names no person.

## buildAgentTools

function. Declared in `packages/kit-ai/src/knowledge/tools/index.ts`.

Every built-in tool a run gets on `ctx.tools`, in the order an agent normally needs them — followed by whatever the installed plugins add, which is how a plugin makes its own data answerable without every agent importing it.

```ts
async function buildAgentTools(ctx: AgentToolContext): Promise<Tool[]>
```

## CronCtxOptions

interface.

```ts
interface CronCtxOptions extends BackgroundCtxOptions
```

- `waitUntil?: (promise: Promise<unknown>) => void` — Defaults to collecting; a cron invocation genuinely has a `waitUntil`, unlike a queue one.

Inherited from [`BackgroundCtxOptions`](#backgroundctxoptions).

## expectOwnContributions

function.

Throws unless this plugin's own contributions to `items` are EXACTLY `expected` (any order) — a missing one and a stray one of its own both fail, naming the key.

```ts
function expectOwnContributions<T>( pluginId: string, items: Iterable<T>, expected: readonly string[], keyOf: (item: T) => string = contributionKey ): void
```

## FakeCronCtx

type.

```ts
type FakeCronCtx = CronCtx & RecordsAgentRuns
```

Members of `CronCtx` (`packages/kit-sdk/src/jobs.ts`):

- `readonly kind: 'cron'` — See `JobCtx.kind`.
- `waitUntil(promise: Promise<unknown>): void`

Inherited from `PluginContext` (`packages/kit-sdk/src/types.ts`):

- `db: Database` — The drizzle handle for THIS unit of work, and never a value to store.
- `config: PluginConfig` — Validated config, including whatever this plugin's `SharedPlugin.config` added to the schema.
- `logger: PluginLogger`
- `env: PluginBindings` — The Worker bindings.
- `platform: PluginPlatform` — The host's runtime capabilities (`src/platform/types.ts`).
- `units: PluginUnits` — The app's units — the kit's own, the installed plugins and the app's domains — as the invocation that built this context was handed them (`kit.units`).
- `contracts: KitContracts` — The app's contracts object (`kit.contracts`), handed in beside `units`.
- `actor: Actor` — Who this invocation acts for (`Actor`).

Inherited from `BackgroundMethods` (`packages/kit-sdk/src/jobs.ts`):

- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Enqueue follow-on work.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>`
- `nudge(tenantId: string, entity: string, id?: string): Promise<void>` — Tell one organisation's open tabs that a family of rows moved.
- `durableObject<Id, Stub>( namespace: DurableObjectNamespaceLike<Id, Stub>, tenantId: string, key?: string ): Stub` — A per-tenant Durable Object stub, with the tenant prefix built here rather than by the caller.
- `features(tenantId: string): Promise<readonly string[]>` — The feature keys one organisation has — what `auth.features` is on a request, resolved here for a tenant named per call.
- `storage(): StorageService` — R2 (the `FILES` bucket), or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `readonly integrations: BackgroundIntegrations` — The integrations of the organisation each call names (`ctx.integrations.client({ tenantId, integration })`), as the context's own actor.
  - `client(target: IntegrationTarget & { tenantId: string }): Promise<IntegrationClient>`
  - `resolveConnection(target: IntegrationTarget & { tenantId: string }): Promise<Resolution>`
  - `mcp(target: string, options: { tenantId: string }): IntegrationMcp`
- `startAgentRun(input: StartAgentRunInput): Promise<StartedAgentRun>` — Start an agent run for one organisation and return its id — `POST /api/agents/runs` from a job, through the same `enqueueRun`.
- `emit: Emit` — Emit a declared plugin event for one organisation.

Members of [`RecordsAgentRuns`](unit-2.md#recordsagentruns).

## FakeEmailCtx

type.

```ts
type FakeEmailCtx = EmailCtx & RecordsAgentRuns
```

Members of `EmailCtx` (`packages/kit-sdk/src/email.ts`):

- `waitUntil(promise: Promise<unknown>): void`

Inherited from `PluginContext` (`packages/kit-sdk/src/types.ts`):

- `db: Database` — The drizzle handle for THIS unit of work, and never a value to store.
- `config: PluginConfig` — Validated config, including whatever this plugin's `SharedPlugin.config` added to the schema.
- `logger: PluginLogger`
- `env: PluginBindings` — The Worker bindings.
- `platform: PluginPlatform` — The host's runtime capabilities (`src/platform/types.ts`).
- `units: PluginUnits` — The app's units — the kit's own, the installed plugins and the app's domains — as the invocation that built this context was handed them (`kit.units`).
- `contracts: KitContracts` — The app's contracts object (`kit.contracts`), handed in beside `units`.
- `actor: Actor` — Who this invocation acts for (`Actor`).

Inherited from `BackgroundMethods` (`packages/kit-sdk/src/jobs.ts`):

- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Enqueue follow-on work.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>`
- `nudge(tenantId: string, entity: string, id?: string): Promise<void>` — Tell one organisation's open tabs that a family of rows moved.
- `durableObject<Id, Stub>( namespace: DurableObjectNamespaceLike<Id, Stub>, tenantId: string, key?: string ): Stub` — A per-tenant Durable Object stub, with the tenant prefix built here rather than by the caller.
- `features(tenantId: string): Promise<readonly string[]>` — The feature keys one organisation has — what `auth.features` is on a request, resolved here for a tenant named per call.
- `storage(): StorageService` — R2 (the `FILES` bucket), or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `readonly integrations: BackgroundIntegrations` — The integrations of the organisation each call names (`ctx.integrations.client({ tenantId, integration })`), as the context's own actor.
  - `client(target: IntegrationTarget & { tenantId: string }): Promise<IntegrationClient>`
  - `resolveConnection(target: IntegrationTarget & { tenantId: string }): Promise<Resolution>`
  - `mcp(target: string, options: { tenantId: string }): IntegrationMcp`
- `startAgentRun(input: StartAgentRunInput): Promise<StartedAgentRun>` — Start an agent run for one organisation and return its id — `POST /api/agents/runs` from a job, through the same `enqueueRun`.
- `emit: Emit` — Emit a declared plugin event for one organisation.

Members of [`RecordsAgentRuns`](unit-2.md#recordsagentruns).

## FakeJobCtx

type.

```ts
type FakeJobCtx = JobCtx & RecordsAgentRuns
```

Members of `JobCtx` (`packages/kit-sdk/src/jobs.ts`):

- `readonly kind: 'job'` — Which background context this is.
- `readonly ai: JobAi` — One structured model call in the organisation it names, on this unit's own prompt, as the job's actor.
  - `structured<S extends ZodType>( options: StructuredCallOptions<S> & { tenantId: string } ): Promise<z.infer<S>>` — As `UnitAi.structured`, in `tenantId` — which a job acting for a person must share with them.

Inherited from `PluginContext` (`packages/kit-sdk/src/types.ts`):

- `db: Database` — The drizzle handle for THIS unit of work, and never a value to store.
- `config: PluginConfig` — Validated config, including whatever this plugin's `SharedPlugin.config` added to the schema.
- `logger: PluginLogger`
- `env: PluginBindings` — The Worker bindings.
- `platform: PluginPlatform` — The host's runtime capabilities (`src/platform/types.ts`).
- `units: PluginUnits` — The app's units — the kit's own, the installed plugins and the app's domains — as the invocation that built this context was handed them (`kit.units`).
- `contracts: KitContracts` — The app's contracts object (`kit.contracts`), handed in beside `units`.
- `actor: Actor` — Who this invocation acts for (`Actor`).

Inherited from `BackgroundMethods` (`packages/kit-sdk/src/jobs.ts`):

- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Enqueue follow-on work.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>`
- `nudge(tenantId: string, entity: string, id?: string): Promise<void>` — Tell one organisation's open tabs that a family of rows moved.
- `durableObject<Id, Stub>( namespace: DurableObjectNamespaceLike<Id, Stub>, tenantId: string, key?: string ): Stub` — A per-tenant Durable Object stub, with the tenant prefix built here rather than by the caller.
- `features(tenantId: string): Promise<readonly string[]>` — The feature keys one organisation has — what `auth.features` is on a request, resolved here for a tenant named per call.
- `storage(): StorageService` — R2 (the `FILES` bucket), or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `readonly integrations: BackgroundIntegrations` — The integrations of the organisation each call names (`ctx.integrations.client({ tenantId, integration })`), as the context's own actor.
  - `client(target: IntegrationTarget & { tenantId: string }): Promise<IntegrationClient>`
  - `resolveConnection(target: IntegrationTarget & { tenantId: string }): Promise<Resolution>`
  - `mcp(target: string, options: { tenantId: string }): IntegrationMcp`
- `startAgentRun(input: StartAgentRunInput): Promise<StartedAgentRun>` — Start an agent run for one organisation and return its id — `POST /api/agents/runs` from a job, through the same `enqueueRun`.
- `emit: Emit` — Emit a declared plugin event for one organisation.

Members of [`RecordsAgentRuns`](unit-2.md#recordsagentruns).

## FakeRequestCtx

type.

What a fake request context carries beyond the real one.

```ts
type FakeRequestCtx = RequestCtx & RecordsAgentRuns & { readonly deferred: ReadonlyArray<() => Promise<unknown>> /** Whether `ctx.embeddable(...)` let the response be framed — there is no response to read. */ readonly framed: boolean /** Run everything deferred so far, swallowing failures exactly as `defer` does. */ settle(): Promise<void> }
```

Members of `RequestCtx` (`packages/kit-sdk/src/http.ts`):

- `uuid(name: string): string` — A `:id`-style parameter that must be a UUID.
- `valid<T>(target: 'json' | 'query' | 'param' | 'form' | 'header' | 'cookie'): T` — The value `validate('json' | 'query' | 'param', schema)` already parsed.
- `embeddable(contentType: string): boolean` — Let a same-origin page FRAME this one response (`X-Frame-Options: SAMEORIGIN` + CSP `frame-ancestors 'self'` instead of `DENY` + `'none'`) — the opt-in `/api/files/:id` uses for the document viewer's PDF embed.
- `detached(): DetachedCtx` — A snapshot of this context that outlives the handler.

Inherited from `PersonCtx` (`packages/kit-sdk/src/person.ts`):

- `readonly scope: AccessScope` — Tenant-wide visibility scope — hand it to a predicate, never to a query as a tenant id.
  - `tenantId: string`
  - `userId: string | null`
  - `groupIds: string[]`
  - `bypass: boolean` — Admin-level readers see every row in the tenant.
  - `domains?: readonly string[]` — The units whose COLLECTIONS this reader may read (`documents.domain` other than `core`).
- `readonly groups: readonly GroupRef[]` — The reader's groups in this organisation, each with the name of the TYPE it belongs to.
- `readonly visibility: RequestVisibility` — Read and write who may see one of this plugin's own rows — see `RequestVisibility`.
  - `resolve( input: { visibility?: ResourceVisibility; groupIds?: readonly string[] } | undefined ): Promise<SetResourceGroupsInput>` — Validate what a CLIENT asked for, against the caller's own groups.
  - `set(kind: string, resourceId: string, input: SetResourceGroupsInput): Promise<string[]>` — Write the row's `visibility` and replace its grants, in ONE transaction, through the registry entry this `kind` names.
  - `grantsFor(kind: string, resourceIds: readonly string[]): Promise<Map<string, GroupRef[]>>` — Which groups each of these rows is shared with, in ONE query — so a badge strip on a list costs one extra round trip rather than one per row.
- `guard(action: Actions, subject: Subjects): void` — 403 unless this role may `action` the `subject`.
- `can(action: Actions, subject: Subjects): boolean` — The same question without throwing — for branching, e.g. "may they also see the archived ones".
- `hasFeature(name: string): boolean` — `true` when this deployment ships the feature AND this organisation has it.
- `page<T>( items: T[], total: number, query: PaginationQuery ): { items: T[]; pagination: PaginationMeta }` — `{ items, pagination }` — the one list shape every consumer parses.
- `defer(fn: () => Promise<unknown>): void` — Run something that may outlive the response (an email, an audit write, a nudge).
- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>` — Hand work to `JOBS_QUEUE`.
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>` — `enqueue` for several jobs in one send.
- `nudge(entity: string, id?: string): void` — Tell this organisation's open tabs that a family of rows moved.
- `storage(): StorageService` — R2, or a 503 `storage_not_configured` — loud, because a silently absent bucket loses bytes.
- `emit: TenantEmit` — Emit a declared plugin event in THIS organisation.
- `durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, key?: string): Stub` — A per-tenant Durable Object stub.
- `startAgentRun( input: Omit<StartAgentRunInput, 'tenantId' | 'triggeredBy'> ): Promise<StartedAgentRun>` — Start an agent run AS the signed-in person, in this organisation.
- `answerAgentRun( runId: string, answer: { interruptId: string; status: 'resolved' | 'cancelled'; payload?: unknown } ): Promise<AgentRunInterrupt>` — Answer an ask on a run of THIS unit's own agent, as the signed-in person.
- `cancelAgentRun(runId: string): Promise<AgentRun>` — Cancel a run of THIS unit's own agent, as the signed-in person, under the unit's own route guard, as `answerAgentRun`.
- `settleAgentRun(runId: string): Promise<AgentRunStatus>` — Settle one of this organisation's runs against the run engine now (`settleAgentRun` in `./agent-runs`, which says what settles).
- `readonly ai: UnitAi` — One structured model call in this organisation, on this unit's own prompt, as the signed-in person.
  - `structured<S extends ZodType>(options: StructuredCallOptions<S>): Promise<z.infer<S>>` — One structured model call, parsed by `schema` (`z.infer<S>`), in THIS context's organisation.
- `notFound(message?: string, code?: string): never` — Throw a 404 in the error envelope.
- `badRequest(message?: string, code?: string, details?: unknown): never` — Throw a 400 in the error envelope, `details` carried as is.
- `forbidden(message?: string, code?: string): never` — Throw a 403 in the error envelope.
- `unauthorized(message?: string): never` — Throw a 401 in the error envelope.
- `conflict(message?: string, code?: string, details?: unknown): never` — Throw a 409 in the error envelope, `details` carried as is.
- `unavailable(message?: string, code?: string): never` — Throw a 503 in the error envelope.
- `readonly realtime: Realtime` — The realtime handle, for a plugin service that takes `realtime?` the way core services do.
  - `defer: Defer`
  - `hub: RealtimeHub | null`
  - `announceNotifications?: AnnounceNotifications` — Tell the units that subscribe to `kit.notification.created` about new rows, committed ones only (`notificationAnnouncer`, `events/internal/notification-events.ts`).

Inherited from `PluginContext` (`packages/kit-sdk/src/types.ts`):

- `db: Database` — The drizzle handle for THIS unit of work, and never a value to store.
- `config: PluginConfig` — Validated config, including whatever this plugin's `SharedPlugin.config` added to the schema.
- `logger: PluginLogger`
- `env: PluginBindings` — The Worker bindings.
- `platform: PluginPlatform` — The host's runtime capabilities (`src/platform/types.ts`).
- `units: PluginUnits` — The app's units — the kit's own, the installed plugins and the app's domains — as the invocation that built this context was handed them (`kit.units`).
- `contracts: KitContracts` — The app's contracts object (`kit.contracts`), handed in beside `units`.
- `actor: Actor` — Who this invocation acts for (`Actor`).

Inherited from `PluginAuth` (`packages/kit-sdk/src/auth.ts`):

- `user: User`
- `userId: string`
- `apiKeyId: string | null` — The API key that authenticated this request (its `api_keys.id`), or `null` for anything else.
- `tenantId: string` — The active organisation — the ONLY tenant id a query may filter by.
- `role: MembershipRole | null` — The TENANT role.
- `isAdmin: boolean` — Admin-level in the TENANT.
- `unitRole: MembershipRole | null` — The role inside the unit whose mount is answering — `role`, raised by a domain grant when one of the person's groups holds a higher one in this unit.
- `isUnitAdmin: boolean` — Admin-level inside this unit (`seesAllRows(auth, unitId)`).
- `isOwner: boolean`
- `isGlobalAdmin: boolean`
- `features: readonly string[]` — Flags on for this organisation.

Members of [`RecordsAgentRuns`](unit-2.md#recordsagentruns).

Also:

- `readonly deferred: ReadonlyArray<() => Promise<unknown>>`
- `readonly framed: boolean` — Whether `ctx.embeddable(...)` let the response be framed — there is no response to read.
- `settle(): Promise<void>` — Run everything deferred so far, swallowing failures exactly as `defer` does.

## FakeWorkflowCtx

type.

The fake step recorder, so a test can assert the NAMES a run asked for and their order.

```ts
type FakeWorkflowCtx = WorkflowCtx & { readonly recorded: ReturnType<typeof createFakeWorkflowStep> }
```

Members of `WorkflowCtx` (`packages/kit-sdk/src/workflow.ts`):

- `config: AppConfig`
- `env: PluginBindings`
- `logger: Logger`
- `platform: PluginPlatform` — The run's capabilities, built once for this `run()` and shared by its steps.
- `step<T>(name: string, options: StepOptions, fn: (ctx: StepCtx) => Promise<T>): Promise<T>` — Run one durable step.
- `step<T>(name: string, fn: (ctx: StepCtx) => Promise<T>): Promise<T>`
- `waitForEvent(name: string, options: { type: string; timeout?: Duration }): Promise<unknown>` — Park the instance until somebody sends this event, or the timeout expires.

Also:

- `readonly recorded: ReturnType<typeof createFakeWorkflowStep>`

## InboundEmailInit

interface. Declared in `packages/kit-core/src/testing/internal/email.ts`.

An inbound message as a test describes it.

```ts
interface InboundEmailInit
```

- `from: string` — The envelope sender.
- `to: string` — The envelope recipient.
- `raw: string` — The whole RFC 822 message.

## isOwnContribution

function.

Does `key` belong to plugin `pluginId` by the namespace rule (§16).

```ts
function isOwnContribution(pluginId: string, key: string): boolean
```

## makeAgentToolContext

function.

The context a unit's `tools(ctx)` builder (and the kit's `buildAgentTools`) is handed, before the `toolCtx` adapter.

```ts
function makeAgentToolContext(options: AgentToolContextOptions): AgentToolContext
```

## makeCronCtx

function.

```ts
function makeCronCtx(options: CronCtxOptions): FakeCronCtx
```

## makeEmailCtx

function.

One inbound message's context (`emailHandlers`), through the kit's own `emailCtx` adapter.

```ts
function makeEmailCtx(options: CronCtxOptions): FakeEmailCtx
```

## makeJobCtx

function.

One queue message's context, through the kit's own `jobCtx` adapter.

```ts
function makeJobCtx(options: BackgroundCtxOptions): FakeJobCtx
```
