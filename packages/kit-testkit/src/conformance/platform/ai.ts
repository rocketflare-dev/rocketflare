/**
 * The CONFORMANCE suite for the platform's hosted models (`Platform.ai`, a `ModelRuntime`,
 * kit-only): one body, run against every implementation a runtime hands in (`AiImplementation`) —
 * on Cloudflare the `AI` binding itself (here its fake, which stands in for Workers AI), and the
 * in-memory model runtime the test kit hands tests. It imports no runtime and no app.
 *
 * `run(model, inputs)` answers `unknown`, so the interface alone promises nothing a caller can
 * branch on. What callers rely on is that the answer has the shape the kit's Workers AI adapters
 * read (`packages/kit-ai/src/models/internal/client.ts`: chat and embeddings; `packages/kit-ai/src/models/internal/rerank.ts`), so the suite reads
 * every answer THROUGH those adapters, as chat, agents, ingest and search do. A fake that answers
 * a shape the adapters read differently from the real service is the drift this suite exists to
 * catch.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * - A1 PROMISED: `run` reaches the model named, with the inputs as given (nothing added, nothing
 *   dropped), once per call.
 * - A2 PROMISED: a chat model asked without `stream` answers what the adapter reads as the turn:
 *   the text, then each tool call with its id, name and parsed input, in order; `stopReason`
 *   `tool_use` with a call, else `end_turn`; the usage the model reported.
 * - A3 PROMISED: a chat model asked with `stream: true` answers a byte stream of SSE `data:`
 *   frames ending `data: [DONE]`, which the adapter reads as text
 *   deltas whose concatenation is the turn's text, then each tool call whole, then ONE usage delta
 *   (the final usage), then `end` with the same result A2's call answers.
 * - A4 PROMISED: an embeddings model (`{ text: [...] }`) answers one vector per text, in input
 *   order, each `EMBEDDING_DIM` finite numbers, not all zero; an empty list is never sent.
 * - A5 PROMISED: the reranker (`{ query, contexts }`) scores each context once by its index, scores
 *   in [0, 1] once the adapter has read them, best first; with `top_k` it answers at most that many,
 *   the best ones.
 * - A6 PROMISED: a failure of the model reaches the caller as the runtime raised it, so the adapter
 *   maps it: Workers AI's `3040` (out of capacity) is a retryable `rate_limit` (429), any other
 *   message a terminal error with no status.
 * - PROMISED, NOT CHECKED HERE: that the live service answers these shapes for the models the kit
 *   names (only a real call shows it: `pnpm eval`, a real run), and how many deltas a stream has.
 * - NOT PROMISED: what a vector is near, the scores beyond their order, how text is split across
 *   stream frames, which of Workers AI's two answer envelopes a model uses (legacy `{ response,
 *   tool_calls }` or OpenAI's `choices`; the adapter reads both), the model id answered back.
 * - NOT THE RUNTIME'S: what a caller sees with no runtime at all. The member is then `null`, the
 *   adapters refuse it (`AiError` `unavailable`) and the resolver falls through to the keyed
 *   providers and then 503 `ai_not_configured`: kit-ai's rules, the same whatever the runtime
 *   (`packages/kit-platform-cloudflare/tests/config/platform-ai.test.ts`, the resolver's tests).
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-ai.test.ts`, "Cloudflare: …"): `platform.ai` IS the
 * `AI` binding (the toml's `[ai]`), `null` without it (the zero-spend switch, `DEV_WORKERS_AI=off`).
 */

import {
  createChatClient,
  createEmbeddingsClient,
} from '@rocketflare/kit-ai/models/internal/client'
import { AiError } from '@rocketflare/kit-ai/models/internal/errors'
import { createWorkersAiRerankClient } from '@rocketflare/kit-ai/models/internal/rerank'
import type { ChatDelta, ChatParams } from '@rocketflare/kit-ai/models/types'
import { EMBEDDING_DIM, WORKERS_AI_CHAT_MODEL } from '@rocketflare/kit-contracts/ai/config'
import type { ModelRuntime } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** One answer of a scripted chat model. */
export interface ScriptedChatTurn {
  text?: string
  toolCalls?: { id?: string; name: string; input: unknown }[]
  usage?: { inputTokens: number; outputTokens: number }
}

/** A fresh model runtime and what the suite must observe and steer that `run` does not expose. */
export interface AiInstance {
  readonly runtime: ModelRuntime
  /** Script the chat model: its answers in order, the last one repeating. */
  script(turns: ScriptedChatTurn[]): void
  /** Every `run` that reached the runtime, in call order. */
  calls(): { model: string; inputs: Record<string, unknown> }[]
  /** Every later `run` throws `error`, as the runtime raises a model's failure. */
  fail(error: Error): void
}

