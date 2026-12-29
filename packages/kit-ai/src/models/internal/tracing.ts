/**
 * `traceChatClient(client, trace, meta)` wraps a `ChatClient` so every `complete`/`stream` is one
 * `chat <model>` child of `trace` with usage: the model half of the tracing seam, beside the
 * client it wraps. The span machinery itself (`withAgentTrace`, `tracerFor`, the recorder) is
 * kit-core's observability (`observability/internal/tracing.ts`).
 */
import type { TraceHandle, Tracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { ChatClient, ChatParams, ChatResult } from '../types'
import { redactImages } from './images'

export interface TraceClientMeta {
  provider: string
  /**
   * Kept as the span's generation-name attribute (kit-core's `observability/internal/recorder.ts`); the
   * span itself is `chat <model>` per semconv.
   */
  name?: string
}

/** What a span keeps of a call's request: an image as its type and size, never its bytes or URL. */
function generationInput(params: ChatParams) {
  return {
    system: params.system,
    messages: redactImages(params.messages),
    tools: params.tools?.map(t => t.name),
  }
}

/**
 * Wrap a client so each call emits a `chat <model>` child of `trace`. Unchanged when tracing is
 * off. A call with `privacy: 'strict'` is a span with no content, whatever the capture setting.
 */
export function traceChatClient(
  client: ChatClient,
  trace: TraceHandle,
  meta: TraceClientMeta,
  tracer?: Tracer
): ChatClient {
  if (tracer && !tracer.enabled) return client
  const name = meta.name ?? `${meta.provider}.messages`
  const record = (params: ChatParams, startTime: Date, result?: ChatResult, error?: unknown) => {
    // A strict call is recorded without its prompt or completion: never kept, so no sink —
    // the OTLP export, `ai_spans`, an app's own — can be handed them.
    const strict = params.privacy === 'strict'
    trace.generation({
      name,
      model: result?.model ?? params.model,
      provider: meta.provider,
      input: strict ? undefined : generationInput(params),
      output: strict ? undefined : result?.content,
      ...(strict && { content: false as const }),
      usage: result?.usage,
      startTime,
      endTime: new Date(),
      level: error ? 'ERROR' : 'DEFAULT',
      statusMessage: error ? (error instanceof Error ? error.message : String(error)) : undefined,
      metadata: { maxTokens: params.maxTokens, stopReason: result?.stopReason },
      ...(params.toolNumbers && {
        tools: { ...params.toolNumbers, sent: params.tools?.length ?? 0 },
      }),
    })
  }
  return {
    provider: client.provider,
    countTokens: client.countTokens?.bind(client),
    async complete(params) {
      const startTime = new Date()
      try {
        const result = await client.complete(params)
        record(params, startTime, result)
        return result
      } catch (err) {
        record(params, startTime, undefined, err)
        throw err
      }
    },
    async *stream(params) {
      const startTime = new Date()
      let result: ChatResult | undefined
      try {
        for await (const delta of client.stream(params)) {
          if (delta.type === 'end') result = delta.result
          yield delta
        }
        record(params, startTime, result)
      } catch (err) {
        record(params, startTime, result, err)
        throw err
      }
    },
  }
}
