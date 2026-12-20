# `@rocketflare/kit-testkit/conformance/platform/ai`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/conformance/platform/ai.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The CONFORMANCE suite for the platform's hosted models (`Platform.ai`, a `ModelRuntime`, kit-only).

**Constants:** [`describeAi`](#describeai)

**Interfaces:** [`AiImplementation`](#aiimplementation) · [`AiInstance`](#aiinstance) · [`ScriptedChatTurn`](#scriptedchatturn)

## AiImplementation

interface.

What a runtime hands the AI suite.

```ts
interface AiImplementation
```

- `readonly name: string` — The runtime's name, in the suite's title.
- `create(): AiInstance`

## AiInstance

interface.

A fresh model runtime and what the suite must observe and steer that `run` does not expose.

```ts
interface AiInstance
```

- `readonly runtime: ModelRuntime`
  - `run(model: string, inputs: Record<string, unknown>): Promise<unknown>`
- `script(turns: ScriptedChatTurn[]): void` — Script the chat model.
- `calls(): { model: string; inputs: Record<string, unknown> }[]` — Every `run` that reached the runtime, in call order.
- `fail(error: Error): void` — Every later `run` throws `error`, as the runtime raises a model's failure.

## describeAi

const.

```ts
const describeAi = conformance(…)
```

## ScriptedChatTurn

interface.

One answer of a scripted chat model.

```ts
interface ScriptedChatTurn
```

- `text?: string`
- `toolCalls?: { id?: string; name: string; input: unknown }[]`
- `usage?: { inputTokens: number; outputTokens: number }`