/** What a runtime hands the AI suite. */
export interface AiImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  create(): AiInstance
}

const MODEL = WORKERS_AI_CHAT_MODEL

const TOOLS = [
  {
    name: 'search_knowledge',
    description: 'Search the knowledge base',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'record_fact',
    description: 'Record a fact',
    inputSchema: { type: 'object', properties: { fact: { type: 'string' } } },
  },
]

const params = (overrides: Partial<ChatParams> = {}): ChatParams => ({
  model: MODEL,
  messages: [{ role: 'user', content: 'What is the policy on leave?' }],
  maxTokens: 512,
  tools: TOOLS,
  ...overrides,
})

const TEXT_TURN: ScriptedChatTurn = {
  text: 'Leave is 25 days a year, plus public holidays.',
  usage: { inputTokens: 41, outputTokens: 12 },
}

const TOOL_TURN: ScriptedChatTurn = {
  text: 'Let me look that up.',
  toolCalls: [
    { id: 'call_a', name: 'search_knowledge', input: { query: 'leave policy' } },
    { id: 'call_b', name: 'record_fact', input: { fact: 'asked about leave', tags: ['hr'] } },
  ],
  usage: { inputTokens: 80, outputTokens: 30 },
}

const CALLS_ONLY_TURN: ScriptedChatTurn = {
  toolCalls: [{ id: 'call_c', name: 'search_knowledge', input: { query: 'holidays' } }],
  usage: { inputTokens: 20, outputTokens: 7 },
}

async function deltasOf(stream: AsyncIterable<ChatDelta>): Promise<ChatDelta[]> {
  const out: ChatDelta[] = []
  for await (const delta of stream) out.push(delta)
  return out
}

