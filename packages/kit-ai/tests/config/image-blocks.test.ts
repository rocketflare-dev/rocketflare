/**
 * Image content blocks, below the resolver, no database:
 *
 * - each adapter's request body: Anthropic's `image` block (base64 or URL source), Chat
 *   Completions' `image_url` part, the Responses API's `input_image`, Workers AI's `image_url` with
 *   a `data:` URI on a vision model; a turn without an image keeps the plain-text shape it had;
 * - the refusals, all before the provider or the binding sees anything: a type off the list, bytes
 *   that are not the type they claim, over the size limit, too many images, an image in an
 *   assistant turn, a URL that is not https, carries credentials or names an internal address, a
 *   URL on Workers AI, and a model that reads no image (per-model rules);
 * - a trace holds an image's type and size, never its bytes or its URL, in the OTLP export and
 *   the app's sink, and a strict call holds nothing;
 * - a tool-loop checkpoint carrying images round-trips.
 */

import { modelTraits } from '@rocketflare/kit-contracts/ai/internal/models'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { RecordedSpan } from '@rocketflare/kit-core/observability/internal/recorder'
import { tracerFor } from '@rocketflare/kit-core/observability/internal/tracing'
import { RecordingAi } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it } from 'vitest'
import { createChatClient, type FetchLike } from '../../src/models/internal/client'
import { describeAiError } from '../../src/models/internal/errors'
import { AiImageRefusedError, MAX_IMAGES_PER_CALL } from '../../src/models/internal/images'
import { traceChatClient } from '../../src/models/internal/tracing'
import type { ChatClient, ChatParams, ContentBlock, ImageBlock } from '../../src/models/types'
import { parseToolLoopCheckpoint } from '../../src/tool-loop/agent-loop'

/** base64 of `bytes`. */
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes))

/** A 1×1 PNG, as a phone would send a receipt (only smaller). */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])
const png: ImageBlock = { type: 'image', mediaType: 'image/png', data: PNG }
const photo: ImageBlock = { type: 'image', url: 'https://images.example.com/receipt.jpg' }

const withImages = (...images: ContentBlock[]): ChatParams['messages'] => [
  { role: 'user', content: [{ type: 'text', text: 'What is the total?' }, ...images] },
]

const ask = (extra: Partial<ChatParams> = {}): ChatParams => ({
  model: 'some-model',
  maxTokens: 64,
  cache: false,
  messages: withImages(png),
  ...extra,
})

function fakeFetch(respond: () => Response) {
  const bodies: Record<string, unknown>[] = []
  const impl: FetchLike = async (_input, init) => {
    bodies.push(init?.body ? JSON.parse(String(init.body)) : {})
    return respond()
  }
  return { fetch: impl, bodies }
}

const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

const completion = () =>
  json({
    model: 'm',
    choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 1 },
  })
