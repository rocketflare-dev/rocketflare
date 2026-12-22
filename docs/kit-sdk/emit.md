# `@rocketflare/kit-sdk/emit`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/emit.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Plugin events.

**Functions:** [`eventCtx`](#eventctx) · [`eventEmitter`](#eventemitter) · [`tenantEmitter`](#tenantemitter)

**Interfaces:** [`AgentEventBinding`](#agenteventbinding) · [`AgentEventTrigger`](#agenteventtrigger) · [`DeliveredEvent`](#deliveredevent) · [`EmitInput`](#emitinput) · [`EmittedEvent`](#emittedevent) · [`EventContext`](#eventcontext) · [`EventCtx`](#eventctx-1) · [`EventHandler`](#eventhandler)

**Types:** [`Emit`](#emit) · [`EventName`](#eventname) · [`EventPayload`](#eventpayload) · [`TenantEmit`](#tenantemit) · [`TenantEmitInput`](#tenantemitinput)

## AgentEventBinding

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

An OPT-IN.

```ts
interface AgentEventBinding<E extends EventName = EventName, Input = unknown>
```

- `event: E`
- `input(payload: EventPayload<E>): Input`
- `actAs?(payload: EventPayload<E>): string | null` — As `AgentEventTrigger.actAs`.

## AgentEventTrigger

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

An AUTOMATIC agent start.

```ts
interface AgentEventTrigger<E extends EventName = EventName, Input = unknown>
```

- `event: E`
- `where?(payload: EventPayload<E>): boolean` — A pure filter over the payload; omitted = every event.
- `input(payload: EventPayload<E>): Input` — The agent's input, built from the payload.
- `subject?(payload: EventPayload<E>): RunSubject | null` — The record the started run is about, from the payload; `null` for none.
- `actAs?(payload: EventPayload<E>): string | null` — The person the run acts AS on integrations (`integration_act_as_consents`).

## DeliveredEvent

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

One recorded event, as a subscriber receives it.

```ts
interface DeliveredEvent<E extends EventName = EventName>
```

- `id: string` — The `plugin_events` row id — the key for anything a subscriber must do once per event.
- `name: E`
- `tenantId: string` — The organisation the event belongs to.
- `payload: EventPayload<E>`
- `occurredAt: Date`

## Emit

type. Declared in `packages/kit-core/src/events/internal/types.ts`.

A unit emits its own events only.

```ts
type Emit = <E extends PluginEventName>( event: E, input: EmitInput<E> ) => Promise<EmittedEvent>
```

## EmitInput

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

The background `emit`.

```ts
interface EmitInput<E extends EventName>
```

- `tenantId: string`
- `payload: EventPayload<E>` — Validated against the declaring plugin's schema (400 `validation_failed`).
- `idempotencyKey?: string` — At most one event per (tenant, name, key).

## EmittedEvent

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

What `ctx.emit` answers.

```ts
interface EmittedEvent
```

- `eventId: string`
- `deduplicated: boolean` — The same idempotency key was emitted before; `eventId` is THAT event and nothing new was queued.
- `deliveries: number` — Deliveries queued by this call — one per subscriber; 0 for a deduplicated emit.

## EventContext

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

What an event handler is given.

```ts
interface EventContext extends JobContext
```

- `event: DeliveredEvent`

Inherited from `JobContext` (`packages/kit-core/src/jobs/internal/consumer.ts`):

- `env: RegisteredBindings`
- `config: AppConfig`
- `logger: Logger`
- `db: DatabaseHandle['db']`
- `tracer?: Tracer` — This message's tracer — the `ai_spans` store on `db` plus the OTLP export when configured, flushed by the consumer after the handler, before `db` closes.
- `platform: Platform` — The batch's platform (`src/platform/types.ts`), built once per batch by the app's host.
  - `readonly jobs: Jobs | null` — The background-job producer.
  - `readonly storage: StorageService | null` — The default object store (uploads, avatars, documents).
  - `bucket(binding: string, s3Name?: string): StorageService | null` — Kit-only.
  - `readonly realtime: RealtimeHub | null` — Socket fan-out and the `/ws` upgrade.
  - `readonly runs: RunEngine | null` — Durable agent runs.
  - `readonly rateLimiter: RateLimiter | null` — Per-IP throttling; absent = no limit.
  - `readonly locks: Locks | null` — Per-operation mutex; absent = the operation simply runs.
  - `readonly publicSiteSwitches: PublicSiteSwitches | null` — Kit-only.
  - `readonly ai: ModelRuntime | null` — Kit-only.
  - `readonly converter: DocumentConverter | null` — Document → markdown; absent = only text-like uploads are indexable.
  - `readonly mailer: Mailer | null` — The runtime's own email sender; absent = Resend (or logging) only.
  - `readonly versionId: string | null` — Kit-only.
  - `readonly dispatch?: Dispatcher | null` — Kit-only.
  - `readonly telemetry?: Telemetry | null` — The APP's telemetry, not the runtime's.
- `units: readonly CoreUnit[]` — Every unit, the kit's own first (`kit.units`, the consumer's `deps.units`).
- `contracts: KitContracts` — The app's contracts (`kit.contracts`, the consumer's `deps.contracts`).
- `actor: Actor` — Who this job acts for, from its envelope's stamp (`jobs/internal/job-actor.ts`).

## eventCtx

function.

Adapt the host's `EventContext`.

```ts
function eventCtx(ctx: EventContext): EventCtx
```

## EventCtx

interface.

What an event handler works with, BOUND to the delivered event's tenant.

```ts
interface EventCtx extends PluginContext
```

- `readonly tenantId: string` — The event's organisation — the tenant predicate of every query the handler writes.
- `enqueue(input: JobInput, options?: { delaySeconds?: number }): Promise<JobEnvelope>`
- `enqueueMany(inputs: readonly JobInput[], options?: { delaySeconds?: number }): Promise<void>`
- `nudge(entity: string, id?: string): Promise<void>` — Nudge this organisation's open tabs.
- `emit: TenantEmit` — Emit a follow-on event in the same organisation.
- `features(): Promise<readonly string[]>` — The organisation's feature keys — skip the work when your flag is off for it.
- `storage(): StorageService` — R2; write under `tenants/<ctx.tenantId>/<plugin id>/…`.
- `durableObject<Id, Stub>(namespace: DurableObjectNamespaceLike<Id, Stub>, key?: string): Stub`
- `startAgentRun(input: Omit<StartAgentRunInput, 'tenantId'>): Promise<StartedAgentRun>` — `startAgentRun` in this organisation (the route's own gates; each refusal throws).
- `startBoundAgent(agentKey: AgentKey | string): Promise<StartedAgentRun>` — Start the agent a SUBJECT named for THIS event — the form block's "On submit, start" choice, read from the plugin's own stored, published configuration, never from the payload a visitor sent.
- `readonly ai: UnitAi` — One structured model call in the event's organisation, on this unit's own prompt, as the delivery's actor.
- `readonly integrations: ContextIntegrations` — The integrations this organisation has connected, as the delivery's own actor.

Inherited from [`PluginContext`](types.md#plugincontext).

## eventEmitter

function.

The background `emit` — the tenant named per call.

```ts
function eventEmitter({ db, logger, platform, units }: EmitterContext): Emit
```

## EventHandler

interface. Declared in `packages/kit-core/src/events/internal/types.ts`.

One subscription.

```ts
interface EventHandler<E extends EventName = EventName>
```

- `event: E`
- `name: string` — Unique within its plugin (or the app), `^[a-z][a-z0-9-]*$`.
- `handle(event: DeliveredEvent<E>, ctx: EventContext): Promise<void>`

## EventName

type. Declared in `packages/kit-core/src/events/internal/registry.ts`.

Every event name a unit may subscribe to.

```ts
type EventName = EventNameOf<InstalledShared | typeof KIT_EVENT_SOURCE>
```

## EventPayload

type. Declared in `packages/kit-core/src/events/internal/registry.ts`.

The parsed payload of event `E`, as its declaration's schema outputs it.

```ts
type EventPayload<E extends EventName> = EventPayloadOf< InstalledShared | typeof KIT_EVENT_SOURCE, E >
```

## TenantEmit

type. Declared in `packages/kit-core/src/events/internal/types.ts`.

```ts
type TenantEmit = <E extends PluginEventName>( event: E, input: TenantEmitInput<E> ) => Promise<EmittedEvent>
```

## TenantEmitInput

type. Declared in `packages/kit-core/src/events/internal/types.ts`.

The same input where the context is already bound to one tenant (a request, a run, a handler).

```ts
type TenantEmitInput<E extends EventName> = Omit<EmitInput<E>, 'tenantId'>
```

Members of [`EmitInput`](#emitinput), without `tenantId`.

## tenantEmitter

function.

The same, bound to one tenant — a request's, a run's, a delivered event's.

```ts
function tenantEmitter(ctx: EmitterContext, tenantId: string): TenantEmit
```
