/**
 * The check every `Mailer` runs before it hands a message to its sender (`checkOutgoingEmail`), so
 * an app's `bcc`, `replyTo` and `headers` cannot inject a header or a recipient whichever runtime
 * sends it. A leaf: a runtime's mailer imports it without reading the rest of kit-core's email.
 */
import type { OutgoingEmail } from '../platform/types'

/** A message a mailer refuses before sending: `send` rejects with it and nothing is sent. */
export class OutgoingEmailError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OutgoingEmailError'
  }
}

/**
 * Headers the mailer writes from the message's own fields, or the transport writes: an entry in
 * `headers` may not name one, in any case.
 */
export const MAILER_OWNED_HEADERS: ReadonlySet<string> = new Set([
  'from',
  'sender',
  'to',
  'cc',
  'bcc',
  'reply-to',
  'subject',
  'date',
  'message-id',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
  'content-disposition',
  'return-path',
  'received',
  'dkim-signature',
])

/** RFC 5322 field name: printable ASCII but `:`. */
const HEADER_NAME = /^[!-9;-~]+$/
/** A line break, or any control character but a tab: a value that would start a new header. */
const BREAKS_LINE = /(?!\t)[\p{Cc}\u2028\u2029]/u
/** One bare address: `local@domain.tld`, nothing a header could split on. */
const ADDRESS = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]+$/

/**
 * Refuse a message no mailer may send: a line break in `to`, `from`, `subject` or a header value;
 * a `bcc` or `replyTo` that is not one bare address; a header name that is not a field name or
 * that the mailer owns. Throws `OutgoingEmailError` naming the field.
 */
export function checkOutgoingEmail(message: OutgoingEmail): void {
  for (const field of ['to', 'from', 'subject'] as const) {
    if (BREAKS_LINE.test(message[field])) refuse(`${field} contains a line break`)
  }
  for (const field of ['bcc', 'replyTo'] as const) {
    const value = message[field]
    if (value !== undefined && !ADDRESS.test(value)) {
      refuse(`${field} is not one email address`)
    }
  }
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    if (!HEADER_NAME.test(name)) refuse(`header name "${name}" is not a valid field name`)
    if (MAILER_OWNED_HEADERS.has(name.toLowerCase())) {
      refuse(`header "${name}" is set by the mailer: use the message's own field`)
    }
    if (typeof value !== 'string' || BREAKS_LINE.test(value)) {
      refuse(`header "${name}" must be a string on one line`)
    }
  }
}

function refuse(reason: string): never {
  throw new OutgoingEmailError(`Outgoing email refused: ${reason}`)
}