const anthropicMessage = () =>
  json({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-x',
    content: [{ type: 'text', text: 'ok' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 3, output_tokens: 1 },
  })
const responses = () => json({ status: 'completed', model: 'm', output: [] })

const lastUserContent = (messages: unknown) =>
  (messages as { role: string; content: unknown }[]).filter(m => m.role === 'user').at(-1)?.content

describe('each adapter maps an image block', () => {
  it('Anthropic: a base64 source and a URL source, in order after the text', async () => {
    const { fetch, bodies } = fakeFetch(anthropicMessage)
    await createChatClient({ provider: 'anthropic', apiKey: 'k', fetch }).complete(
      ask({ model: 'claude-sonnet-5-5', messages: withImages(png, photo) })
    )
    expect(lastUserContent(bodies[0]?.messages)).toEqual([
      { type: 'text', text: 'What is the total?' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
      { type: 'image', source: { type: 'url', url: photo.url } },
    ])
  })

  it('OpenAI-compatible Chat Completions: image_url parts, a data: URI for bytes', async () => {
    const { fetch, bodies } = fakeFetch(completion)
    await createChatClient({
      provider: 'openai_compatible',
      apiKey: 'k',
      baseUrl: 'https://api.example/v1',
      fetch,
    }).complete(ask({ messages: withImages(png, photo) }))
    expect(lastUserContent(bodies[0]?.messages)).toEqual([
      { type: 'text', text: 'What is the total?' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
      { type: 'image_url', image_url: { url: photo.url } },
    ])
  })

  it('a turn without an image is the plain string it always was', async () => {
    const { fetch, bodies } = fakeFetch(completion)
    await createChatClient({
      provider: 'openai_compatible',
      apiKey: 'k',
      baseUrl: 'https://api.example/v1',
      fetch,
    }).complete(
      ask({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'a' },
              { type: 'text', text: 'b' },
            ],
          },
        ],
      })
    )
    expect(lastUserContent(bodies[0]?.messages)).toBe('a\nb')
  })

  it('OpenAI Responses: input_text and input_image items', async () => {
    const { fetch, bodies } = fakeFetch(responses)
    await createChatClient({ provider: 'openai', apiKey: 'k', fetch }).complete(
      ask({ model: 'gpt-6', messages: withImages(png, photo) })
    )
    expect(lastUserContent(bodies[0]?.input)).toEqual([
      { type: 'input_text', text: 'What is the total?' },
      { type: 'input_image', image_url: `data:image/png;base64,${PNG}`, detail: 'auto' },
      { type: 'input_image', image_url: photo.url, detail: 'auto' },
    ])
  })

  it('Workers AI: a vision model gets an image_url data: URI', async () => {
    const ai = new RecordingAi()
    await createChatClient({ provider: 'workers_ai', ai }).complete(
      ask({ model: '@cf/meta/llama-4-scout-17b-16e-instruct' })
    )
    expect(lastUserContent(ai.runs[0]?.inputs.messages)).toEqual([
      { type: 'text', text: 'What is the total?' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
    ])
  })
})

/** The refusal a call gets, from `complete` and from `stream`, with nothing sent. */
async function refusal(
  client: () => { client: ChatClient; sent: () => number },
  params: ChatParams
) {
  const a = client()
  const completed = await a.client.complete(params).catch(e => e)
  const b = client()
  const streamed = await (async () => {
    for await (const _ of b.client.stream(params)) {
      // never reached
    }
  })().catch(e => e)
  expect(a.sent() + b.sent()).toBe(0)
  expect(streamed).toBeInstanceOf(AiImageRefusedError)
  expect(completed).toBeInstanceOf(AiImageRefusedError)
  return completed as AiImageRefusedError
}

const compatible = (imageMaxBytes?: number, imageMaxTotalBytes?: number) => () => {
  const { fetch, bodies } = fakeFetch(completion)
  return {
    client: createChatClient({
      provider: 'openai_compatible',
      apiKey: 'k',
      baseUrl: 'https://api.example/v1',
      fetch,
      ...(imageMaxBytes !== undefined && { imageMaxBytes }),
      ...(imageMaxTotalBytes !== undefined && { imageMaxTotalBytes }),
    }),
    sent: () => bodies.length,
  }
}

