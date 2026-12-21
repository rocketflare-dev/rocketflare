# `@rocketflare/kit-testkit/fixtures/ai`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/ai.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

AI test doubles.

**Functions:** [`aguiFrames`](#aguiframes) · [`aguiTypes`](#aguitypes) · [`customEvent`](#customevent) · [`customEvents`](#customevents) · [`scriptChatClient`](#scriptchatclient) · [`scriptDecisions`](#scriptdecisions) · [`scriptPlatformChat`](#scriptplatformchat) · [`seedChatTrace`](#seedchattrace) · [`splitSseFrames`](#splitsseframes) · [`sseResponse`](#sseresponse)

**Constants:** [`ADMIT_ALL`](#admit_all)

**Classes:** [`AiError`](#aierror) · [`FakeChatClient`](#fakechatclient)

**Interfaces:** [`FakeTurn`](#faketurn) · [`PlatformChatCall`](#platformchatcall) · [`PlatformChatTurn`](#platformchatturn)

**Types:** [`DecisionAnswers`](#decisionanswers) · [`DecisionRequest`](#decisionrequest) · [`FakeScript`](#fakescript)

## ADMIT_ALL

const.

For a test of the tool loop ITSELF, run outside an agent.

```ts
const ADMIT_ALL = new ToolLoopAdmission({ admit: () => {} })
```

## aguiFrames

function.

Parse an AG-UI SSE body into the typed events it carried.

```ts
async function aguiFrames(res: Response): Promise<KitAguiEvent[]>
```

## aguiTypes

function.

The event types of a run, in order — what a sequence assertion actually cares about.

```ts
function aguiTypes(events: KitAguiEvent[]): string[]
```

## AiError

class. Declared in `packages/kit-ai/src/models/internal/errors.ts`.

```ts
class AiError extends Error
```

- `constructor( public readonly code: AiErrorCode, public readonly provider: AiProvider, message: string, public readonly status?: number, options?: { cause?: unknown } )`

## customEvent

function.

The value of the LAST kit CUSTOM event with this name, or undefined.

```ts
function customEvent(events: KitAguiEvent[], name: KitCustomEventName): unknown
```

## customEvents

function.

The kit CUSTOM events of a run, `name` → `value`, in order.

```ts
function customEvents(events: KitAguiEvent[]): { name: string; value: unknown }[]
```

## DecisionAnswers

type. Declared in `packages/kit-contracts/src/ai/internal/decisions.ts`.

```ts
type DecisionAnswers = Record<string, DecisionAnswer>
```

## DecisionRequest

type. Declared in `packages/kit-contracts/src/ai/internal/decisions.ts`.

```ts
type DecisionRequest = z.infer<typeof decisionRequestSchema>
```

## FakeChatClient

class.

```ts
class FakeChatClient implements ChatClient
```

- `readonly calls: ChatParams[]`
- `constructor( private readonly script: FakeScript, readonly provider: AiProvider = 'anthropic' )`
- `async complete(params: ChatParams): Promise<ChatResult>`
- `async *stream(params: ChatParams): AsyncIterable<ChatDelta>`

## FakeScript

type.

```ts
type FakeScript = FakeTurn[] | ((params: ChatParams, index: number) => FakeTurn)
```

## FakeTurn

interface.

```ts
interface FakeTurn
```

- `text?: string`
- `toolUses?: Array<{ id?: string; name: string; input: unknown }>`
- `usage?: TokenUsage`
- `stopReason?: StopReason`
- `model?: string`
- `error?: Error` — Throw this instead of answering.

## PlatformChatCall

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

What the platform model was asked, one entry per chat call.

```ts
interface PlatformChatCall
```

- `model: string`
- `messages: unknown[]`
- `tools: unknown[]`

## PlatformChatTurn

interface. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

One model turn of scriptPlatformChat.

```ts
interface PlatformChatTurn
```

- `text?: string`
- `toolCalls?: Array<{ id?: string; name: string; input: unknown }>`
- `usage?: { inputTokens: number; outputTokens: number }`

## scriptChatClient

function.

Every chat model the code under test resolves (`resolveChat`: chat, agents, the decisions fallback's callers) is `client()` — a tenant's own key, model `fake-model`, read at each call, so a test swaps the client between steps.

```ts
function scriptChatClient(client: () => ChatClient | null): void
```

## scriptDecisions

function.

Every typed decision the code under test asks (`ctx.decide`, the decisions engine) is answered by `decide`, as the platform's decisions model (`jev-1.13.0`, 40 tokens in and 4 out per ask).

```ts
function scriptDecisions(decide: (request: DecisionRequest) => DecisionAnswers): void
```

## scriptPlatformChat

function. Declared in `packages/kit-platform-cloudflare/src/testing/internal/bindings.ts`.

Script the PLATFORM chat model — the `AI` binding's stub — so a request resolves a real chat client through the real seam (`resolveChat` → `platformChat` → the Workers AI adapter) and no module needs `vi.mock`.

```ts
function scriptPlatformChat( env: { AI?: unknown }, script: PlatformChatTurn[] | ((call: PlatformChatCall, index: number) => PlatformChatTurn) ): PlatformChatCall[]
```

## seedChatTrace

function.

A finished chat trace for one person in one organisation, stored as a request's is (its spans in `ai_spans`).

```ts
async function seedChatTrace( db: KitDatabase, env: TestEnv, trace: { tenantId: string; userId?: string; input?: string } ): Promise<string>
```

## splitSseFrames

function.

Every frame of an SSE body, split into its `event:` (if any), its `id:` (if any) and the joined `data:` lines.

```ts
function splitSseFrames( text: string ): { event: string | null; id: string | null; data: string; raw: string }[]
```

## sseResponse

function.

Build a `Response` whose body is `chunks` joined as an SSE stream — for fetch-injected clients.

```ts
function sseResponse(chunks: string[], init: ResponseInit = {}): Response
```
