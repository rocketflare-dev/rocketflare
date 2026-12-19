/**
 * Reasoning on the wire: what one level becomes for each kind of model, that a model which cannot
 * stop gets no setting for Default (the provider's own), that a row saved before levels sends what
 * it always did, and that a call's own `reasoning` wins over the config's.
 */
import type { ReasoningLevel, ThinkingSetting } from '@rocketflare/kit-contracts/ai/config'
import { describe, expect, it } from 'vitest'
import { createChatClient, type FetchLike } from '../../src/models/internal/client'
import type { ChatParams } from '../../src/models/types'

/** Every request body the client sends, answered with `reply`. */
function capture(reply: (body: Record<string, unknown>) => Response) {
  const bodies: Record<string, unknown>[] = []
  const fetch: FetchLike = async (_input, init) => {
    const sent = init?.body ? JSON.parse(String(init.body)) : {}
    bodies.push(sent)
    return reply(sent)
  }
  return { fetch, bodies }
}

const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

/** Claude's answer: whole, or as the events a streamed call reads. */
const claudeReply = (sent: Record<string, unknown>) =>
  sent.stream
    ? claudeEvents()
    : json({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-x',
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      })

function claudeEvents(): Response {
  const ev = (type: string, data: Record<string, unknown>) =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  const text = [
    ev('message_start', {
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-x',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }),
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'ok' } }),
    ev('content_block_stop', { index: 0 }),
    ev('message_delta', {
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 1 },
    }),
    ev('message_stop', {}),
  ].join('')
  return new Response(text, { headers: { 'content-type': 'text/event-stream' } })
}

const responsesReply = () =>
  json({
    model: 'gpt-x',
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
    usage: { input_tokens: 1, output_tokens: 1 },
  })

const completionReply = () =>
  json({
    model: 'gemini-x',
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  })

async function body(
  provider: 'anthropic' | 'anthropic_compatible' | 'openai' | 'openai_compatible',
  model: string,
  thinking?: ThinkingSetting,
  reasoning?: ChatParams['reasoning']
): Promise<Record<string, unknown>> {
  const reply =
    provider === 'openai'
      ? responsesReply
      : provider === 'openai_compatible'
        ? completionReply
        : claudeReply
  const { fetch, bodies } = capture(reply)
  const client = createChatClient({
    provider,
    apiKey: 'k',
    baseUrl:
      provider === 'openai_compatible'
        ? 'https://generativelanguage.googleapis.com/v1beta/openai'
        : provider === 'anthropic_compatible'
          ? 'https://api.fireworks.ai/inference'
          : null,
    fetch,
    ...(thinking && { defaults: { thinking } }),
  })
  await client.complete({
    model,
    maxTokens: 64,
    cache: false,
    messages: [{ role: 'user', content: 'hi' }],
    ...(reasoning && { reasoning }),
  })
  return bodies[0] ?? {}
}

const on = (level: ReasoningLevel): ThinkingSetting => ({ enabled: true, level })

describe('reasoning on the wire', () => {
  it('a budget Claude sends the level as tokens, capped at its own ceiling', async () => {
    expect((await body('anthropic', 'claude-haiku-4-5', on('deep'))).thinking).toEqual({
      type: 'enabled',
      budget_tokens: 16_384,
    })
    const max = await body('anthropic', 'claude-opus-4-1', on('max'))
    expect(max.thinking).toEqual({ type: 'enabled', budget_tokens: 31_488 })
    // Its cap (budget + answer room) is past what the SDK sends unstreamed: the call streams.
    expect(max.stream).toBe(true)
  })

  it('adaptive Claude sends the level as output_config.effort; Default sends none', async () => {
    const deep = await body('anthropic', 'claude-sonnet-5-5', on('deep'))
    expect(deep.thinking).toEqual({ type: 'adaptive' })
    expect(deep.output_config).toEqual({ effort: 'high' })
    const always = await body('anthropic', 'claude-opus-5-5', { enabled: false })
    expect(always).not.toHaveProperty('output_config')
    expect(always).not.toHaveProperty('thinking')
  })

  it('an Anthropic-compatible vendor takes the level as a budget', async () => {
    expect(
      (await body('anthropic_compatible', 'accounts/fireworks/models/kimi-k3', on('light')))
        .thinking
    ).toEqual({ type: 'enabled', budget_tokens: 4096 })
  })

  it('OpenAI sends the level as reasoning.effort; Default on a model that cannot stop sends none', async () => {
    expect((await body('openai', 'gpt-6.3-astra', on('max'))).reasoning).toEqual({ effort: 'max' })
    expect((await body('openai', 'gpt-6.3-astra', { enabled: false })).reasoning).toBeUndefined()
    // Luna can stop: off is `none`.
    expect((await body('openai', 'gpt-6-luna', { enabled: false })).reasoning).toEqual({
      effort: 'none',
    })
    // GPT-5.x stops at `high`: Maximum sends the nearest below it.
    expect((await body('openai', 'gpt-5.4-mini', on('max'))).reasoning).toEqual({
      effort: 'high',
    })
  })

  it("Gemini sends reasoning_effort; Default sends none, Google's own depth", async () => {
    expect((await body('openai_compatible', 'gemini-helium', on('max'))).reasoning_effort).toBe(
      'xhigh'
    )
    expect((await body('openai_compatible', 'gemini-3.8-flash', on('max'))).reasoning_effort).toBe(
      'high'
    )
    expect(await body('openai_compatible', 'gemini-helium', { enabled: false })).not.toHaveProperty(
      'reasoning_effort'
    )
  })

  it('a row saved before levels sends what it always did', async () => {
    expect(
      (await body('anthropic', 'claude-haiku-4-5', { enabled: true, budgetTokens: 3000 })).thinking
    ).toEqual({ type: 'enabled', budget_tokens: 3000 })
    const bare = await body('openai', 'gpt-6.3-astra', { enabled: true })
    expect(bare.reasoning).toBeUndefined()
  })

  it('OpenAI never gets a cap below its floor of 16 (the connection test asks for 10)', async () => {
    expect((await body('openai', 'gpt-6-luna', { enabled: false })).max_output_tokens).toBe(64)
    const { fetch, bodies } = capture(responsesReply)
    await createChatClient({ provider: 'openai', apiKey: 'k', fetch }).complete({
      model: 'gpt-6-luna',
      maxTokens: 10,
      messages: [{ role: 'user', content: 'ping' }],
    })
    expect(bodies[0]?.max_output_tokens).toBe(16)
  })

  it("a call's own reasoning wins over the config's", async () => {
    expect((await body('openai', 'gpt-6.3-astra', on('light'), 'deep')).reasoning).toEqual({
      effort: 'high',
    })
    expect((await body('openai', 'gpt-6-luna', on('deep'), 'off')).reasoning).toEqual({
      effort: 'none',
    })
  })
})
