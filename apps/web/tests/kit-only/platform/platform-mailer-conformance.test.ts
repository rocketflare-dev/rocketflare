/**
 * The outbound mailer conformance suite (`@testkit/conformance/platform/mailer`) over the kit's two
 * implementations: the Cloudflare one — `cloudflarePlatform(env, config).mailer` over the `EMAIL`
 * `send_email` binding fake (`RecordingSendEmail`), read back from what the binding received — and
 * the in-memory mailer the test kit hands tests (`RecordingMailer`), which keeps each message as
 * given (its `from` read back as the `Name <address>` it is written in). Then what is Cloudflare's
 * alone.
 */

import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import { createTestEnv, RecordingSendEmail } from '@rocketflare/kit-testkit/fixtures/bindings'
import { RecordingMailer } from '@rocketflare/kit-testkit/unit'
import {
  describeMailer,
  type MailerImplementation,
  type SentMail,
} from '@testkit/conformance/platform/mailer'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'

function cloudflareMailerOver(binding: RecordingSendEmail | undefined) {
  const env = createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL: binding })
  return cloudflarePlatform(env, loadConfig(env)).mailer
}

const cloudflare: MailerImplementation = {
  name: 'Cloudflare Email Sending',
  create() {
    const binding = new RecordingSendEmail()
    const mailer = cloudflareMailerOver(binding)
    if (!mailer) throw new Error('no mailer over the EMAIL binding')
    return {
      mailer,
      sent: () =>
        binding.sent.map(m => ({
          from:
            typeof m.from === 'string'
              ? { address: m.from }
              : { name: m.from.name, address: m.from.email },
          to: String(m.to),
          subject: m.subject,
          html: m.html ?? '',
          text: m.text ?? '',
          ...(m.bcc !== undefined && { bcc: String(m.bcc) }),
          ...(m.replyTo !== undefined && { replyTo: String(m.replyTo) }),
          ...(m.headers !== undefined && { headers: m.headers }),
        })),
      refuse: error => {
        binding.failWith = error
      },
    }
  },
}

/** `Name <address>` or a bare address, as the in-memory mailer keeps it. */
function senderOf(from: string): SentMail['from'] {
  const named = /^(.+?)\s*<([^<>]+)>$/.exec(from)
  return named?.[1] && named[2] ? { name: named[1], address: named[2] } : { address: from }
}

const memory: MailerImplementation = {
  name: 'in-memory mailer',
  create() {
    const mailer = new RecordingMailer()
    return {
      mailer,
      sent: () => mailer.sent.map(m => ({ ...m, from: senderOf(m.from) })),
      refuse: error => {
        mailer.failWith = error
      },
    }
  },
}

describeMailer(cloudflare)
describeMailer(memory)

describe('Cloudflare: the EMAIL binding', () => {
  it('Cloudflare: no EMAIL binding is no mailer (neither shipped toml declares one)', () => {
    expect(cloudflareMailerOver(undefined)).toBeNull()
  })

  it('Cloudflare: the binding receives the sender as { name, email } or a bare string, and its messageId is the id', async () => {
    const binding = new RecordingSendEmail()
    const mailer = cloudflareMailerOver(binding)
    const message = { to: 'a@example.test', subject: 'S', html: '<p>h</p>', text: 't' }
    expect(
      await mailer?.send({ ...message, from: 'Acme App <noreply@mail.example.test>' })
    ).toEqual({ id: 'cf_msg_1' })
    await mailer?.send({ ...message, from: ' noreply@mail.example.test ' })
    expect(binding.sent).toEqual([
      { ...message, from: { name: 'Acme App', email: 'noreply@mail.example.test' } },
      { ...message, from: 'noreply@mail.example.test' },
    ])
    expect(mailer?.provider).toBe('cloudflare')
  })
})
