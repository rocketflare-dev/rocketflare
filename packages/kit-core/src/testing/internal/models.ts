/**
 * A neutral `ModelRuntime` and `DocumentConverter` (`src/platform/types.ts`) that record what they
 * were asked — the fakes for tests of platform-neutral AI code (the resolver, the adapters, the
 * converter path), which never needs a Workers AI binding. `RecordingModelRuntime.runs` holds every
 * `run` in call order and answers like the binding fake does (a chat reply, a unit vector per text
 * keyed by its length, an order-keeping rerank) unless `respond` is replaced; `RecordingConverter.conversions` holds
 * every file it was handed and answers markdown made of the file's text unless `answer` is replaced.
 */
import { DOCUMENT_UPLOAD_TYPES } from '@rocketflare/kit-contracts/ai/embeddings'
import type {
  DocumentConverter,
  MarkdownConversion,
  MarkdownDocumentInput,
  ModelRuntime,
} from '../../platform/types'

/** A 1024-wide unit vector with its one non-zero entry at `seed`: deterministic, never zero. */
const unitVector = (seed: number) =>
  Array.from({ length: 1024 }, (_, i) => (i === seed % 1024 ? 1 : 0))

export class RecordingModelRuntime implements ModelRuntime {
  readonly runs: { model: string; inputs: Record<string, unknown> }[] = []

  /**
   * Default answers by input shape: chat (`messages`; an SSE stream when `stream: true`), rerank
   * (`contexts`, in the order given, at most `top_k`), decisions (`questions`, each undecided),
   * embeddings (`text`).
   */
  respond: (model: string, inputs: Record<string, unknown>) => unknown = (_model, inputs) => {
    if (Array.isArray(inputs.messages)) return defaultChatAnswer(inputs)
    if (Array.isArray(inputs.contexts)) return rerankAnswer(inputs)
    if (inputs.questions) return decisionAnswer(inputs)
    const texts = Array.isArray(inputs.text) ? inputs.text : [String(inputs.text ?? '')]
    return { shape: [texts.length, 1024], data: texts.map(t => unitVector(String(t).length)) }
  }

  async run(model: string, inputs: Record<string, unknown>): Promise<unknown> {
    this.runs.push({ model, inputs })
    return this.respond(model, inputs)
  }

  /**
   * Script the chat model: each chat call (`inputs.messages`) is answered by the next turn, the
   * last one repeating, in Workers AI's shape; every other call keeps the default answers. Returns
   * the recorded chat calls. The binding fake's `scriptPlatformChat` answers the same turns the
   * same way.
   */
  script(turns: ScriptedChatTurn[]): ScriptedChatCall[] {
    const calls: ScriptedChatCall[] = []
    const fallback = this.respond
    this.respond = (model, inputs) => {
      if (!Array.isArray(inputs.messages)) return fallback(model, inputs)
      const index = calls.length
      calls.push({
        model,
        messages: inputs.messages,
        tools: Array.isArray(inputs.tools) ? inputs.tools : [],
      })
      return workersAiChatAnswer(turns[index] ?? turns[turns.length - 1] ?? {}, index, inputs)
    }
    return calls
  }
}

/** One answer of a scripted chat model: its text, tool calls and usage. */
export interface ScriptedChatTurn {
  text?: string
  toolCalls?: Array<{ id?: string; name: string; input: unknown }>
  usage?: { inputTokens: number; outputTokens: number }
}

/** What a scripted chat model was asked, one entry per chat call. */
export interface ScriptedChatCall {
  model: string
  messages: unknown[]
  tools: unknown[]
}

/**
 * A scripted turn as Workers AI answers a chat call. Asked without `stream`: `{ response,
 * tool_calls, usage }`. Asked with `stream: true`: a byte stream of SSE `data:` frames in the
 * OpenAI chunk shape the kit's default chat model streams — the text a word at a time, each tool
 * call as an indexed fragment naming it and one carrying its arguments, then a frame with the
 * finish reason and the usage, then `data: [DONE]`. A call's id is the turn's, else
 * `call_<call index>_<position>`; the usage defaults to 10 in, 5 out.
 */
