/**
 * `ModelCallOptions` end to end below the resolver, no database:
 *
 * - `privacy: 'strict'` adds each provider's documented request flags and nothing else: OpenRouter's
 *   `provider { data_collection: 'deny', zdr: true, allow_fallbacks: false }`, OpenAI Chat
 *   Completions' `store: false`, nothing for another OpenAI-compatible host or for Anthropic (no
 *   per-request flag), the Responses API's `store: false` as always; Workers AI refuses it with the
 *   typed 503 before the binding is called;
 * - `temperature` is passed where the model takes it and dropped by the model's request rules;
 * - a strict call's span carries no content in ANY sink (the OTLP export, an app's own sink) with
 *   `OBSERVABILITY_CAPTURE_CONTENT=true`, nor does anything traced below it, while a standard call's
 *   does — so the capture switch, not the option, is what an unset call follows;
 * - `modelCallParams` / `tightenModelCall`: an unset option sends the request it always did, and a
 *   call can only tighten its agent's options.
 */

import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { RecordedSpan } from '@rocketflare/kit-core/observability/internal/recorder'
import { tracerFor } from '@rocketflare/kit-core/observability/internal/tracing'
import { RecordingAi } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createChatClient, type FetchLike } from '../../src/models/internal/client'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { traceChatClient } from '../../src/models/internal/tracing'
import type { ChatParams } from '../../src/models/types'
import {
  callStructuredTool,
  modelCallParams,
  tightenModelCall,
} from '../../src/tool-loop/agent-loop'

interface Captured {
  url: string
  body: Record<string, unknown>
}

function fakeFetch(respond: () => Response) {
  const calls: Captured[] = []
  const impl: FetchLike = async (input, init) => {
    calls.push({
      url: String(input instanceof Request ? input.url : input),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    })
    return respond()
  }
  return { fetch: impl, calls }
}

const completion = () =>
  new Response(
    JSON.stringify({
      id: 'x',
      model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 1 },
    }),
    { headers: { 'content-type': 'application/json' } }
  )

const anthropicMessage = () =>
  new Response(
    JSON.stringify({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-x',
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 3, output_tokens: 1 },
    }),
    { headers: { 'content-type': 'application/json' } }
  )

const responses = () =>
  new Response(JSON.stringify({ status: 'completed', model: 'm', output: [] }), {
    headers: { 'content-type': 'application/json' },
  })

const ask = (extra: Partial<ChatParams> = {}): ChatParams => ({
  model: 'some-model',
  maxTokens: 64,
  cache: false,
  messages: [{ role: 'user', content: 'hi' }],
  ...extra,
})

/** The body an OpenAI-compatible host at `baseUrl` receives for one call. */
async function compatibleBody(baseUrl: string, extra: Partial<ChatParams> = {}) {
  const { fetch, calls } = fakeFetch(completion)
  await createChatClient({ provider: 'openai_compatible', apiKey: 'k', baseUrl, fetch }).complete(
    ask(extra)
  )
  return calls[0]?.body ?? {}
}

describe("privacy: 'strict', per provider", () => {
  it('OpenRouter: only zero-retention, non-collecting endpoints, and no fallback to another provider', async () => {
    const body = await compatibleBody('https://openrouter.ai/api/v1', { privacy: 'strict' })
    expect(body.provider).toEqual({ data_collection: 'deny', zdr: true, allow_fallbacks: false })
    expect(body).not.toHaveProperty('store')
  })

  it('OpenAI Chat Completions: store false', async () => {
    const body = await compatibleBody('https://api.openai.com/v1', { privacy: 'strict' })
    expect(body.store).toBe(false)
    expect(body).not.toHaveProperty('provider')
  })

  it('any other OpenAI-compatible host: no field it might refuse', async () => {
    const body = await compatibleBody('https://api.groq.com/openai/v1', { privacy: 'strict' })
    expect(body).not.toHaveProperty('provider')
    expect(body).not.toHaveProperty('store')
    // A look-alike path on another host is that host.
    const lookalike = await compatibleBody('https://proxy.example/openrouter.ai/v1', {
      privacy: 'strict',
    })
    expect(lookalike).not.toHaveProperty('provider')
  })

  it('standard (or unset) sends the request it always did, OpenRouter included', async () => {
    const unset = await compatibleBody('https://openrouter.ai/api/v1')
    const standard = await compatibleBody('https://openrouter.ai/api/v1', { privacy: 'standard' })
    expect(unset).not.toHaveProperty('provider')
    expect(standard).toEqual(unset)
    expect(await compatibleBody('https://api.openai.com/v1')).not.toHaveProperty('store')
  })

  it('Anthropic has no per-request flag: the strict body is the standard body', async () => {
    const bodies: Record<string, unknown>[] = []
    for (const privacy of ['standard', 'strict'] as const) {
      const { fetch, calls } = fakeFetch(anthropicMessage)
      await createChatClient({ provider: 'anthropic', apiKey: 'k', fetch }).complete(
        ask({ model: 'claude-haiku-5-5', privacy })
      )
      bodies.push(calls[0]?.body ?? {})
    }
    expect(bodies[1]).toEqual(bodies[0])
  })

  it('the OpenAI Responses API stores nothing, strict or not', async () => {
    for (const privacy of [undefined, 'strict'] as const) {
      const { fetch, calls } = fakeFetch(responses)
      await createChatClient({ provider: 'openai', apiKey: 'k', fetch }).complete(
        ask({ model: 'gpt-4.1-mini', privacy })
      )
      expect(calls[0]?.body.store).toBe(false)
    }
  })

  it('Workers AI refuses a strict call with the typed 503, before the binding is called', async () => {
    const ai = new RecordingAi()
    const client = createChatClient({ provider: 'workers_ai', ai })
    const refused = await client.complete(ask({ privacy: 'strict' })).catch(e => e)
    expect(refused).toBeInstanceOf(AiNotConfiguredError)
    expect(refused).toMatchObject({
      statusCode: 503,
      code: 'ai_not_configured',
      reason: 'strict_privacy',
      details: { reason: 'strict_privacy' },
    })
    const streamed = await (async () => {
      for await (const _ of client.stream(ask({ privacy: 'strict' }))) {
        // never reached
      }
    })().catch(e => e)
    expect(streamed).toBeInstanceOf(AiNotConfiguredError)
    expect(ai.runs).toHaveLength(0)
  })
})

