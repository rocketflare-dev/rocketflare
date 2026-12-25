# `@rocketflare/kit-sdk/ui-chat`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ui-chat.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A chat about what a page shows, for a unit's or the app's own page.

**Functions:** [`ChatPanel`](#chatpanel) · [`useChatPanel`](#usechatpanel)

**Interfaces:** [`ChatPanelAsk`](#chatpanelask) · [`ChatPanelProps`](#chatpanelprops) · [`ChatToolFinished`](#chattoolfinished) · [`ChatTurnFinished`](#chatturnfinished)

**Types:** [`ChatState`](#chatstate)

## ChatPanel

function. Declared in `packages/kit-ui/src/components/chat/ChatPanel.tsx`.

```ts
function ChatPanel({ placement = 'inline', label = 'Ask AI', ...body }: ChatPanelProps)
```

## ChatPanelAsk

interface. Declared in `packages/kit-ui/src/hooks/useChatPanel.ts`.

What a page's button asks for as it opens the chat.

```ts
interface ChatPanelAsk
```

- `message: string` — The person's message, shown to them.
- `send?: boolean` — Send it at once, as theirs.
- `ref?: Ref` — The record it is about, as in the panel's `context.ref`.

## ChatPanelProps

interface. Declared in `packages/kit-ui/src/components/chat/ChatPanel.tsx`.

```ts
interface ChatPanelProps
```

- `context: ChatContextRef` — What the chat is about.
- `hint?: ChatContextHint` — What the person is looking at in it, sent with each message (a selected row).
- `placement?: 'inline' | 'side'`
- `label?: string` — The button's words, for `side`.
- `empty?: ReactNode` — Shown before the first message; a sentence about what can be asked, by default.
- `beforeSend?: () => void | Promise<void>` — Awaited before a message is sent and before an approval is (save what the page holds).
- `onToolFinished?: (event: ChatToolFinished) => void` — After each tool call.
- `onTurnFinished?: (event: ChatTurnFinished) => void` — Once for each message and each answered approval, whatever became of it.
- `onStateChange?: (state: ChatState) => void` — Where the chat stands.

## ChatState

type. Declared in `packages/kit-ui/src/components/chat/ChatThread.tsx`.

`idle` before anything was sent; `running` while the assistant works, `stopping` once Stop was pressed; `waiting` for the person to answer an approval card; then how the last reply ended.

```ts
type ChatState = | 'idle' | 'running' | 'stopping' | 'waiting' | 'finished' | 'stopped' | 'failed'
```

## ChatToolFinished

interface. Declared in `packages/kit-ui/src/hooks/useChat.ts`.

A tool call of a reply that ended (or one the person approved on its card).

```ts
interface ChatToolFinished
```

- `name: string` — The tool's name (`example_sales_set_stage`).
- `input: unknown` — What it was called with; undefined for an approved call the thread no longer holds.
- `result: unknown` — Its result, parsed when it is JSON; undefined for an approved call.
- `summary: string | null` — The result's own short line, when it has one.
- `isError: boolean`
- `changed: boolean` — It changed something, or may have.

## ChatTurnFinished

interface. Declared in `packages/kit-ui/src/hooks/useChat.ts`.

How a message or a continuation ended, told once for each, one that never went out included.

```ts
interface ChatTurnFinished
```

- `outcome: 'finished' | 'limit' | 'waiting' | 'stopped' | 'failed'` — `finished`; `limit` (the most steps one reply may take: the person may continue); `waiting` (for their answer to an approval card); `stopped` (by them, or because they left); `failed`.
- `settled: boolean` — False when the connection was lost and the server could not say the reply is over.
- `message?: string` — What went wrong, for `failed`.

## useChatPanel

function. Declared in `packages/kit-ui/src/hooks/useChatPanel.ts`.

The chat panel about `kind`, for the page it is on.

```ts
function useChatPanel(kind: string): { available: boolean isOpen: boolean busy: boolean open: (ask?: ChatPanelAsk) => void close: () => void }
```
