/**
 * `ModelRuntime` and `DocumentConverter` over the Workers AI binding (`AI`, the toml's `[ai]`).
 * The only file that reads `AI` for the kit; kit code holds `platform.ai` / `platform.converter`
 * and never sees the binding. The adapters that shape a model's inputs and answers (chat,
 * embeddings, rerank) stay in kit-ai's `models/`, written against `ModelRuntime`.
 *
 * Both answer `null` without the binding: a copy that removed `[ai]` from both tomls (the
 * zero-spend switch), a local run under `DEV_WORKERS_AI=off` (`packages/kit-tools/src/setup/dev-ai.mjs`), a test env
 * without it. The resolver then falls through to the keyed providers and, with none, to the 503.
 */
import { DOCUMENT_UPLOAD_TYPES } from '@rocketflare/kit-contracts/ai/embeddings'
import type {
  DocumentConverter,
  MarkdownConversion,
  MarkdownDocumentInput,
  ModelRuntime,
} from '@rocketflare/kit-core/platform/types'

/** The binding as this file uses it. */
export interface AiBindings {
  AI?: Ai
}

/**
 * The two calls the kit makes on the binding. `Ai`'s own `run` is generic per model and its
 * `toMarkdown` overloaded on arrays; the kit calls one model by name and converts one file.
 */
interface WorkersAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>
  toMarkdown?(document: MarkdownDocumentInput): Promise<MarkdownConversion>
}

/**
 * The upload types Workers AI Markdown Conversion reads: every `convert`-kind document type
 * (PDF, Word, Excel, OpenDocument, HTML, XML).
 */
export const WORKERS_AI_CONVERTER_TYPES: ReadonlySet<string> = new Set(
  Object.entries(DOCUMENT_UPLOAD_TYPES)
    .filter(([, entry]) => entry.kind === 'convert')
    .map(([contentType]) => contentType)
)

function bindingOf(env: AiBindings): WorkersAiBinding | null {
  return (env.AI as WorkersAiBinding | undefined) ?? null
}

/**
 * The hosted models, or `null` without the binding. The binding already has `ModelRuntime`'s
 * shape, so the member IS the binding: a test's `RecordingAi` behind `AI` records every call.
 */
export function cloudflareAi(env: AiBindings): ModelRuntime | null {
  return bindingOf(env)
}

/**
 * Document → markdown through `AI.toMarkdown`, or `null` when the binding is absent or has no
 * `toMarkdown` (a stub that only runs models): binary uploads are then refused with 503
 * `conversion_not_configured`, text uploads still index.
 */
export function cloudflareConverter(env: AiBindings): DocumentConverter | null {
  const ai = bindingOf(env)
  if (!ai || typeof ai.toMarkdown !== 'function') return null
  return {
    contentTypes: WORKERS_AI_CONVERTER_TYPES,
    convert: document =>
      (ai.toMarkdown as NonNullable<WorkersAiBinding['toMarkdown']>).call(ai, document),
  }
}