describe('a refused image reaches no provider', () => {
  it.each([
    ['a type off the list', { type: 'image', mediaType: 'image/svg+xml', data: PNG }, 'media_type'],
    ['bytes that are not the type claimed', { ...png, mediaType: 'image/jpeg' }, 'media_type'],
    ['a data: prefix', { ...png, data: `data:image/png;base64,${PNG}` }, 'data'],
    ['not base64', { ...png, data: 'not base64!' }, 'data'],
    ['an http URL', { type: 'image', url: 'http://images.example.com/a.png' }, 'url'],
    ['a URL with credentials', { type: 'image', url: 'https://u:p@images.example.com/a' }, 'url'],
    ['the metadata address', { type: 'image', url: 'https://169.254.169.254/latest' }, 'url'],
    ['loopback', { type: 'image', url: 'https://127.0.0.1/a.png' }, 'url'],
    ['localhost', { type: 'image', url: 'https://localhost:3001/api/files/x' }, 'url'],
    ['a private address', { type: 'image', url: 'https://10.0.0.5/a.png' }, 'url'],
    ['IPv6 loopback', { type: 'image', url: 'https://[::1]/a.png' }, 'url'],
    ['a bare host name', { type: 'image', url: 'https://intranet/a.png' }, 'url'],
    ['localhost with a trailing dot', { type: 'image', url: 'https://localhost./a.png' }, 'url'],
    [
      'the cloud metadata name with a trailing dot',
      { type: 'image', url: 'https://metadata.google.internal./computeMetadata/v1/' },
      'url',
    ],
    ['IPv4-compatible IPv6 loopback', { type: 'image', url: 'https://[::127.0.0.1]/a' }, 'url'],
    ['NAT64 of a private address', { type: 'image', url: 'https://[64:ff9b::a00:5]/a' }, 'url'],
    ['NAT64 local-use prefix', { type: 'image', url: 'https://[64:ff9b:1::a00:5]/a' }, 'url'],
    ['6to4 of loopback', { type: 'image', url: 'https://[2002:7f00:1::]/a' }, 'url'],
    ['IPv6 site-local', { type: 'image', url: 'https://[fec0::1]/a.png' }, 'url'],
    ['IPv4-mapped metadata', { type: 'image', url: 'https://[::ffff:169.254.169.254]/a' }, 'url'],
  ] as const)('%s', async (_name, image, reason) => {
    const refused = await refusal(compatible(), ask({ messages: withImages(image as ImageBlock) }))
    expect(refused.reason).toBe(reason)
    expect(refused).toMatchObject({ code: 'invalid_request', provider: 'openai_compatible' })
    // The sentence a person sees is the kit's own, never "the model id is wrong".
    expect(describeAiError(refused)).toBe(refused.message)
  })

  it('a JPEG is accepted as JPEG', async () => {
    const { client, sent } = compatible()()
    await client.complete(
      ask({ messages: withImages({ type: 'image', mediaType: 'image/jpeg', data: JPEG }) })
    )
    expect(sent()).toBe(1)
  })

  it('over the size limit (AI_IMAGE_MAX_BYTES), and the limit is the configured one', async () => {
    const refused = await refusal(compatible(32), ask())
    expect(refused.reason).toBe('size')
    expect(refused.message).toMatch(/over the 32-byte limit/)
    const { client, sent } = compatible()()
    await client.complete(ask())
    expect(sent()).toBe(1)
  })

  it('a public host passes, an IPv6 one included', async () => {
    for (const url of [
      'https://images.example.com./a.png',
      'https://[2606:4700:4700::1111]/a.png',
    ]) {
      const { client, sent } = compatible()()
      await client.complete(ask({ messages: withImages({ type: 'image', url }) }))
      expect(sent(), url).toBe(1)
    }
  })

  it("over the call's total (AI_IMAGE_MAX_TOTAL_BYTES), each image under its own cap", async () => {
    const pngBytes = atob(PNG).length
    const three = withImages(png, png, png)
    const refused = await refusal(compatible(undefined, pngBytes * 2), ask({ messages: three }))
    expect(refused.reason).toBe('size')
    expect(refused.message).toMatch(new RegExp(`${pngBytes * 3} bytes together`))
    const { client, sent } = compatible(undefined, pngBytes * 3)()
    await client.complete(ask({ messages: three }))
    expect(sent()).toBe(1)
  })

  it('more images than a call may carry', async () => {
    const many = Array.from({ length: MAX_IMAGES_PER_CALL + 1 }, () => png)
    expect((await refusal(compatible(), ask({ messages: withImages(...many) }))).reason).toBe(
      'count'
    )
  })

  it("an image in the model's own turn", async () => {
    const refused = await refusal(
      compatible(),
      ask({
        messages: [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: [png] },
        ],
      })
    )
    expect(refused.reason).toBe('role')
  })

  it('a model that reads no image, by its rules', async () => {
    expect(modelTraits('openai', 'gpt-3.5-turbo').images).toBe(false)
    expect(modelTraits('openai', 'gpt-4').images).toBe(false)
    expect(modelTraits('openai', 'o3-mini').images).toBe(false)
    expect(modelTraits('openai', 'gpt-4.1-mini').images).toBe(true)
    expect(modelTraits('openai', 'gpt-6').images).toBe(true)
    expect(modelTraits('anthropic', 'claude-opus-5-5').images).toBe(true)
    expect(modelTraits('workers_ai', '@cf/zai-org/glm-4.7-flash').images).toBe(false)
    expect(modelTraits('workers_ai', '@cf/google/gemma-4-26b-a4b-it').images).toBe(true)

    const openai = () => {
      const { fetch, bodies } = fakeFetch(responses)
      return {
        client: createChatClient({ provider: 'openai', apiKey: 'k', fetch }),
        sent: () => bodies.length,
      }
    }
    const refused = await refusal(openai, ask({ model: 'gpt-3.5-turbo' }))
    expect(refused).toMatchObject({ reason: 'model', provider: 'openai' })
    expect(refused.message).toBe('gpt-3.5-turbo does not read images')
  })

  it('Workers AI: the default chat model refuses an image, and a URL is refused on any model', async () => {
    const workers = () => {
      const ai = new RecordingAi()
      return {
        client: createChatClient({ provider: 'workers_ai', ai }),
        sent: () => ai.runs.length,
      }
    }
    expect((await refusal(workers, ask({ model: '@cf/zai-org/glm-4.7-flash' }))).reason).toBe(
      'model'
    )
    const url = await refusal(
      workers,
      ask({ model: '@cf/meta/llama-4-scout-17b-16e-instruct', messages: withImages(photo) })
    )
    expect(url.reason).toBe('url')
  })
})

