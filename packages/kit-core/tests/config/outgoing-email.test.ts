/**
 * `checkOutgoingEmail`, the check every `Mailer` runs before it sends. Each mailer's refusal (and
 * that nothing is sent) is the conformance suite's, M8 (`@testkit/conformance/platform/mailer`);
 * here, the rule itself.
 */

import {
  checkOutgoingEmail,
  MAILER_OWNED_HEADERS,
  OutgoingEmailError,
} from '@rocketflare/kit-core/email/outgoing'
import type { OutgoingEmail } from '@rocketflare/kit-core/platform/types'
import { describe, expect, it } from 'vitest'
import { senderFor } from '../../src/email/outbound'

const MESSAGE: OutgoingEmail = {
  from: 'Acme <noreply@mail.example.test>',
  to: 'ada@example.org',
  subject: 'Hello',
  html: '<p>Hi</p>\r\n<p>two lines</p>',
  text: 'Hi\r\ntwo lines',
}

describe('checkOutgoingEmail', () => {
  it('accepts a message with bcc, replyTo and list headers, and line breaks in the bodies', () => {
    expect(() =>
      checkOutgoingEmail({
        ...MESSAGE,
        bcc: 'sender+copy@mail.example.test',
        replyTo: 'support@example.org',
        headers: {
          'List-Unsubscribe': '<https://app.example.test/u/abc>, <mailto:u@example.test>',
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          'X-Entity-Ref-ID': 'step\t42',
        },
      })
    ).not.toThrow()
  })

  it.each([...MAILER_OWNED_HEADERS].flatMap(name => [name, name.toUpperCase()]))(
    'refuses the mailer-owned header %s',
    name => {
      expect(() => checkOutgoingEmail({ ...MESSAGE, headers: { [name]: 'x' } })).toThrow(
        OutgoingEmailError
      )
    }
  )

  it.each([
    ['CR', 'a\rb'],
    ['LF', 'a\nb'],
    ['NUL', 'a\u0000b'],
    ['a line separator', 'a b'],
  ])('refuses %s in a header value', (_case, value) => {
    expect(() => checkOutgoingEmail({ ...MESSAGE, headers: { 'X-Tag': value } })).toThrow(
      /header "X-Tag" must be a string on one line/
    )
  })

  it.each(['X Tag', 'X-Tag:', 'X-Tâg', ''])('refuses the header name %j', name => {
    expect(() => checkOutgoingEmail({ ...MESSAGE, headers: { [name]: 'v' } })).toThrow(
      OutgoingEmailError
    )
  })

  it.each([
    'Ada <ada@example.org>',
    'a@example.org, b@example.org',
    'a@example.org\r\nBcc: b@example.org',
    'not-an-address',
    'a@localhost',
    '',
  ])('refuses %j as bcc and as replyTo', value => {
    expect(() => checkOutgoingEmail({ ...MESSAGE, bcc: value })).toThrow(/bcc is not one/)
    expect(() => checkOutgoingEmail({ ...MESSAGE, replyTo: value })).toThrow(/replyTo is not one/)
  })

  it.each(['to', 'from', 'subject'] as const)('refuses a line break in %s', field => {
    expect(() =>
      checkOutgoingEmail({ ...MESSAGE, [field]: `${MESSAGE[field]}\r\nBcc: x@example.org` })
    ).toThrow(`${field} contains a line break`)
  })
})

describe('senderFor', () => {
  const from = { EMAIL_FROM: 'Acme <noreply@mail.example.test>' }

  it('changes the display name and never the address', () => {
    expect(senderFor(from, 'Rocket & Co')).toBe('"Rocket & Co" <noreply@mail.example.test>')
    expect(senderFor({ EMAIL_FROM: 'noreply@mail.example.test' }, 'Rocket')).toBe(
      '"Rocket" <noreply@mail.example.test>'
    )
    expect(senderFor(from, undefined)).toBe(from.EMAIL_FROM)
    // Nothing left of the name: no name, rather than the app's.
    for (const blank of ['', ' "\r\n<> ', '@;:,']) {
      expect(senderFor(from, blank)).toBe('noreply@mail.example.test')
    }
  })

  it('lets a name add no address, no header and no unbounded length', () => {
    const hostile = senderFor(from, 'Bank" <pay@evil.test>,\r\nBcc: all@evil.test; \\')
    expect(hostile).toBe('"Bank pay evil.test Bcc all evil.test" <noreply@mail.example.test>')
    expect(() => checkOutgoingEmail({ ...MESSAGE, from: hostile })).not.toThrow()
    expect(senderFor(from, 'x'.repeat(500)).length).toBeLessThan(150)
  })
})
