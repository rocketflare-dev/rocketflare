/**
 * Transactional email through the sender `EMAIL_SENDER` names — Resend's REST API via `fetch`, or
 * the platform's own sender (`platform.mailer`: Cloudflare Email Sending through the `EMAIL`
 * binding) — and never the other one: a failed send is reported, not retried elsewhere. The
 * zero-creds rule: when that sender is not configured (`hasEmail`) nothing is sent, the message
 * (and, except when `APP_ENV` is `production`, its link) is logged at `info` so every flow still
 * works locally, and the result says `delivered: false`. Templates share one plain, brandable
 * shell driven by `APP_NAME` (`./internal/layout.ts`, which units reach through kit-sdk), and name
 * an organisation in the app's word (`orgWordsOf(cfg)`).
 */
import { type CoreConfig, hasEmail, orgWordsOf } from '../config'
import type { Logger } from '../observability/logger'
import type { Mailer } from '../platform/types'
import { emailButton, emailPalette, emailShell, escapeHtml } from './internal/layout'

export interface EmailMessage {
  to: string
  subject: string
  html: string
  text: string
  /** The one URL the recipient must reach — logged prominently when email is not configured. */
  link?: string
  /** The sender's display name in place of `EMAIL_FROM`'s; the address stays that one's. */
  fromName?: string
  /**
   * That this person got this message is itself a secret (an external person's link: its subject says
   * whose site they are on). Outside `APP_ENV=development` no log names it, them or the link.
   */
  confidential?: boolean
}

export interface EmailResult {
  delivered: boolean
  id?: string
  error?: string
}

type EmailLogger = Pick<Logger, 'info' | 'warn' | 'error'>

const RESEND_URL = 'https://api.resend.com/emails'

const NOT_CONFIGURED: Record<CoreConfig['EMAIL_SENDER'], string> = {
  resend: 'RESEND_API_KEY is not set — emails are not delivered',
  cloudflare:
    'EMAIL_SENDER is cloudflare but sendEmail got no EMAIL send_email binding — emails are not delivered',
}

/**
 * `mailer` is the platform's (`platform.mailer`), which exists only where the runtime has its own
 * sender (on Cloudflare, a toml declaring `[[send_email]]`). Only `EMAIL_SENDER=cloudflare` reads
 * it; a caller with a platform in reach always passes it.
 */
export async function sendEmail(
  cfg: CoreConfig,
  logger: EmailLogger,
  input: EmailMessage,
  mailer?: Mailer | null
): Promise<EmailResult> {
  const message = { ...input, subject: singleLine(input.subject) }
  if (!hasEmail(cfg, mailer)) return logUndelivered(cfg, logger, message)
  try {
    if (cfg.EMAIL_SENDER === 'cloudflare' && mailer) {
      return await sendViaMailer(cfg, mailer, message)
    }
    return await sendViaResend(cfg, logger, message)
  } catch (err) {
    if (message.confidential && !isDevelopment(cfg)) {
      // A provider's error may quote the address.
      const error = err instanceof Error ? err.name : 'Error'
      logger.error({ error }, 'Email delivery failed')
      return { delivered: false, error }
    }
    logger.error({ err }, 'Email delivery failed')
    return { delivered: false, error: err instanceof Error ? err.message : String(err) }
  }
}

const isDevelopment = (cfg: CoreConfig) => cfg.APP_ENV === 'development'

/** A subject is a mail header: each run of control characters or line separators is one space. */
function singleLine(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
}

/**
 * `EMAIL_FROM`, with its display name replaced. The name may be an organisation's own: whatever could
 * end it early, start another address or another header is dropped, never escaped. A name with nothing
 * left gives the bare address: `EMAIL_FROM`'s own name is the app's, which the reader may not know.
 */
export function senderFor(cfg: Pick<CoreConfig, 'EMAIL_FROM'>, name: string | undefined): string {
  const cleaned = singleLine((name ?? '').replace(/["\\<>@,;:]/g, ' ')).replace(/ {2,}/g, ' ')
  const display = [...cleaned].slice(0, 100).join('').trim()
  if (name === undefined) return cfg.EMAIL_FROM
  const address = (/<([^<>]+)>\s*$/.exec(cfg.EMAIL_FROM)?.[1] ?? cfg.EMAIL_FROM).trim()
  return display ? `"${display}" <${address}>` : address
}

function logUndelivered(cfg: CoreConfig, logger: EmailLogger, message: EmailMessage): EmailResult {
  if (message.confidential && !isDevelopment(cfg)) {
    logger.warn(NOT_CONFIGURED[cfg.EMAIL_SENDER])
    return { delivered: false }
  }
  const link = cfg.APP_ENV === 'production' ? undefined : message.link
  logger.info(
    { to: message.to, subject: message.subject, link },
    `[email:dev] To: ${message.to} Subject: ${message.subject}${link ? ` Link: ${link}` : ''}`
  )
  if (link) {
    // Deliberately loud: this is how a developer without an email provider signs in.
    logger.info(
      `\n==================== [email:dev] ${message.subject} ====================\n${link}\n=========================================================================\n`
    )
  }
  if (cfg.APP_ENV === 'production') logger.warn(NOT_CONFIGURED[cfg.EMAIL_SENDER])
  return { delivered: false }
}

async function sendViaResend(
  cfg: CoreConfig,
  logger: EmailLogger,
  message: EmailMessage
): Promise<EmailResult> {
  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: senderFor(cfg, message.fromName),
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(cfg.EMAIL_REPLY_TO ? { reply_to: cfg.EMAIL_REPLY_TO } : {}),
    }),
  })
  if (!res.ok) {
    const body = await res.text()
    const quoted = message.confidential && !isDevelopment(cfg) ? {} : { body }
    logger.error({ status: res.status, ...quoted }, 'Resend rejected the email')
    return { delivered: false, error: `Resend ${res.status}` }
  }
  const data = (await res.json().catch(() => ({}))) as { id?: string }
  return { delivered: true, id: data.id }
}

