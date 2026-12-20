# `@rocketflare/kit-testkit/fixtures/sse`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/sse.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Fake `text/event-stream` responses for the chat tests.

**Functions:** [`aguiRun`](#aguirun) · [`encodeSseFrame`](#encodesseframe) · [`hangingSseResponse`](#hangingsseresponse) · [`sseResponse`](#sseresponse) · [`streamResponse`](#streamresponse)

**Interfaces:** [`AguiRunOptions`](#aguirunoptions)

## aguiRun

function.

A whole chat turn as the server emits it, for a test that cares about the reply, not the wire.

```ts
function aguiRun(options: AguiRunOptions): KitAguiEvent[]
```

## AguiRunOptions

interface.

```ts
interface AguiRunOptions
```

- `conversationId: string`
- `userMessageId: string`
- `assistantMessageId: string`
- `text?: string[]`
- `tools?: { id: string; name: string; input?: unknown; result?: string; label?: string }[]` — Tool calls, in order, each rendered as START → ARGS → END → RESULT; a `label` (the tool's own, `Tool.label`) adds the `kit.tool.label` event after its START, as the server does.
- `usage?: { inputTokens: number; outputTokens: number }`
- `unterminated?: true` — Leave the run open (no `RUN_FINISHED`) — what a cancelled run looks like.

## encodeSseFrame

function.

```ts
function encodeSseFrame(event: KitAguiEvent): string
```

## hangingSseResponse

function.

A `Response` whose body NEVER closes until `abort()` is called — for the Stop button.

```ts
function hangingSseResponse(events: KitAguiEvent[])
```

## sseResponse

function.

One chunk per frame — the common case.

```ts
function sseResponse(events: KitAguiEvent[]): Response
```

## streamResponse

function.

A `Response` whose body streams the given text chunks in order.

```ts
function streamResponse(chunks: string[], init: ResponseInit = {}): Response
```
