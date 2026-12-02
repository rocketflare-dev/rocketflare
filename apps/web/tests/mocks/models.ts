/**
 * A neutral `ModelRuntime` and `DocumentConverter` (`src/platform/types.ts`) that record what they
 * were asked — the fakes for tests of platform-neutral AI code (the resolver, the adapters, the
 * converter path), which never needs a Workers AI binding. `RecordingModelRuntime.runs` holds every
 * `run` in call order and answers like the binding fake does (a chat reply, a unit vector per text
 * keyed by its length, an order-keeping rerank) unless `respond` is replaced; `RecordingConverter.conversions` holds
 * every file it was handed and answers markdown made of the file's text unless `answer` is replaced.
 */
import { DOCUMENT_UPLOAD_TYPES } from '@rocketflare/shared/ai/embeddings'
import type {
  DocumentConverter,
  MarkdownConversion,
  MarkdownDocumentInput,
  ModelRuntime,
} from '@/platform/types'

/** A 1024-wide unit vector with its one non-zero entry at `seed`: deterministic, never zero. */
const unitVector = (seed: number) =>
  Array.from({ length: 1024 }, (_, i) => (i === seed % 1024 ? 1 : 0))

export class RecordingModelRuntime implements ModelRuntime {
  readonly runs: { model: string; inputs: Record<string, unknown> }[] = []

  /** Default answers by input shape: chat (`messages`), rerank (`contexts`), embeddings (`text`). */
  respond: (model: string, inputs: Record<string, unknown>) => unknown = (_model, inputs) => {
    if (Array.isArray(inputs.messages)) {
      return { response: 'ok', usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }
    }
    if (Array.isArray(inputs.contexts)) {
      const n = inputs.contexts.length
      return { response: inputs.contexts.map((_, id) => ({ id, score: 1 - id / (n + 1) })) }
    }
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
 * A scripted turn as Workers AI answers a chat call: `{ response, tool_calls, usage }`. A call's id
 * is the turn's, else `call_<call index>_<position>`; the usage defaults to 10 in, 5 out.
 */
export function workersAiChatAnswer(
  turn: ScriptedChatTurn,
  index: number,
  _inputs: Record<string, unknown>
): unknown {
  const usage = turn.usage ?? { inputTokens: 10, outputTokens: 5 }
  return {
    response: turn.text ?? '',
    tool_calls: (turn.toolCalls ?? []).map((t, i) => ({
      id: t.id ?? `call_${index}_${i}`,
      name: t.name,
      arguments: t.input,
    })),
    usage: {
      prompt_tokens: usage.inputTokens,
      completion_tokens: usage.outputTokens,
      total_tokens: usage.inputTokens + usage.outputTokens,
    },
  }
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
