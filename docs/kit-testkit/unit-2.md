# `@rocketflare/kit-testkit/unit`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/unit.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`@testkit/unit` — builders for the plugin context family.

The contents are in [`@rocketflare/kit-testkit/unit`](unit.md).

## makeRequestCtx

function.

A `RequestCtx` with no request behind it.

```ts
function makeRequestCtx(options: RequestCtxOptions): FakeRequestCtx
```

## makeToolCtx

function.

What `ServerPlugin.tools(ctx)` is handed, through the kit's own `toolCtx` adapter.

```ts
function makeToolCtx(options: ToolCtxOptions): ToolCtx
```

## makeWorkflowCtx

function.

A `WorkflowCtx` over a recording step.

```ts
function makeWorkflowCtx(options: WorkflowCtxOptions): FakeWorkflowCtx
```

## MemoryInboundEmail

class. Declared in `packages/kit-core/src/testing/internal/email.ts`.

```ts
class MemoryInboundEmail implements InboundEmail
```

- `readonly from: string`
- `readonly to: string`
- `readonly headers: Headers`
- `readonly raw: ReadableStream<Uint8Array>`
- `readonly rawSize: number`
- `rejected: string | null` — The reason given to `setReject`, or null while the message is not rejected.
- `readonly forwarded: { rcptTo: string; headers: Record<string, string> }[]` — Every `forward`, in order, its extra headers as a plain record.
- `constructor(init: InboundEmailInit)`
- `setReject(reason: string): void`
- `async forward(rcptTo: string, headers?: Headers): Promise<unknown>`

## MemoryLocks

class. Declared in `packages/kit-core/src/testing/internal/limits.ts`.

```ts
class MemoryLocks implements Locks
```

- `readonly held` — Every key held now, with the TTL it was taken for.
- `readonly acquired: { key: string; ttlSeconds: number }[]`
- `readonly released: string[]`
- `constructor(protected readonly now: () => number = Date.now)` — `now` is injectable so a test can move past a lock's TTL without fake timers.
- `async acquire(key: string, ttlSeconds: number): Promise<boolean>`
- `async release(key: string): Promise<void>`
- `holdLock(key: string, ttlSeconds = 600): void` — Somebody else holds `key` (a concurrent caller, or a crashed one whose TTL has not run out).

## MemoryPublicSiteSwitches

class. Declared in `packages/kit-core/src/testing/internal/public-site-switches.ts`.

```ts
class MemoryPublicSiteSwitches implements PublicSiteSwitches
```

- `readonly writes: { unitId: string; value: string }[]`
- `async read(unitId: string): Promise<string | null>`
- `async write(unitId: string, value: string): Promise<void>`

## MemoryRateLimiter

class. Declared in `packages/kit-core/src/testing/internal/limits.ts`.

```ts
class MemoryRateLimiter implements RateLimiter
```

- `readonly checks: { key: string; max: number; windowSeconds: number }[]`
- `constructor(private readonly now: () => number = Date.now)` — `now` is injectable so a test can move past a window without fake timers.
- `async check( key: string, options: { max: number; windowSeconds: number } ): Promise<RateLimitDecision>`

## MemoryStorage

class. Declared in `packages/kit-core/src/testing/internal/storage.ts`.

```ts
class MemoryStorage implements StorageService
```

- `readonly objects`
- `readonly presigned: { key: string; options: PresignPutOptions }[]`
- `presignPut?: (key: string, options: PresignPutOptions) => Promise<PresignedPut>`
- `constructor(options: { presign?: boolean } = {})`
- `async put( key: string, body: StorageBody, options: { contentType: string; metadata?: Record<string, string>; ifAbsent?: boolean } ): Promise<StoredObjectMeta>`
- `async get(key: string): Promise<StoredObject | null>`
- `async head(key: string): Promise<StoredObjectMeta | null>`
- `async delete(key: string): Promise<void>`
- `async deleteMany(keys: readonly string[]): Promise<void>`
- `async listPage( prefix: string, options: { cursor?: string; limit?: number } = {} ): Promise<StorageListPage>`
- `async list(prefix: string): Promise<StoredObjectMeta[]>`

## ownContributions

function.

The items of a SHARED list (a registry several plugins write to) that are this plugin's own.

```ts
function ownContributions<T>( pluginId: string, items: Iterable<T>, keyOf: (item: T) => string = contributionKey ): T[]
```

## RecordedAgentRun

interface.

One `ctx.startAgentRun` call, as a background builder recorded it.

```ts
interface RecordedAgentRun
```