describe('temperature', () => {
  it('reaches a model that takes it and is dropped by the rules of one that does not', async () => {
    expect(
      (await compatibleBody('https://api.groq.com/openai/v1', { temperature: 0.2 })).temperature
    ).toBe(0.2)

    const claude = fakeFetch(anthropicMessage)
    await createChatClient({ provider: 'anthropic', apiKey: 'k', fetch: claude.fetch }).complete(
      ask({ model: 'claude-haiku-5-5', temperature: 0.2 })
    )
    expect(claude.calls[0]?.body).not.toHaveProperty('temperature')

    const old = fakeFetch(responses)
    await createChatClient({ provider: 'openai', apiKey: 'k', fetch: old.fetch }).complete(
      ask({ model: 'gpt-4.1-mini', temperature: 0.3 })
    )
    expect(old.calls[0]?.body.temperature).toBe(0.3)
  })

  it('a structured call passes its options on every request it makes', async () => {
    const seen: ChatParams[] = []
    const client = {
      provider: 'openai_compatible' as const,
      complete: async (params: ChatParams) => {
        seen.push(params)
        return {
          content: [{ type: 'tool_use' as const, id: 't', name: 'answer', input: { n: 1 } }],
          stopReason: 'tool_use' as const,
          usage: { inputTokens: 1, outputTokens: 1 },
          model: params.model,
        }
      },
      stream: async function* () {},
    }
    await callStructuredTool(client, {
      model: 'm',
      system: 's',
      messages: [{ role: 'user', content: 'q' }],
      tool: { name: 'answer', description: 'd', schema: z.object({ n: z.number() }) },
      privacy: 'strict',
      requireConfigured: true,
      temperature: 0,
    })
    expect(seen[0]).toMatchObject({ privacy: 'strict', requireConfigured: true, temperature: 0 })
  })
})

describe('modelCallParams and tightenModelCall', () => {
  it('an unset option is no field at all', () => {
    expect(modelCallParams({})).toEqual({})
    expect(modelCallParams({ temperature: 0 })).toEqual({ temperature: 0 })
  })

  it('a call can only tighten its agent: strict and requireConfigured from either side; the call’s temperature wins', () => {
    expect(tightenModelCall(undefined, undefined)).toEqual({})
    expect(tightenModelCall({ privacy: 'strict' }, { privacy: 'standard' })).toEqual({
      privacy: 'strict',
    })
    expect(tightenModelCall({ privacy: 'standard' }, { privacy: 'strict' })).toEqual({
      privacy: 'strict',
    })
    expect(tightenModelCall({ requireConfigured: true }, { requireConfigured: false })).toEqual({
      requireConfigured: true,
    })
    expect(tightenModelCall({ temperature: 0.5 }, { temperature: 0 })).toEqual({ temperature: 0 })
    expect(tightenModelCall({ temperature: 0.5 }, {})).toEqual({ temperature: 0.5 })
  })
})

