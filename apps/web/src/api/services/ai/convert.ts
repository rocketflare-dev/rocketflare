/**
 * Document → text for the knowledge base (uploads). Text-like types (`kind: 'text'` in
 * `DOCUMENT_UPLOAD_TYPES`) are decoded as UTF-8 here and never need a model. Everything else goes
 * through the platform's `converter` (on Cloudflare, Workers AI Markdown Conversion over the
 * `AI` binding — PDF, Word, Excel, OpenDocument, HTML, XML). The converter is OPTIONAL in code:
 * without it a binary upload is a 503 `conversion_not_configured` at the route (before any byte is stored),
 * text uploads keep working. Conversion of documents is free on Workers AI (images, which the
 * allowlist excludes, are the billed case), so removing `[ai]` stays the only spend switch.
 *
 * `ConversionFailedError` is PERMANENT (the platform answered `format: 'error'` — a corrupt or
 * unsupported file); anything thrown by the converter itself is transient and left for the queue's
 * retry.
 */
import { resolveDocumentUploadType } from '@rocketflare/shared/ai/embeddings'
import type { Platform } from '../../../platform/types'
import type { MarkdownDocumentInput } from './types'

export class ConversionFailedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConversionFailedError'
  }
}

/** `true` when the content type needs `toMarkdown`; `false` for text-like types decoded inline. */
export function needsConversion(contentType: string): boolean {
  return resolveDocumentUploadType('', contentType)?.kind === 'convert'
}

/** `true` when this server can convert binary uploads (the platform has a `converter`). */
export function canConvert(platform: Pick<Platform, 'converter'>): boolean {
  return platform.converter !== null
}

/** UTF-8 decode with the BOM dropped and CRLF normalised — what a pasted text would look like. */
export async function decodeText(blob: Blob): Promise<string> {
  const text = new TextDecoder('utf-8', { ignoreBOM: false }).decode(await blob.arrayBuffer())
  return text.replace(/\r\n?/g, '\n')
}

export interface ConversionResult {
  text: string
  /** `text` for the inline decode, otherwise what the platform answered. */
  format: 'text' | 'markdown'
}

/**
 * Turn one stored upload into indexable text. Throws `ConversionFailedError` for a permanent
 * platform refusal, or `Error('conversion_not_configured')` when a binary type meets a Worker
 * without a converter (the route pre-checks this; the job hits it only after a config change).
 */
export async function convertToText(
  platform: Pick<Platform, 'converter'>,
  input: MarkdownDocumentInput & { contentType: string }
): Promise<ConversionResult> {
  if (!needsConversion(input.contentType)) {
    return { text: await decodeText(input.blob), format: 'text' }
  }
  const converter = platform.converter
  if (!converter)
    throw new ConversionFailedError('Document conversion is not configured on this server')
  const result = await converter.convert({ name: input.name, blob: input.blob })
  if (result.format === 'error') {
    throw new ConversionFailedError(`Conversion failed: ${result.error}`)
  }
  return { text: result.data, format: result.format }
}