async function sendViaMailer(
  cfg: CoreConfig,
  mailer: Mailer,
  message: EmailMessage
): Promise<EmailResult> {
  const { id } = await mailer.send({
    from: senderFor(cfg, message.fromName),
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
    ...(cfg.EMAIL_REPLY_TO ? { replyTo: cfg.EMAIL_REPLY_TO } : {}),
  })
  return { delivered: true, id }
}

// ---- Templates ---------------------------------------------------------------------------

const palette = emailPalette
const button = emailButton

export function magicLinkEmail(cfg: CoreConfig, to: string, verifyUrl: string): EmailMessage {
  const subject = `Sign in to ${cfg.APP_NAME}`
  const body = `<h1 style="margin:0 0 16px;font-size:22px;">Your sign-in link</h1>
<p>Click the button below to sign in to ${escapeHtml(cfg.APP_NAME)}. The link expires in 15 minutes and can be used once.</p>
${button(verifyUrl, `Sign in to ${cfg.APP_NAME}`)}
<p style="font-size:13px;color:${palette.muted};">If you did not request this email you can ignore it.</p>`
  return {
    to,
    subject,
    html: emailShell(cfg, subject, body),
    text: `Sign in to ${cfg.APP_NAME}: ${verifyUrl}\n\nThis link expires in 15 minutes. If you did not request it, ignore this email.`,
    link: verifyUrl,
  }
}

/**
 * Sent INSTEAD of a magic link when the address's domain requires single sign-on
 * (`ServerPlugin.ssoPolicy`). It carries no token — only a link to the login page with the SSO
 * method preselected — so it is worth nothing to anybody who intercepts it.
 */
export function ssoRequiredEmail(
  cfg: CoreConfig,
  to: string,
  loginUrl: string,
  connectionLabel?: string
): EmailMessage {
  const subject = `Sign in to ${cfg.APP_NAME} with single sign-on`
  const via = connectionLabel ? ` through ${connectionLabel}` : ''
  const yours = `Your ${orgWordsOf(cfg).organisation}`
  const body = `<h1 style="margin:0 0 16px;font-size:22px;">Use single sign-on</h1>
<p>${escapeHtml(yours)} requires you to sign in to ${escapeHtml(cfg.APP_NAME)} with single sign-on${escapeHtml(via)}, so we did not send a sign-in link.</p>
${button(loginUrl, 'Sign in with single sign-on')}
<p style="font-size:13px;color:${palette.muted};">If you did not request this email you can ignore it.</p>`
  return {
    to,
    subject,
    html: emailShell(cfg, subject, body),
    text: `${yours} requires you to sign in to ${cfg.APP_NAME} with single sign-on${via}, so we did not send a sign-in link.\n\nSign in: ${loginUrl}\n\nIf you did not request this email, ignore it.`,
    link: loginUrl,
  }
}

export function invitationEmail(
  cfg: CoreConfig,
  to: string,
  input: { tenantName: string; inviterName: string; role: string; acceptUrl: string }
): EmailMessage {
  const subject = `You've been invited to ${input.tenantName}`
  const body = `<h1 style="margin:0 0 16px;font-size:22px;">Join ${escapeHtml(input.tenantName)}</h1>
<p>${escapeHtml(input.inviterName)} has invited you to join <strong>${escapeHtml(input.tenantName)}</strong> on ${escapeHtml(cfg.APP_NAME)} as ${escapeHtml(input.role)}.</p>
${button(input.acceptUrl, 'Accept invitation')}
<p style="font-size:13px;color:${palette.muted};">This invitation expires in 7 days. If you were not expecting it you can ignore this email.</p>`
  return {
    to,
    subject,
    html: emailShell(cfg, subject, body),
    text: `${input.inviterName} invited you to join ${input.tenantName} on ${cfg.APP_NAME} as ${input.role}.\n\nAccept: ${input.acceptUrl}\n\nThe invitation expires in 7 days.`,
    link: input.acceptUrl,
  }
}

export function accessRequestDecidedEmail(
  cfg: CoreConfig,
  to: string,
  input: { approved: boolean; tenantName?: string; reason?: string }
): EmailMessage {
  const subject = input.approved
    ? `Your ${cfg.APP_NAME} access is approved`
    : `Your ${cfg.APP_NAME} access request`
  const body = input.approved
    ? `<h1 style="margin:0 0 16px;font-size:22px;">You're in</h1>
<p>Your request has been approved${input.tenantName ? ` and you have been added to <strong>${escapeHtml(input.tenantName)}</strong>` : ''}. Sign in with the same email address to get started.</p>
${button(cfg.APP_URL, `Open ${cfg.APP_NAME}`)}`
    : `<h1 style="margin:0 0 16px;font-size:22px;">Request not approved</h1>
<p>Your request to access ${escapeHtml(cfg.APP_NAME)} was not approved.${input.reason ? ` Reason: ${escapeHtml(input.reason)}` : ''}</p>`
  const text = input.approved
    ? `Your ${cfg.APP_NAME} access request was approved${input.tenantName ? ` (${input.tenantName})` : ''}. Sign in at ${cfg.APP_URL}`
    : `Your ${cfg.APP_NAME} access request was not approved.${input.reason ? ` Reason: ${input.reason}` : ''}`
  return {
    to,
    subject,
    html: emailShell(cfg, subject, body),
    text,
    link: input.approved ? cfg.APP_URL : undefined,
  }
}
