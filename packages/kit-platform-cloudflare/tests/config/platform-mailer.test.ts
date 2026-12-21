/**
 * The Cloudflare mailer over the `EMAIL` `send_email` binding: what every mailer promises is the
 * conformance suite's (`@testkit/conformance/platform/mailer`). Here, the builder the binding
 * receives: `bcc`, `replyTo` and `headers` in its own shape, absent when not given, and nothing
 * when the message is refused.
 */
import { describe, expect, it } from 'vitest'
import { cloudflareMailer } from '../../src/mailer'
import { RecordingSendEmail } from '../../src/testing/internal/bindings'

const MESSAGE = {
  from: 'Acme <noreply@mail.example.test>',
  to: 'ada@example.org',
  subject: 'Hello',
  html: '<p>Hi</p>',
  text: 'Hi',
}

describe('cloudflareMailer', () => {
  it('passes bcc, replyTo and headers to the binding, and omits them when not given', async () => {
    const binding = new RecordingSendEmail()
    const mailer = cloudflareMailer({ EMAIL: binding })
    const headers = { 'List-Unsubscribe': '<https://app.example.test/u/abc>' }
    await mailer?.send({
      ...MESSAGE,
      bcc: 'copy@mail.example.test',
      replyTo: 'r@example.org',
      headers,
    })
    await mailer?.send(MESSAGE)
    const from = { name: 'Acme', email: 'noreply@mail.example.test' }
    expect(binding.sent).toEqual([
      { ...MESSAGE, from, bcc: 'copy@mail.example.test', replyTo: 'r@example.org', headers },
      { ...MESSAGE, from },
    ])
  })

  it('refuses a header the mailer owns before the binding is called', async () => {
    const binding = new RecordingSendEmail()
    const mailer = cloudflareMailer({ EMAIL: binding })
    await expect(
      mailer?.send({ ...MESSAGE, headers: { 'Content-Type': 'text/plain' } })
    ).rejects.toThrow(/header "Content-Type" is set by the mailer/)
    expect(binding.sent).toEqual([])
  })
})