describe('a strict call keeps its content out of every trace sink', () => {
  const PROMPT = 'PROMPT-7f3a about a private matter'
  const ANSWER = 'ANSWER-91bc'

  /** A tracer with content capture ON, an OTLP backend (fake) and an app's own sink. */
  function tracing() {
    const exported: string[] = []
    const appSpans: RecordedSpan[] = []
    const cfg = {
      APP_ENV: 'development',
      APP_URL: 'http://localhost:3001',
      APP_NAME: 'Test',
      RELEASE_VERSION: 'dev',
      LANGFUSE_BASE_URL: 'https://cloud.langfuse.com',
      OBSERVABILITY_PRESET: 'generic',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example',
      OBSERVABILITY_CAPTURE_CONTENT: true,
    } as unknown as CoreConfig
    const tracer = tracerFor(cfg, {
      fetch: (async (_url: unknown, init?: RequestInit) => {
        exported.push(String(init?.body))
        return new Response('{}')
      }) as typeof fetch,
      telemetry: { spanSink: () => async batch => void appSpans.push(...batch) },
      origin: { kind: 'request' },
    })
    return { tracer, exported, appSpans }
  }

  const answering = {
    provider: 'openai_compatible' as const,
    complete: async (params: ChatParams) => ({
      content: [{ type: 'text' as const, text: ANSWER }],
      stopReason: 'end_turn' as const,
      usage: { inputTokens: 1, outputTokens: 1 },
      model: params.model,
    }),
    stream: async function* () {},
  }

  async function traced(privacy: 'standard' | 'strict', parentContent?: false) {
    const { tracer, exported, appSpans } = tracing()
    const root = tracer.startTrace({
      name: 'unit',
      input: PROMPT,
      ...(parentContent === false && { content: false as const }),
    })
    const client = traceChatClient(answering, root, { provider: 'openai_compatible' }, tracer)
    await client.complete(ask({ messages: [{ role: 'user', content: PROMPT }], privacy }))
    root.span({ name: 'below', input: PROMPT, endTime: new Date(), output: ANSWER })
    root.end({ output: ANSWER })
    await tracer.flush()
    return { exported: exported.join('\n'), appSpans }
  }

  it('standard, capture on: the prompt and the answer are in both sinks (the control)', async () => {
    const { exported, appSpans } = await traced('standard')
    expect(exported).toContain(PROMPT)
    expect(exported).toContain(ANSWER)
    const llm = appSpans.find(s => s.kind === 'llm')
    expect(JSON.stringify(llm?.content)).toContain(PROMPT)
  })

  it('strict, capture on: the model span has no content in the OTLP export or the app sink', async () => {
    const { exported, appSpans } = await traced('strict')
    const llm = appSpans.find(s => s.kind === 'llm')
    expect(llm).toBeDefined()
    expect(llm?.content).toBeNull()
    expect(JSON.stringify(llm?.attributes)).not.toContain(PROMPT)
    expect(JSON.stringify(llm?.attributes)).not.toContain(ANSWER)
    // The parent here is a standard span, so only the model call is bare: the export holds the
    // prompt once (the parent's input), never the model's answer twice.
    const llmExport = JSON.parse(exported.split('\n')[0] as string)
    const otlpSpans = llmExport.resourceSpans[0].scopeSpans[0].spans as {
      name: string
      attributes: unknown
    }[]
    const otlpLlm = otlpSpans.find(s => s.name.startsWith('chat '))
    expect(JSON.stringify(otlpLlm)).not.toContain(PROMPT)
    expect(JSON.stringify(otlpLlm)).not.toContain(ANSWER)
  })

  it('the wrapper itself never hands the tracer a strict call’s prompt or answer', async () => {
    const generations: Record<string, unknown>[] = []
    const handle = {
      generation: (g: Record<string, unknown>) => void generations.push(g),
    } as unknown as Parameters<typeof traceChatClient>[1]
    const client = traceChatClient(answering, handle, { provider: 'openai_compatible' })
    await client.complete(ask({ messages: [{ role: 'user', content: PROMPT }], privacy: 'strict' }))
    await client.complete(ask({ messages: [{ role: 'user', content: PROMPT }] }))
    expect(generations[0]).toMatchObject({ input: undefined, output: undefined, content: false })
    expect(JSON.stringify(generations[0])).not.toContain(PROMPT)
    expect(JSON.stringify(generations[1])).toContain(PROMPT)
    expect(generations[1]).not.toHaveProperty('content')
  })

  it('a trace started with content: false records none for itself or anything below it', async () => {
    const { exported, appSpans } = await traced('standard', false)
    expect(exported).not.toContain(PROMPT)
    expect(exported).not.toContain(ANSWER)
    expect(appSpans.length).toBeGreaterThanOrEqual(3)
    for (const span of appSpans) expect(span.content).toBeNull()
  })
})
