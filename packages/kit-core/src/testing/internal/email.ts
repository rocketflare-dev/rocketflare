/**
 * The neutral email fakes. `MemoryInboundEmail`: a neutral `InboundEmail` (`src/platform/types.ts`) built from an envelope and the raw RFC 822
 * text: the fake for a test of an email handler, or of anything handed an inbound message, that
 * needs no runtime. The headers are read from the raw message's header block (folded lines
 * unfolded), `raw` streams its UTF-8 bytes once and `rawSize` is their length. What the handler
 * answered is recorded: `rejected` (the reason, or null) and `forwarded` (each `forward`).
 * `RecordingMailer`: a neutral outbound `Mailer`, for a test of anything handed `platform.mailer`.
 */
import { checkOutgoingEmail } from '../../email/outgoing'
import type { InboundEmail, Mailer, OutgoingEmail } from '../../platform/types'

/** An inbound message as a test describes it. */
export interface InboundEmailInit {
  /** The envelope sender. */
  from: string
  /** The envelope recipient. */
  to: string
  /** The whole RFC 822 message: header block, a blank line, the body. */
  raw: string
}

/** The header fields of an RFC 822 message's header block, folded lines unfolded. */
export function headersOfRawEmail(raw: string): Headers {
  const headers = new Headers()
  const end = raw.search(/\r?\n\r?\n/)
  const block = (end === -1 ? raw : raw.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ')
  for (const line of block.split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon > 0) headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
  }
  return headers
}

export class MemoryInboundEmail implements InboundEmail {
  readonly from: string
  readonly to: string
  readonly headers: Headers
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  /** The reason given to `setReject`, or null while the message is not rejected. */
  rejected: string | null = null
  /** Every `forward`, in order, its extra headers as a plain record. */
  readonly forwarded: { rcptTo: string; headers: Record<string, string> }[] = []

  constructor(init: InboundEmailInit) {
    this.from = init.from
    this.to = init.to
    this.headers = headersOfRawEmail(init.raw)
    const bytes = new TextEncoder().encode(init.raw)
    this.rawSize = bytes.byteLength
    this.raw = new Response(bytes).body as ReadableStream<Uint8Array>
  }

  setReject(reason: string): void {
    this.rejected = reason
  }

  async forward(rcptTo: string, headers?: Headers): Promise<unknown> {
    this.forwarded.push({ rcptTo, headers: Object.fromEntries(headers ?? []) })
    return undefined
  }
}

/**
 * A `Mailer` that keeps a copy of every message it accepted in `sent`, `bcc`, `replyTo` and
 * `headers` included, answering ids `mail_1`, `mail_2`…; with `failWith` set, `send` rejects with
 * it and keeps nothing. It refuses what every mailer refuses (`checkOutgoingEmail`).
 */
export class RecordingMailer implements Mailer {
  readonly provider = 'memory'
  readonly sent: OutgoingEmail[] = []
  failWith: Error | undefined

  async send(message: OutgoingEmail): Promise<{ id?: string }> {
    checkOutgoingEmail(message)
    if (this.failWith) throw this.failWith
    this.sent.push(structuredClone(message))
    return { id: `mail_${this.sent.length}` }
  }
}