- `input: StartAgentRunInput`
  - `agentKey: AgentKey` — A core agent's key or one an installed plugin declared in its `SharedPlugin.agentKeys`.
  - `tenantId: string` — The organisation the run belongs to — from the job's payload, never ambient.
  - `input: unknown` — Validated against the agent's `inputSchema` here, and again before `run()`.
  - `idempotencyKey?: string` — At most one run EVER per (tenant, agent, key).
  - `concurrencyKey?: string` — At most one ACTIVE run per (tenant, agent, key) — the exclusive slot, narrowed.
  - `triggeredBy?: string | null` — The user the run is on behalf of — `agent_runs.requested_by_user_id`, and the requester whose CURRENT access the run's tools are scoped to.
  - `subject?: RunSubject | null` — The record the run is about (`{ type: '<unit id>:<name>', id }`) — stored on the run, listed by (`?subjectType=&subjectId=`) and nudged on each state change to the people who may see the run.
- `result?: StartedAgentRun` — What the call answered; absent when it threw.
  - `runId: string`
  - `status: AgentRunStatus` — `queued` for a new run; whatever the existing run's status is when `deduplicated`.
  - `deduplicated: boolean` — The run already existed — the same `idempotencyKey`, or an active run holding the exclusive slot — and `runId` is THAT run.
- `error?: unknown` — What it threw (a 400, a 429, a 503); absent when it answered.

## RecordedJob

interface. Declared in `packages/kit-core/src/testing/internal/jobs-queue.ts`.

```ts
interface RecordedJob
```

- `body: JobEnvelope`
- `delaySeconds?: number`

## RecordedSend

type. Declared in `packages/kit-core/src/testing/internal/realtime-hub.ts`.

```ts
type RecordedSend = | { to: 'tenant'; tenantId: string; event: RealtimeEvent } | { to: 'user'; tenantId: string; userId: string; event: RealtimeEvent } | { to: 'users'; tenantId: string; userIds: string[]; event: RealtimeEvent }
```

## RecordingConverter

class. Declared in `packages/kit-core/src/testing/internal/models.ts`.

```ts
class RecordingConverter implements DocumentConverter
```

- `readonly conversions: { name: string; type: string; size: number }[]`
- `constructor(readonly contentTypes: ReadonlySet<string> = CONVERT_TYPES)`
- `answer: (document: MarkdownDocumentInput) => Promise<MarkdownConversion>`
- `async convert(document: MarkdownDocumentInput): Promise<MarkdownConversion>`

## RecordingJobsQueue

class. Declared in `packages/kit-testkit/src/fixtures/platform.ts`.

A recording producer that validates against the app's job contracts (read at the first send), or the contracts given.

```ts
class RecordingJobsQueue extends NeutralRecordingJobsQueue
```

- `constructor(contracts?: JobContracts)`

## RecordingMailer

class. Declared in `packages/kit-core/src/testing/internal/email.ts`.

A `Mailer` that keeps a copy of every message it accepted in `sent`, `bcc`, `replyTo` and `headers` included, answering ids `mail_1`, `mail_2`…; with `failWith` set, `send` rejects with it and keeps nothing.

```ts
class RecordingMailer implements Mailer
```

- `readonly provider`
- `readonly sent: OutgoingEmail[]`
- `failWith: Error | undefined`
- `async send(message: OutgoingEmail): Promise<{ id?: string }>`

## RecordingModelRuntime

class. Declared in `packages/kit-core/src/testing/internal/models.ts`.

```ts
class RecordingModelRuntime implements ModelRuntime
```

- `readonly runs: { model: string; inputs: Record<string, unknown> }[]`
- `respond: (model: string, inputs: Record<string, unknown>) => unknown` — Default answers by input shape.
- `async run(model: string, inputs: Record<string, unknown>): Promise<unknown>`
- `script(turns: ScriptedChatTurn[]): ScriptedChatCall[]` — Script the chat model.

## RecordingRealtimeHub

class. Declared in `packages/kit-core/src/testing/internal/realtime-hub.ts`.

```ts
class RecordingRealtimeHub implements RealtimeHub
```

- `readonly sends: RecordedSend[]`
- `readonly closes: SocketCloseTarget[]`
- `readonly accepted: { url: string; member: RealtimeMember }[]`
- `readonly connections: MemoryRealtimeConnection[]` — Every connection `accept` admitted, in order (closed ones included).
- `async toTenant(tenantId: string, event: RealtimeEvent): Promise<BroadcastResult>`
- `async toUser(tenantId: string, userId: string, event: RealtimeEvent): Promise<BroadcastResult>`
- `async toUsers( tenantId: string, userIds: string[], event: RealtimeEvent ): Promise<BroadcastResult>`
- `async closeSockets(target: SocketCloseTarget): Promise<void>`
- `async accept(request: Request, member: RealtimeMember): Promise<Response>`
- `connectionOf(response: Response): MemoryRealtimeConnection | null` — The connection an `accept` answered `response` for; `null` for any other response.
- `clear(): void`

## RecordingRunEngine

class. Declared in `packages/kit-core/src/testing/internal/runs.ts`.

A recording `RunEngine`.

```ts
class RecordingRunEngine implements RunEngine
```

