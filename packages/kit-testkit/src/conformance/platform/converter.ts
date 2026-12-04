/**
 * The CONFORMANCE suite for the document converter (`Platform.converter`, a `DocumentConverter`):
 * one body, run against every implementation a runtime hands in (`ConverterImplementation`) — the
 * Cloudflare one over its Workers AI binding fake (`toMarkdown`), the in-memory converter the test
 * kit hands tests, and any other runtime's. It imports no runtime and no app.
 *
 * The callers: the knowledge upload checks only that a converter EXISTS before it stores a
 * `convert`-kind upload (`canConvert`: 503 `conversion_not_configured` otherwise), and the
 * `document.convert` job hands it the stored file (`convertToText`): `format: 'error'` is a
 * permanent failure (the document is `failed`, the message acked), a thrown error a transient one
 * (the queue retries).
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * - C1 PROMISED: `contentTypes` holds every `convert`-kind upload type (`DOCUMENT_UPLOAD_TYPES`):
 *   the upload admits any of them once a converter exists, without reading the set.
 * - C2 PROMISED: a document of each of those types converts: `format` `markdown` or `text`, `name`
 *   the document's, `data` a string, `tokens` a whole number, never negative.
 * - C3 PROMISED: a document the converter cannot read answers `format: 'error'` with a non-empty
 *   `error`, `name` the document's, and does not throw: the failure is permanent.
 * - C4 PROMISED: a failure of the converter itself (an outage) rejects, so the job retries.
 * - C5 PROMISED: conversions are independent: several at once each answer their own document.
 * - PROMISED, NOT CHECKED HERE: the markdown holds the document's text (only the real converter
 *   reads a real PDF; the fakes decode the bytes as text), and `tokens` estimates its length.
 * - NOT PROMISED: `mimeType` equal to the blob's type (Workers AI answers what it detected); a
 *   type outside `contentTypes`; the markdown's layout.
 *
 * The documents are the implementation's to give (`document(type)`): the suite cannot carry a real
 * PDF, Word and spreadsheet file, and a runtime whose converter is a real library needs real ones.
 * A fake reads any bytes, so its documents are text typed as the content type.
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-ai.test.ts`, "Cloudflare: …"): the converter is the
 * `AI` binding's `toMarkdown`, called on the binding; `null` without the binding or when it has no
 * `toMarkdown`; `contentTypes` is exactly the `convert`-kind upload types.
 */
import { DOCUMENT_UPLOAD_TYPES } from '@rocketflare/kit-contracts/ai/embeddings'
import type { DocumentConverter } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** A fresh converter, and how the suite steers what the next conversion meets. */
export interface ConverterInstance {
  readonly converter: DocumentConverter
  /** The next conversions answer `format: 'error'` with `reason`, as for a corrupt file. */
  refuse(reason: string): void
  /** The next conversions reject with `error`, as the converter's outage does. */
  fail(error: Error): void
}

/** What a runtime hands the converter suite. */
export interface ConverterImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  create(): ConverterInstance
  /** A readable document of `contentType` holding the given text. */
  document(contentType: string, text: string): Blob
}

/** Every upload type the knowledge base converts, as the upload route admits them. */
const CONVERT_TYPES = Object.entries(DOCUMENT_UPLOAD_TYPES)
  .filter(([, entry]) => entry.kind === 'convert')
  .map(([contentType]) => contentType)

export const describeConverter = conformance(
  'platform:converter',
  (implementation: ConverterImplementation) => `converter: ${implementation.name}`,
  implementation => {
    const create = () => implementation.create()

    it('C1 declares every convert-kind upload type', () => {
      const { converter } = create()
      for (const type of CONVERT_TYPES) expect(converter.contentTypes.has(type)).toBe(true)
    })

    for (const type of CONVERT_TYPES) {
      it(`C2 converts a ${type} document`, async () => {
        const { converter } = create()
        const blob = implementation.document(type, 'Annual leave is 25 days.')
        const out = await converter.convert({ name: 'policy-document', blob })
        expect(out.name).toBe('policy-document')
        expect(['markdown', 'text']).toContain(out.format)
        if (out.format === 'error') return
        expect(typeof out.data).toBe('string')
        expect(Number.isInteger(out.tokens)).toBe(true)
        expect(out.tokens).toBeGreaterThanOrEqual(0)
      })
    }

    it('C3 answers an unreadable document with format error, never a throw', async () => {
      const { converter, refuse } = create()
      refuse('The file is corrupt')
      const blob = implementation.document('application/pdf', 'whatever')
      const out = await converter.convert({ name: 'broken.pdf', blob })
      expect(out).toMatchObject({ name: 'broken.pdf', format: 'error' })
      expect(out.format === 'error' && out.error.length > 0).toBe(true)
    })

    it('C4 rejects when the converter itself fails', async () => {
      const { converter, fail } = create()
      const outage = new Error('converter unavailable')
      fail(outage)
      const blob = implementation.document('application/pdf', 'whatever')
      await expect(converter.convert({ name: 'a.pdf', blob })).rejects.toBe(outage)
    })

    it('C5 answers each of several concurrent conversions with its own document', async () => {
      const { converter } = create()
      const names = ['a.pdf', 'b.docx', 'c.html']
      const types = [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/html',
      ]
      const out = await Promise.all(
        names.map((name, i) =>
          converter.convert({
            name,
            blob: implementation.document(types[i] as string, `document ${name}`),
          })
        )
      )
      expect(out.map(o => o.name)).toEqual(names)
    })
  }
)