export function workersAiChatAnswer(
  turn: ScriptedChatTurn,
  index: number,
  inputs: Record<string, unknown>
): unknown {
  const usage = turn.usage ?? { inputTokens: 10, outputTokens: 5 }
  const wireUsage = {
    prompt_tokens: usage.inputTokens,
    completion_tokens: usage.outputTokens,
    total_tokens: usage.inputTokens + usage.outputTokens,
  }
  const calls = (turn.toolCalls ?? []).map((t, i) => ({
    id: t.id ?? `call_${index}_${i}`,
    name: t.name,
    input: t.input,
  }))
  if (inputs.stream === true) return workersAiChatStream(turn.text ?? '', calls, wireUsage)
  return {
    response: turn.text ?? '',
    tool_calls: calls.map(c => ({ id: c.id, name: c.name, arguments: c.input })),
    usage: wireUsage,
  }
}

/** The fakes' default chat answer: `ok`, 3 tokens in and 1 out, streamed when asked to. */
export function defaultChatAnswer(inputs: Record<string, unknown>): unknown {
  const usage = { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 }
  if (inputs.stream === true) return workersAiChatStream('ok', [], usage)
  return { response: 'ok', usage }
}

/**
 * The fakes' rerank answer: each context scored in the order given (descending, inside [0, 1]), so
 * a fake never changes a search's order; with `top_k`, only that many, the best first.
 */
export function rerankAnswer(inputs: Record<string, unknown>): unknown {
  const contexts = Array.isArray(inputs.contexts) ? inputs.contexts : []
  const n = contexts.length
  const scored = contexts.map((_, id) => ({ id, score: 1 - id / (n + 1) }))
  const topK = typeof inputs.top_k === 'number' ? inputs.top_k : n
  return { response: scored.slice(0, topK) }
}

/**
 * The fakes' decision answer: every question undecided (an even spread), so a fake never decides
 * anything a caller acts on.
 */
export function decisionAnswer(inputs: Record<string, unknown>): unknown {
  const questions = inputs.questions as Record<string, { type: string; criteria?: object }>
  const answers = Object.entries(questions).map(([id, { type, criteria = {} }]) => {
    if (type === 'noul') return [id, { type, noul: 0.5 }]
    const keys = Object.keys(criteria)
    const probabilities = Object.fromEntries(keys.map(key => [key, 1 / keys.length]))
    const answer = type === 'choice' ? { choice: keys[0] } : { score: (keys.length - 1) / 2 }
    return [id, { type, ...answer, probabilities, confidence: 0 }]
  })
  return {
    model: inputs.model,
    answers: Object.fromEntries(answers),
    usage: { input_tokens: 10, output_tokens: 0 },
  }
}

function workersAiChatStream(
  text: string,
  calls: { id: string; name: string; input: unknown }[],
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
): ReadableStream<Uint8Array> {
  const delta = (d: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    choices: [{ index: 0, delta: d, ...extra }],
  })
  const frames: unknown[] = text
    .split(/(?<=\s)/)
    .filter(Boolean)
    .map(piece => delta({ content: piece }))
  calls.forEach((call, i) => {
    frames.push(
      delta({
        tool_calls: [
          { index: i, id: call.id, type: 'function', function: { name: call.name, arguments: '' } },
        ],
      }),
      delta({ tool_calls: [{ index: i, function: { arguments: JSON.stringify(call.input) } }] })
    )
  })
  frames.push({ ...delta({}, { finish_reason: calls.length ? 'tool_calls' : 'stop' }), usage })
  const body = `${frames.map(f => `data: ${JSON.stringify(f)}\n\n`).join('')}data: [DONE]\n\n`
  return new Response(body).body as ReadableStream<Uint8Array>
}

/** Every `convert`-kind upload type, as the Workers AI converter declares. */
const CONVERT_TYPES: ReadonlySet<string> = new Set(
  Object.entries(DOCUMENT_UPLOAD_TYPES)
    .filter(([, entry]) => entry.kind === 'convert')
    .map(([contentType]) => contentType)
)

export class RecordingConverter implements DocumentConverter {
  readonly conversions: { name: string; type: string; size: number }[] = []

  constructor(readonly contentTypes: ReadonlySet<string> = CONVERT_TYPES) {}

  answer: (document: MarkdownDocumentInput) => Promise<MarkdownConversion> = async document => ({
    name: document.name,
    mimeType: document.blob.type,
    format: 'markdown',
    tokens: Math.ceil(document.blob.size / 4),
    data: `# ${document.name}\n\n${await document.blob.text()}`,
  })

  async convert(document: MarkdownDocumentInput): Promise<MarkdownConversion> {
    this.conversions.push({
      name: document.name,
      type: document.blob.type,
      size: document.blob.size,
    })
    return this.answer(document)
  }
}