describe('a trace never holds an image', () => {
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

  const answering: ChatClient = {
    provider: 'anthropic',
    complete: async params => ({
      content: [{ type: 'text', text: 'TOTAL-12.40' }],
      stopReason: 'end_turn',
      usage: { inputTokens: 1, outputTokens: 1 },
      model: params.model,
    }),
    stream: async function* () {},
  }

  async function traced(privacy?: 'strict') {
    const { tracer, exported, appSpans } = tracing()
    const root = tracer.startTrace({ name: 'unit' })
    const client = traceChatClient(answering, root, { provider: 'anthropic' }, tracer)
    await client.complete(ask({ messages: withImages(png, photo), ...(privacy && { privacy }) }))
    root.end({})
    await tracer.flush()
    return { all: exported.join('\n') + JSON.stringify(appSpans), appSpans }
  }

  it('capture on: the text and each image’s type and size, never its bytes or URL', async () => {
    const { all, appSpans } = await traced()
    expect(all).not.toContain(PNG)
    expect(all).not.toContain(PNG.slice(0, 24))
    expect(all).not.toContain('images.example.com')
    const llm = appSpans.find(s => s.kind === 'llm')
    const content = JSON.stringify(llm?.content)
    expect(content).toContain('What is the total?')
    expect(content).toContain('"mediaType":"image/png","bytes":70')
    expect(content).toContain('"source":"url"')
  })

  it('strict: no content at all', async () => {
    const { all, appSpans } = await traced('strict')
    expect(all).not.toContain(PNG.slice(0, 24))
    expect(all).not.toContain('What is the total?')
    expect(appSpans.find(s => s.kind === 'llm')?.content).toBeNull()
  })
})

describe('a tool-loop checkpoint', () => {
  it('round-trips both image forms, and refuses an image that is neither', () => {
    const messages = withImages(png, photo)
    expect(
      parseToolLoopCheckpoint({ messages, turns: 1, usage: { inputTokens: 1, outputTokens: 1 } })
    ).toMatchObject({ messages })
    expect(
      parseToolLoopCheckpoint({
        messages: [{ role: 'user', content: [{ type: 'image' }] }],
        turns: 1,
        usage: { inputTokens: 1, outputTokens: 1 },
      })
    ).toBeNull()
  })
})
