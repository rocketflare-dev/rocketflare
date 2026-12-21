# `@rocketflare/kit-sdk/chat`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/chat.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

`streamChat` — a scoped, streamed chat turn for a plugin route, in AG-UI.

**Functions:** [`customEventNameIssue`](#customeventnameissue) · [`streamChat`](#streamchat) · [`usageFeatureIssue`](#usagefeatureissue)

**Classes:** [`InvalidCustomEventError`](#invalidcustomeventerror)

**Interfaces:** [`StreamChatOptions`](#streamchatoptions) · [`StreamChatResult`](#streamchatresult) · [`StreamChatToolCtx`](#streamchattoolctx) · [`StreamChatTurn`](#streamchatturn)

**Types:** [`StreamChatEmit`](#streamchatemit)

## customEventNameIssue

function.

Why `name` is not a CUSTOM event `pluginId` may emit, or null when it may.

```ts
function customEventNameIssue(pluginId: string, name: string): string | null
```

## InvalidCustomEventError

class.

A CUSTOM name a plugin may not emit.

```ts
class InvalidCustomEventError extends Error
```

- `readonly code`
- `constructor(message: string)`

## streamChat

function.

Stream one chat turn for a plugin route, as AG-UI (SSE, or protobuf when the client's `Accept` negotiates it).

```ts
async function streamChat(c: AppContext, options: StreamChatOptions): Promise<Response>
```

## StreamChatEmit

type.

Emit one CUSTOM event named `<plugin id>.<what>`.

```ts
type StreamChatEmit = (name: string, value: unknown) => Promise<void>
```

## StreamChatOptions

interface.

```ts
interface StreamChatOptions
```

- `promptKey: string` — A key THIS plugin registered in `ServerPlugin.prompts`.
- `system?: string` — Per-request context appended AFTER the prompt (the volatile half of the system prompt, so the prompt itself stays cacheable) — the screen the person is on, say.
- `variables?: Record<string, string | undefined>` — `{{variables}}` for the prompt, over the defaults `appName`, `tenantName` and `userName`.
- `history?: readonly StreamChatTurn[]` — The conversation so far, oldest first.
- `message: string` — This turn's question.
- `tools?: (ctx: StreamChatToolCtx) => Tool[] | Promise<Tool[]>` — The plugin's own tools, built INSIDE the stream from the context it is handed (the stream's database client, the reader's scope and grants).
- `maxTurns?: number` — Model turns allowed; clamped to the interactive cap (`CHAT_MAX_TOOL_TURNS`, `AGENT_MAX_TURNS`).
- `feature: string` — The `ai_usage` label.
- `signal?: AbortSignal` — Aborts the turn as if the client went away (nothing more is emitted).
- `threadId?: string` — Echoed as `threadId` on `RUN_STARTED` / `RUN_FINISHED`; a fresh uuid when absent.
- `onFinish?: (result: StreamChatResult, ctx: { emit: StreamChatEmit }) => void | Promise<void>` — After the model's last turn, before `RUN_FINISHED`.

## StreamChatResult

interface.

What the turn produced, handed to `onFinish` and returned in `RUN_FINISHED.result`.

```ts
interface StreamChatResult
```

- `text: string` — The text the reader was shown, every turn's joined.
- `toolCalls: StreamingToolCall[]`
- `usage: TokenUsage`
- `stopReason: StopReason | 'max_turns'`
- `provider: string`
- `model: string`

## StreamChatToolCtx

interface.

What a plugin's tool builder is handed.

```ts
interface StreamChatToolCtx extends ToolCtx
```

- `emit: StreamChatEmit`

Inherited from [`ToolCtx`](ai-2.md#toolctx-1).

## StreamChatTurn

interface.

One prior turn of the plugin's own conversation, oldest first.

```ts
interface StreamChatTurn
```

- `role: 'user' | 'assistant'`
- `content: string`

## usageFeatureIssue

function.

Why `feature` is not a usage label `pluginId` may record under, or null when it may.

```ts
function usageFeatureIssue(pluginId: string, feature: string): string | null
```
