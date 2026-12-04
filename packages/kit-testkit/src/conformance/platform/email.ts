/**
 * The CONFORMANCE suite for an inbound email message (`InboundEmail`), as the runtime hands it to
 * a unit's email handler: one body, run against every implementation a runtime hands in
 * (`EmailImplementation`) — on Cloudflare the message Email Routing hands the Worker's `email`
 * entry, delivered through that entry (`emailHandler`) to a handler, and the in-memory message the
 * test kit hands handler tests. It imports no runtime and no app.
 *
 * What `platform:email` covers, and what it does not: the INBOUND message is the platform seam
 * (Cloudflare's `ForwardableEmailMessage` is one `InboundEmail`). Which handler a message reaches
 * (the recipient's local part, the catch-all, the bounce of an address nobody claims) and the
 * handler's context are kit-core's dispatch, the same on every runtime
 * (`packages/kit-core/tests/api/email-inbound.test.ts`). Outbound email is another contract: the runtime's own
 * sender, `platform:mailer` (`./mailer.ts`); Resend is kit-core over `fetch`, with no runtime
 * dependency.
 *
 * The callers: a unit's `emailHandlers` (the inbox plugin's receiver stores `raw`, reads the
 * headers and decides the tenant from the recipient), and the dispatch, which reads `to` and calls
 * `setReject` for a recipient nobody claims.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * - E1 PROMISED: `from` and `to` are the ENVELOPE sender and recipient as delivered, a
 *   `+subaddress` included, whatever the message's own `From:` and `To:` headers say.
 * - E2 PROMISED: `headers` is a `Headers` holding the message's header fields, names read
 *   case-insensitively, a folded field unfolded.
 * - E3 PROMISED: `raw` streams the whole message, byte for byte (non-ASCII text included), and
 *   `rawSize` is its length in bytes.
 * - E4 PROMISED: `setReject(reason)` bounces the message with that reason.
 * - E5 PROMISED: `forward(rcptTo, headers?)` resolves once the message is handed on to `rcptTo`,
 *   with the extra headers given.
 * - PROMISED, NOT CHECKED HERE: the bounce is a permanent SMTP error the sender sees, and a
 *   forward reaches its destination; only a live mail route shows either.
 * - NOT PROMISED: reading `raw` twice (it is one stream); what `forward` resolves to; which
 *   destinations and extra headers a runtime accepts on a forward (Cloudflare forwards only to a
 *   verified destination address); a size limit (Cloudflare's is 25 MiB); `reply` and any other
 *   member of a runtime's own message.
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-email.test.ts`, "Cloudflare: …"): the `email` entry
 * hands the handler the runtime's own message object, not a copy, so a plugin's handler may use a
 * member the neutral type does not name (`reply`).
 */

import type { InboundEmail } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** One inbound message as the suite describes it. */
export interface InboundEmailSpec {
  /** The envelope sender. */
  from: string
  /** The envelope recipient. */
  to: string
  /** The whole RFC 822 message. */
  raw: string
}

/** A message as a handler received it, and what the handler's answers did. */
export interface DeliveredEmail {
  /** The message the handler was handed. */
  readonly message: InboundEmail
  /** The reason the message was bounced with, or null. */
  rejected(): string | null
  /** Every forward, in order, its extra headers as a record. */
  forwarded(): { rcptTo: string; headers: Record<string, string> }[]
}

/** What a runtime hands the email suite. */
export interface EmailImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  /** Deliver `spec` to a handler as the runtime does; answers what the handler received. */
  deliver(spec: InboundEmailSpec): Promise<DeliveredEmail>
}

const RAW = [
  'From: "Ada Lovelace" <ada@example.org>',
  'To: team@example.com',
  'Subject: Quarterly receipts',
  'Message-ID: <q3-receipts@example.org>',
  'X-Long-Header: first part',
  '  and the folded rest',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Receipts attached — £42.00, 3 × café.',
  '',
].join('\r\n')

const SPEC: InboundEmailSpec = {
  from: 'bounces+ada=example.org@mailer.example.org',
  to: 'receipts+t-1@example.com',
  raw: RAW,
}

export const describeEmail = conformance(
  'platform:email',
  (implementation: EmailImplementation) => `email: ${implementation.name}`,
  implementation => {
    it('E1 from and to are the envelope addresses, never the headers', async () => {
      const { message } = await implementation.deliver(SPEC)
      expect(message.from).toBe('bounces+ada=example.org@mailer.example.org')
      expect(message.to).toBe('receipts+t-1@example.com')
    })

    it('E2 headers hold the message’s fields, case-insensitive, folded fields unfolded', async () => {
      const { message } = await implementation.deliver(SPEC)
      expect(message.headers).toBeInstanceOf(Headers)
      expect(message.headers.get('subject')).toBe('Quarterly receipts')
      expect(message.headers.get('SUBJECT')).toBe('Quarterly receipts')
      expect(message.headers.get('message-id')).toBe('<q3-receipts@example.org>')
      expect(message.headers.get('to')).toBe('team@example.com')
      expect(message.headers.get('x-long-header')).toBe('first part and the folded rest')
    })

    it('E3 raw is the whole message byte for byte, rawSize its length in bytes', async () => {
      const { message } = await implementation.deliver(SPEC)
      const bytes = new Uint8Array(await new Response(message.raw).arrayBuffer())
      const expected = new TextEncoder().encode(RAW)
      expect(bytes).toEqual(expected)
      expect(message.rawSize).toBe(expected.byteLength)
      expect(message.rawSize).toBeGreaterThan(RAW.length) // £, ×, é and — are multi-byte
    })

    it('E4 setReject bounces the message with the reason given', async () => {
      const delivered = await implementation.deliver(SPEC)
      expect(delivered.rejected()).toBeNull()
      delivered.message.setReject('Unknown recipient')
      expect(delivered.rejected()).toBe('Unknown recipient')
    })

    it('E5 forward resolves once the message is handed on, with the extra headers', async () => {
      const delivered = await implementation.deliver(SPEC)
      expect(delivered.forwarded()).toEqual([])
      await delivered.message.forward('archive@example.com')
      await delivered.message.forward(
        'audit@example.com',
        new Headers({ 'X-Forwarded-By': 'receipts' })
      )
      expect(delivered.forwarded()).toEqual([
        { rcptTo: 'archive@example.com', headers: {} },
        { rcptTo: 'audit@example.com', headers: { 'x-forwarded-by': 'receipts' } },
      ])
    })
  }
)