- `readonly created: RecordedWorkflowInstance[]`
- `readonly statuses`
- `readonly terminated: string[]` — Instance ids a forced cancel terminated, in order.
- `readonly events: RecordedWorkflowEvent[]` — Every `sendEvent` that was delivered, in order.
- `readonly statusCalls: string[]` — Instance ids `status()` was asked about, in order — the spy for "reconcile ran exactly once".
- `notFoundOnSendEvent` — Make `sendEvent` fail the way a retention-expired or dev-restarted instance does.
- `defaultStatus: FakeInstanceStatus`
- `readonly batches: number[]` — The size of every `createBatch()` call that landed, in order.
- `failCreate: ((options: { id: string; params?: unknown }) => boolean) | null` — Fail one instance's creation — consulted by `create()` AND, for every member, by `createBatch()`, which then fails WHOLE like the platform's (one bad id, nothing created).
- `serve<Params>( body: (params: Params, step: Step, instanceId: string) => Promise<unknown>, stepOf: (invocation: RunInvocation) => Step = invocationStep ): this` — Make this a durable engine.
- `async settled(id: string): Promise<void>` — Resolves once a served instance has nothing in flight.
- `async evict(id: string): Promise<void>` — The runtime loses a served instance's invocation (an eviction, a crash, a deploy) and resumes it.
- `stepsRun(id: string): readonly string[]` — The step names a served instance ran (a replayed step is not run again), in order.
- `invocations(id: string): number` — How many times a served instance's body was invoked.
- `async create(options: { id?: string; params?: unknown } = {})`
- `async createBatch(batch: { id: string; params?: unknown }[])`
- `async get(id: string)`
- `setStatus(id: string, status: FakeInstanceStatus): void` — Make `status()` for `id` answer this (also makes `get(id)` resolve).
- `clear(): void`

## RecordsAgentRuns

interface.

What a fake background context carries beyond the real one.

```ts
interface RecordsAgentRuns
```

- `readonly startedRuns: readonly RecordedAgentRun[]`

## RequestCtxOptions

interface.

```ts
interface RequestCtxOptions extends BaseOptions
```

- `tenantId: string` — The active organisation — the only tenant id a query may filter by.
- `userId?: string`
- `apiKeyId?: string | null` — The API key the request came in on — `null` (the default) is a browser session.
- `user?: User` — A real row when the test has one; otherwise a plausible one is built from `userId`.
- `role?: RegisteredRole | null` — The membership role — ANY role the app registers (`RegisteredRole`: the kit's four and every role its `APP_ROLES` adds).
- `isGlobalAdmin?: boolean`
- `unitId?: string` — The unit whose route this is, and the person's roles raised by domain grants — what `ctx.unitRole` / `ctx.isUnitAdmin` and the unit's own `ctx.can` answer.
- `domainRoles?: DomainRoles`
- `features?: readonly string[]` — Flags ON for this organisation — what `ctx.hasFeature` reads, never the ability.
- `groupIds?: string[]` — Group memberships, for a visibility predicate.
- `groups?: readonly GroupRef[]` — The same memberships WITH their type names — what `ctx.groups` answers, and what anything narrowing or labelling by group TYPE needs.
- `valid?: Partial<Record<'json' | 'query' | 'param' | 'form' | 'header' | 'cookie', unknown>>` — What `ctx.valid('json' | 'query' | …)` answers — the values `validate()` would have parsed.
- `params?: Record<string, string>` — What `ctx.uuid(name)` answers.
- `startAgentRun?: StartAgentRun` — Replace the run starter.
- `settleAgentRun?: AgentRunSettler['settleAgentRun']` — Answer `ctx.settleAgentRun(runId)`.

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

## testContracts

function.

The app's contracts, as every context these builders make carries them (`ctx.contracts`).

```ts
function testContracts(): KitContracts
```

## ToolCtxOptions

interface.

```ts
interface ToolCtxOptions extends BaseOptions, UnitOption
```

- `tenantId: string`
- `userId?: string | null` — Who the run is FOR.
- `groupIds?: string[]`
- `bypass?: boolean` — Admin-level requesters are not narrowed by visibility.
- `role?: RegisteredRole | null` — The requester's role — any role the app registers.
- `can?: AgentToolContext['can']` — The requester's CASL grant, for a tool gated on one; wins over `role`.
- `maxDocumentChars?: number` — The CALLER's budget for one document window — an agent run's is far larger than a chat turn's.
- `requesterUrls?: readonly string[]` — The URLs the requester wrote (`ToolCtx.requesterUrls`), as strings; each is normalised the way the kit normalises them.
- `asPerson?: boolean | 'read-only'` — Give `ctx.asPerson()` somebody.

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

## WorkflowCtxOptions

interface.

```ts
interface WorkflowCtxOptions extends BaseOptions, UnitOption
```

- `events?: unknown[]` — Payloads for `waitForEvent`, in order.
- `onWait?: Parameters<typeof createFakeWorkflowStep>[0] extends infer O ? O extends { onWait?: infer F } ? F : never : never` — The test's stand-in for a person clicking Approve — it must flip the ROW before the wait resolves.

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
