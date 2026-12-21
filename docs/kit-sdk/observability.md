# `@rocketflare/kit-sdk/observability`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/observability.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Logging and tracing, as a plugin sees them.

**Functions:** [`traceChatClient`](#tracechatclient) · [`traceStep`](#tracestep) · [`tracingEnabled`](#tracingenabled) · [`withAgentTrace`](#withagenttrace)

**Constants:** [`noopTracer`](#nooptracer)

**Interfaces:** [`AgentTraceContext`](#agenttracecontext) · [`SpanParams`](#spanparams) · [`ToolCallParams`](#toolcallparams) · [`TraceHandle`](#tracehandle) · [`Tracer`](#tracer)

**Types:** [`SpanKind`](#spankind)

## AgentTraceContext

interface. Declared in `packages/kit-core/src/observability/internal/tracing.ts`.

```ts
interface AgentTraceContext extends Omit<TraceParams, 'name'>
```

- `tracer: Tracer`

## noopTracer

const. Declared in `packages/kit-core/src/observability/internal/tracer.ts`.

What a context carries when no sink is reachable (a unit test, a bare router).

```ts
const noopTracer: Tracer
```

## SpanKind

type. Declared in `packages/kit-core/src/observability/internal/tracer.ts`.

What a span IS — it picks the GenAI operation name and the backend's observation type.

```ts
type SpanKind = 'agent' | 'llm' | 'tool' | 'retrieval' | 'embedding' | 'job' | 'span'
```

## SpanParams

interface. Declared in `packages/kit-core/src/observability/internal/tracer.ts`.

```ts
interface SpanParams
```

- `name: string`
- `kind?: SpanKind`
- `input?: unknown`
- `output?: unknown`
- `startTime?: Date` — Defaults to now.
- `endTime?: Date` — Given → the span is recorded as already finished.
- `level?: 'DEFAULT' | 'ERROR'`
- `statusMessage?: string`
- `metadata?: Record<string, unknown>`
- `attributes?: SpanAttributes`
- `content?: false` — `false`.

## ToolCallParams

interface. Declared in `packages/kit-core/src/observability/internal/tracer.ts`.

```ts
interface ToolCallParams
```

- `name: string`
- `toolCallId?: string`
- `input?: unknown`
- `output?: unknown`
- `startTime: Date`
- `endTime: Date`
- `isError?: boolean`
- `statusMessage?: string`

## traceChatClient

function. Declared in `packages/kit-ai/src/models/internal/tracing.ts`.

Wrap a client so each call emits a `chat <model>` child of `trace`.

```ts
function traceChatClient( client: ChatClient, trace: TraceHandle, meta: TraceClientMeta, tracer?: Tracer ): ChatClient
```

## TraceHandle

interface. Declared in `packages/kit-core/src/observability/internal/tracer.ts`.

```ts
interface TraceHandle
```

- `readonly id: string` — The trace id (kept as `id` for callers that predate nesting).
- `readonly traceId: string`
- `readonly spanId: string`
- `span(params: SpanParams): TraceHandle` — A child span.
- `generation(params: GenerationParams): void` — A finished model call, as a `chat <model>` child.
- `toolCall(params: ToolCallParams): void` — A finished tool execution, as an `execute_tool <name>` child.
- `setAttributes(attributes: SpanAttributes): void`
- `end(result?: { output?: unknown; error?: unknown }): void` — Finish this span with its output (or error).

## Tracer

interface. Declared in `packages/kit-core/src/observability/internal/tracer.ts`.

```ts
interface Tracer
```

- `readonly enabled: boolean` — `true` when spans go somewhere — an OTLP backend, the local store, or both.
- `startTrace(params: TraceParams): TraceHandle`
- `flush(): Promise<void>` — Ship what is batched.

## traceStep

function. Declared in `packages/kit-core/src/observability/internal/context.ts`.

Run `fn` as a child span of the active one (and make it active for anything `fn` traces in turn).

```ts
async function traceStep<T>( params: StepParams, fn: () => Promise<T>, describe?: (result: T) => StepOutcome ): Promise<T>
```

## tracingEnabled

function.

`true` when this request/run is actually recording spans — cheap enough to branch on.

```ts
function tracingEnabled(tracer: Tracer): boolean
```

## withAgentTrace

function. Declared in `packages/kit-core/src/observability/internal/tracing.ts`.

Run `fn` inside one span named for `name` (`invoke_agent <name>` unless `spanName` overrides it), ACTIVE for everything `fn` does, so tools, retrieval and embeddings nest under it.

```ts
async function withAgentTrace<T>( name: string, ctx: AgentTraceContext, fn: (trace: TraceHandle) => Promise<T> ): Promise<T>
```
