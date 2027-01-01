/**
 * Email service (zero-creds): no RESEND_API_KEY → logged (with the link), nothing sent; with a
 * key → one POST to Resend with the Bearer header; a Resend error is reported, never thrown.
 * Under EMAIL_SENDER=cloudflare the platform's mailer (the `EMAIL` binding) sends, never Resend.
 */

import { loadConfig } from '@kit-app/config'
import {
  createTestEnv,
  RecordingSendEmail,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  accessRequestDecidedEmail,
  invitationEmail,
  magicLinkEmail,
  sendEmail,
} from '../../src/email/outbound'

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })

/** The platform's mailer over a recording `EMAIL` binding, as the app builds it for a request. */
const mailerOver = (binding: RecordingSendEmail) =>
  testPlatform(createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL: binding })).mailer

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sendEmail', () => {
  it('without a key: logs To/Subject/Link at info and returns delivered: false', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const cfg = loadConfig(createTestEnv({ RESEND_API_KEY: '' }))
    const log = logger()
    const result = await sendEmail(
      cfg,
      log,
      magicLinkEmail(
        cfg,
        'a@example.test',
        'http://localhost:3001/auth/magic-link/verify?token=abc'
      )
    )
    expect(result).toEqual({ delivered: false })
    expect(fetchSpy).not.toHaveBeenCalled()
    const lines = log.info.mock.calls.map(args => args.map(String).join(' ')).join('\n')
    expect(lines).toContain(
      `[email:dev] To: a@example.test Subject: Sign in to ${cfg.APP_NAME} Link: http://localhost:3001/auth/magic-link/verify?token=abc`
    )
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('with a key: POSTs to Resend with Authorization: Bearer and the configured from', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
    const cfg = loadConfig(createTestEnv({ RESEND_API_KEY: 're_test_123' }))
    const msg = invitationEmail(cfg, 'b@example.test', {
      tenantName: 'Acme',
      inviterName: 'Olivia',
      role: 'admin',
      acceptUrl: 'http://localhost:3001/invite/tok',
    })
    const result = await sendEmail(cfg, logger(), msg)
    expect(result).toEqual({ delivered: true, id: 'msg_1' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_123')
    const body = JSON.parse(init.body as string)
    expect(body).toMatchObject({
      from: cfg.EMAIL_FROM,
      to: 'b@example.test',
      subject: "You've been invited to Acme",
    })
    expect(body.html).toContain('http://localhost:3001/invite/tok')
    expect(body.text).toContain('Olivia invited you to join Acme')
  })

  it('a Resend failure is returned, not thrown, and logged at error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 500 }))
    const cfg = loadConfig(createTestEnv({ RESEND_API_KEY: 're_test_123' }))
    const log = logger()
    const result = await sendEmail(
      cfg,
      log,
      accessRequestDecidedEmail(cfg, 'c@example.test', { approved: true, tenantName: 'Acme' })
    )
    expect(result).toMatchObject({ delivered: false, error: 'Resend 500' })
    expect(log.error).toHaveBeenCalled()
  })

  it('EMAIL_REPLY_TO is the Reply-To under either sender; unset, none is sent', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify({ id: 'msg_1' })))
    const msg = { to: 'b@example.test', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' }
    const binding = new RecordingSendEmail()
    for (const EMAIL_REPLY_TO of ['help@example.test', undefined]) {
      const resend = createTestEnv({ RESEND_API_KEY: 're_test_123', EMAIL_REPLY_TO })
      const cloudflare = createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL_REPLY_TO })
      await sendEmail(loadConfig(resend), logger(), msg)
      await sendEmail(loadConfig(cloudflare), logger(), msg, mailerOver(binding))
    }
    const [set, unset] = fetchSpy.mock.calls.map(call => JSON.parse(String(call[1]?.body)))
    expect(set.reply_to).toBe('help@example.test')
    expect(unset).not.toHaveProperty('reply_to')
    expect(binding.sent[0]).toMatchObject({ replyTo: 'help@example.test' })
    expect(binding.sent[1]).not.toHaveProperty('replyTo')
  })

  it('EMAIL_SENDER=cloudflare: sends through the EMAIL binding, never Resend', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const cfg = loadConfig(
      createTestEnv({
        EMAIL_SENDER: 'cloudflare',
        EMAIL_FROM: 'Acme App <noreply@mail.example.test>',
        RESEND_API_KEY: 're_test_123',
      })
    )
    const binding = new RecordingSendEmail()
    const msg = magicLinkEmail(cfg, 'a@example.test', 'http://localhost:3001/verify?token=abc')
    const result = await sendEmail(cfg, logger(), msg, mailerOver(binding))
    expect(result).toEqual({ delivered: true, id: 'cf_msg_1' })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(binding.sent).toEqual([
      {
        from: { name: 'Acme App', email: 'noreply@mail.example.test' },
        to: 'a@example.test',
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
      },
    ])
  })

  it('a Cloudflare failure is returned, not thrown, and never falls back to Resend', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const cfg = loadConfig(
      createTestEnv({ EMAIL_SENDER: 'cloudflare', RESEND_API_KEY: 're_test_123' })
    )
    const binding = new RecordingSendEmail()
    binding.failWith = new Error('E_SENDER_NOT_VERIFIED: sender domain is not onboarded')
    const log = logger()
    const msg = magicLinkEmail(cfg, 'a@example.test', 'http://localhost:3001/verify?token=abc')
    const result = await sendEmail(cfg, log, msg, mailerOver(binding))
    expect(result).toEqual({
      delivered: false,
      error: 'E_SENDER_NOT_VERIFIED: sender domain is not onboarded',
    })
    expect(log.error).toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it.each([
    ['a line break', 'Hello\r\nWorld', 'Hello World'],
    ['a lone line feed', 'Hello\nWorld', 'Hello World'],
    ['a tab and a NUL', 'Hello\t\u0000World', 'Hello World'],
    ['Unicode line and paragraph separators', 'Hello\u2028\u2029World', 'Hello World'],
    ['control characters at the ends', '\r\nHello World\n', 'Hello World'],
  ])('a subject with %s reaches both senders on one line', async (_label, subject, sent) => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
    const message = { to: 'a@example.test', subject, html: '<p>hi</p>', text: 'hi' }

    await sendEmail(loadConfig(createTestEnv({ RESEND_API_KEY: 're_test_123' })), logger(), message)
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string).subject).toBe(sent)

    const binding = new RecordingSendEmail()
    const cloudflare = loadConfig(createTestEnv({ EMAIL_SENDER: 'cloudflare' }))
    await sendEmail(cloudflare, logger(), message, mailerOver(binding))
    expect(binding.sent[0]?.subject).toBe(sent)
  })

  it('a confidential message is in no log, whatever a provider says of it, except in development', async () => {
    const secret = { to: 'who@example.test', subject: 'Sign in to Acme', html: 'h', text: 't' }
    const link = 'https://portal.example/__auth/callback?token=abc'
    const message = { ...secret, link, confidential: true }
    const quoting = async () => {
      throw new Error('who@example.test bounced: Sign in to Acme')
    }
    const said = async (vars: object, mailer?: unknown) => {
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
      const cfg = loadConfig(createTestEnv(vars as never))
      const result = await sendEmail(cfg, log, message, mailer as never)
      const calls = [log.info, log.warn, log.error].flatMap(fn => fn.mock.calls)
      const text = calls.flat().map(a => (a?.err ? String(a.err) : JSON.stringify(a)))
      return `${text.join()} ${JSON.stringify(result)}`
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response('who@example.test is suppressed', { status: 422 })
    )
    const ways = [
      {},
      { RESEND_API_KEY: 're_test_123' },
      { EMAIL_SENDER: 'cloudflare', mailer: { send: quoting } },
    ]
    for (const APP_ENV of ['staging', 'production', 'development']) {
      for (const { mailer, ...vars } of ways as { mailer?: unknown }[]) {
        const log = await said({ APP_ENV, APP_URL: 'https://app.example', ...vars }, mailer)
        const quoted = ['who@example.test', 'Acme', 'token='].some(s => log.includes(s))
        expect(quoted, `${APP_ENV} ${JSON.stringify(vars)}`).toBe(APP_ENV === 'development')
      }
    }
  })

  it('an undelivered message is logged with its subject on one line', async () => {
    const log = logger()
    const cfg = loadConfig(createTestEnv({ RESEND_API_KEY: '' }))
    await sendEmail(cfg, log, { to: 'a@example.test', subject: 'A\r\nB', html: 'x', text: 'x' })
    expect(log.info.mock.calls[0]?.[0]).toMatchObject({ subject: 'A B' })
  })

  it('EMAIL_SENDER=resend: a mailer on the platform is not used', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
    const cfg = loadConfig(createTestEnv({ RESEND_API_KEY: 're_test_123' }))
    const binding = new RecordingSendEmail()
    const msg = magicLinkEmail(cfg, 'a@example.test', 'http://localhost:3001/verify?token=abc')
    expect(await sendEmail(cfg, logger(), msg, mailerOver(binding))).toEqual({
      delivered: true,
      id: 'msg_1',
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(binding.sent).toEqual([])
  })

  it('EMAIL_SENDER=cloudflare with no binding: logged with the link, a Resend key is not used', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const cfg = loadConfig(
      createTestEnv({ EMAIL_SENDER: 'cloudflare', RESEND_API_KEY: 're_test_123' })
    )
    const log = logger()
    const msg = magicLinkEmail(cfg, 'a@example.test', 'http://localhost:3001/verify?token=abc')
    expect(await sendEmail(cfg, log, msg)).toEqual({ delivered: false })
    expect(fetchSpy).not.toHaveBeenCalled()
    const lines = log.info.mock.calls.map(args => args.map(String).join(' ')).join('\n')
    expect(lines).toContain('Link: http://localhost:3001/verify?token=abc')
  })

  it('a bare EMAIL_FROM address reaches the binding as a string', async () => {
    const cfg = loadConfig(
      createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL_FROM: 'noreply@mail.example.test' })
    )
    const binding = new RecordingSendEmail()
    const msg = magicLinkEmail(cfg, 'a@example.test', 'http://localhost:3001/verify?token=abc')
    await sendEmail(cfg, logger(), msg, mailerOver(binding))
    expect(binding.sent[0]?.from).toBe('noreply@mail.example.test')
  })

  it('templates escape user content and are branded by APP_NAME', () => {
    const cfg = loadConfig(createTestEnv({ APP_NAME: 'Brand<Co>' }))
    const msg = invitationEmail(cfg, 'x@example.test', {
      tenantName: '<script>alert(1)</script>',
      inviterName: 'A & B',
      role: 'member',
      acceptUrl: 'http://x/invite/t',
    })
    expect(msg.html).not.toContain('<script>')
    expect(msg.html).toContain('&lt;script&gt;')
    expect(msg.html).toContain('Brand&lt;Co&gt;')
    expect(msg.subject).toContain('<script>') // subject is plain text, escaped by the mail client
  })
})