export const describeAi = conformance(
  'platform:ai',
  (implementation: AiImplementation) => `ai: ${implementation.name}`,
  implementation => {
    const create = () => implementation.create()

    it('A1 reaches the model named with the inputs as given, once per call', async () => {
      const ai = create()
      const inputs = { text: ['one', 'two'], extra: { nested: [1, 2] }, flag: false }
      await ai.runtime.run('@cf/probe/one', inputs)
      await ai.runtime.run('@cf/probe/two', { text: ['three'] })
      expect(ai.calls()).toEqual([
        {
          model: '@cf/probe/one',
          inputs: { text: ['one', 'two'], extra: { nested: [1, 2] }, flag: false },
        },
        { model: '@cf/probe/two', inputs: { text: ['three'] } },
      ])
    })

    it('A2 answers a chat the adapter reads as the turn: text, tool calls, stop reason, usage', async () => {
      const ai = create()
      ai.script([TEXT_TURN, TOOL_TURN, CALLS_ONLY_TURN])
      const chat = createChatClient({ provider: 'workers_ai', ai: ai.runtime })
      expect(await chat.complete(params())).toEqual({
        content: [{ type: 'text', text: TEXT_TURN.text }],
        stopReason: 'end_turn',
        usage: { inputTokens: 41, outputTokens: 12 },
        model: MODEL,
      })
      expect(await chat.complete(params())).toEqual({
        content: [
          { type: 'text', text: 'Let me look that up.' },
          {
            type: 'tool_use',
            id: 'call_a',
            name: 'search_knowledge',
            input: { query: 'leave policy' },
          },
          {
            type: 'tool_use',
            id: 'call_b',
            name: 'record_fact',
            input: { fact: 'asked about leave', tags: ['hr'] },
          },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 80, outputTokens: 30 },
        model: MODEL,
      })
      expect(await chat.complete(params())).toEqual({
        content: [
          {
            type: 'tool_use',
            id: 'call_c',
            name: 'search_knowledge',
            input: { query: 'holidays' },
          },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 20, outputTokens: 7 },
        model: MODEL,
      })
      expect(ai.calls().map(c => c.inputs.stream)).toEqual([false, false, false])
    })

    it('A3 answers stream: true with a byte stream of SSE data frames ending [DONE]', async () => {
      const ai = create()
      ai.script([TOOL_TURN])
      const body = await ai.runtime.run(MODEL, {
        messages: [{ role: 'user', content: 'hello' }],
        max_tokens: 64,
        stream: true,
      })
      expect(body).toBeInstanceOf(ReadableStream)
      const text = await new Response(body as ReadableStream<Uint8Array>).text()
      const frames = text.split('\n\n').filter(f => f.trim())
      expect(frames.length).toBeGreaterThan(1)
      for (const frame of frames) expect(frame).toMatch(/^data: /)
      expect(frames.at(-1)).toBe('data: [DONE]')
    })

    for (const [label, turn] of [
      ['text only', TEXT_TURN],
      ['text and two tool calls', TOOL_TURN],
      ['tool calls only', CALLS_ONLY_TURN],
    ] as const) {
      it(`A3 streams a turn (${label}): text, then calls, then one final usage, then the result`, async () => {
        const streamed = create()
        streamed.script([turn])
        const deltas = await deltasOf(
          createChatClient({ provider: 'workers_ai', ai: streamed.runtime }).stream(params())
        )
        expect(streamed.calls().map(c => c.inputs.stream)).toEqual([true])

        const whole = create()
        whole.script([turn])
        const result = await createChatClient({
          provider: 'workers_ai',
          ai: whole.runtime,
        }).complete(params())

        const kinds = deltas.map(d => d.type)
        const firstOther = kinds.findIndex(k => k !== 'text')
        expect(kinds.slice(firstOther)).toEqual([
          ...(turn.toolCalls ?? []).map(() => 'tool_use'),
          'usage',
          'end',
        ])
        const text = deltas.flatMap(d => (d.type === 'text' ? [d.text] : [])).join('')
        expect(text).toBe(turn.text ?? '')
        expect(deltas.filter(d => d.type === 'tool_use')).toEqual(
          result.content.filter(b => b.type === 'tool_use')
        )
        expect(deltas.at(-2)).toEqual({ type: 'usage', usage: result.usage })
        expect(deltas.at(-1)).toEqual({ type: 'end', result })
      })
    }

    it('A4 embeds each text as one vector, in order, EMBEDDING_DIM wide and not all zero', async () => {
      const ai = create()
      const embeddings = createEmbeddingsClient({
        provider: 'workers_ai',
        model: '@cf/baai/bge-m3',
        ai: ai.runtime,
      })
      const texts = ['annual leave', 'expenses policy', 'annual leave', 'x'.repeat(300)]
      const vectors = await embeddings.embed(texts)
      expect(vectors).toHaveLength(texts.length)
      for (const vector of vectors) {
        expect(vector).toHaveLength(EMBEDDING_DIM)
        expect(vector.every(Number.isFinite)).toBe(true)
        expect(vector.some(v => v !== 0)).toBe(true)
      }
      expect(await embeddings.embed([])).toEqual([])
      expect(ai.calls()).toEqual([{ model: '@cf/baai/bge-m3', inputs: { text: texts } }])
    })

    it('A5 reranks every context once, best first, scores in [0, 1]', async () => {
      const ai = create()
      const rerank = createWorkersAiRerankClient({ ai: ai.runtime })
      const documents = ['leave policy', 'expenses', 'holidays', 'pensions']
      const { results } = await rerank.rerank('leave', documents)
      expect(results.map(r => r.index).sort()).toEqual([0, 1, 2, 3])
      for (const r of results) {
        expect(r.score).toBeGreaterThanOrEqual(0)
        expect(r.score).toBeLessThanOrEqual(1)
      }
      expect(results.map(r => r.score)).toEqual(
        [...results.map(r => r.score)].sort((a, b) => b - a)
      )
    })

    it('A5 answers at most top_k contexts, the best ones', async () => {
      const ai = create()
      const rerank = createWorkersAiRerankClient({ ai: ai.runtime })
      const documents = ['leave policy', 'expenses', 'holidays', 'pensions']
      const all = (await rerank.rerank('leave', documents)).results
      const top = (await rerank.rerank('leave', documents, { topN: 2 })).results
      expect(ai.calls().at(-1)?.inputs.top_k).toBe(2)
      expect(top.map(r => r.index)).toEqual(all.slice(0, 2).map(r => r.index))
    })

    it('A6 hands the model’s failure to the adapter, which maps 3040 to a retryable rate limit', async () => {
      const capacity = create()
      capacity.fail(new Error('3040: Capacity temporarily exceeded, please try again.'))
      const chat = createChatClient({ provider: 'workers_ai', ai: capacity.runtime })
      const busy = await chat.complete(params()).catch((err: unknown) => err)
      expect(busy).toBeInstanceOf(AiError)
      expect(busy).toMatchObject({ code: 'rate_limit', status: 429, provider: 'workers_ai' })

      const missing = create()
      missing.fail(new Error('5007: No such model @cf/nope or task'))
      const refused = await createChatClient({ provider: 'workers_ai', ai: missing.runtime })
        .complete(params({ model: '@cf/nope' }))
        .catch((err: unknown) => err)
      expect(refused).toBeInstanceOf(AiError)
      expect(refused).toMatchObject({ code: 'unknown', status: undefined })
      expect((refused as Error).message).toContain('No such model')
    })
  }
)
