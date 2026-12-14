/**
 * The CONFORMANCE suite for the runtime's own outbound email sender (`Mailer`, `platform.mailer`):
 * one body, run against every implementation a runtime hands in (`MailerImplementation`) — on
 * Cloudflare Email Sending through the `EMAIL` `send_email` binding, and the in-memory mailer the
 * test kit hands tests. It imports no runtime and no app.
 *
 * What `platform:mailer` covers: the sender a deployment names with `EMAIL_SENDER=cloudflare`.
 * Resend is kit-core's over `fetch`, the same on every runtime, and not a platform member. Which
 * sender `sendEmail` picks, the logged fallback, the subject on one line and the templates are
 * kit-core's (`packages/kit-core/tests/api/email.test.ts`).
 *
 * The callers: `sendEmail` (`@rocketflare/kit-sdk/email`), handed the mailer by the magic-link request and
 * the `email.send` job handler, which retries the job when the send rejects.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * - M1 PROMISED: `send` resolves once the runtime accepted the message, with a non-empty string
 *   `id`, and the runtime holds exactly that one message.
 * - M2 PROMISED: `to`, `subject`, `html` and `text` reach the runtime verbatim, non-ASCII text
 *   included.
 * - M3 PROMISED: a `from` of `Name <address>` reaches the runtime as that display name and
 *   address; a bare address as that address alone.
 * - M4 PROMISED: each send is one message with its own id: two sends, two messages, two ids.
 * - M5 PROMISED: a refusal rejects `send` with the runtime's error, and nothing is sent.
 * - M6 PROMISED: a message is fixed when `send` resolves: changing the object afterwards changes
 *   nothing sent.
 * - PROMISED, NOT CHECKED HERE: the message reaches the recipient's mailbox, from a sender the
 *   runtime has verified; only a live sender shows either.
 * - NOT PROMISED: the id's format; the order two concurrent sends are accepted in; more than one
 *   recipient, extra headers or attachments (no kit caller sends them); a size or rate limit; a
 *   subject on one line (the caller's job: `sendEmail` makes it so before any sender); a quoted
 *   display name (`"Acme" <a@x>`) kept verbatim.
 *
 * Cloudflare details (the kit's `tests/kit-only/platform/platform-mailer-conformance.test.ts`, "Cloudflare: …"): the
 * member is `null` without the `EMAIL` binding; the binding receives the sender as
 * `{ name, email }` or a bare string, and its `messageId` is the answer's `id`.
 */

import type { Mailer, OutgoingEmail } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** One message as it reached the runtime, the sender as `{ name?, address }`. */
export interface SentMail {
  from: { name?: string; address: string }
  to: string
  subject: string
  html: string
  text: string
}

/** A fresh mailer, and the probes its interface hides. */
export interface MailerInstance {
  readonly mailer: Mailer
  /** Every message the runtime accepted, in order. */
  sent(): SentMail[]
  /** Make every later send be refused with `error`. */
  refuse(error: Error): void
}

/** What a runtime hands the mailer suite. */
export interface MailerImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  /** A fresh mailer that has sent nothing. */
  create(): MailerInstance
}

/** Frozen: an implementation that wrote to the caller's object would change every later test. */
const MESSAGE: Readonly<OutgoingEmail> = Object.freeze({
  from: 'Acme Ops <noreply@mail.example.test>',
  to: 'ada+receipts@example.org',
  subject: 'Your receipt — £42.00, 3 × café',
  html: '<p>Receipt <b>£42.00</b> — café</p>',
  text: 'Receipt £42.00 — café',
})

export const describeMailer = conformance(
  'platform:mailer',
  (implementation: MailerImplementation) => `mailer: ${implementation.name}`,
  implementation => {
    it('M1 send resolves with an id once accepted, and the runtime holds that one message', async () => {
      const instance = implementation.create()
      expect(instance.sent()).toEqual([])
      const { id } = await instance.mailer.send(MESSAGE)
      expect(typeof id).toBe('string')
      expect(id).not.toBe('')
      expect(instance.sent()).toHaveLength(1)
    })

    it('M2 to, subject, html and text arrive verbatim, non-ASCII included', async () => {
      const instance = implementation.create()
      await instance.mailer.send(MESSAGE)
      const [sent] = instance.sent()
      expect(sent).toMatchObject({
        to: MESSAGE.to,
        subject: MESSAGE.subject,
        html: MESSAGE.html,
        text: MESSAGE.text,
      })
    })

    it('M3 the sender arrives as its display name and address, or a bare address', async () => {
      const instance = implementation.create()
      await instance.mailer.send(MESSAGE)
      await instance.mailer.send({ ...MESSAGE, from: 'noreply@mail.example.test' })
      expect(instance.sent().map(m => m.from)).toEqual([
        { name: 'Acme Ops', address: 'noreply@mail.example.test' },
        { address: 'noreply@mail.example.test' },
      ])
    })

    it('M4 two sends are two messages with two ids', async () => {
      const instance = implementation.create()
      const first = await instance.mailer.send(MESSAGE)
      const second = await instance.mailer.send({ ...MESSAGE, to: 'grace@example.org' })
      expect(first.id).not.toBe(second.id)
      expect(instance.sent().map(m => m.to)).toEqual([MESSAGE.to, 'grace@example.org'])
    })

    it('M5 a refusal rejects send with the runtime’s error, and nothing is sent', async () => {
      const instance = implementation.create()
      const refusal = new Error('E_SENDER_NOT_VERIFIED: sender domain is not onboarded')
      instance.refuse(refusal)
      await expect(instance.mailer.send(MESSAGE)).rejects.toBe(refusal)
      expect(instance.sent()).toEqual([])
    })

    it('M6 a message is fixed when send resolves: changing it afterwards changes nothing sent', async () => {
      const instance = implementation.create()
      const message = { ...MESSAGE }
      await instance.mailer.send(message)
      message.subject = 'changed'
      message.to = 'someone-else@example.org'
      expect(instance.sent()[0]).toMatchObject({ to: MESSAGE.to, subject: MESSAGE.subject })
    })
  }
)
