/**
 * `Mailer` over Cloudflare Email Sending: the `EMAIL` `send_email` binding, which a toml declares
 * only for `EMAIL_SENDER = "cloudflare"` (`docs/DEPLOY.md` § Email sender; neither shipped toml
 * has it). The only file that reads `EMAIL` for the kit; kit code holds `platform.mailer` and never
 * sees the binding. `null` without it.
 */
import { checkOutgoingEmail } from '@rocketflare/kit-core/email/outgoing'
import type { Mailer, OutgoingEmail } from '@rocketflare/kit-core/platform/types'

/** The binding as this file uses it. */
export interface MailerBindings {
  EMAIL?: SendEmail
}

/** The runtime's sender, or `null` without the binding. */
export function cloudflareMailer(env: MailerBindings): Mailer | null {
  const binding = env.EMAIL
  if (!binding) return null
  return {
    provider: 'cloudflare',
    async send(message: OutgoingEmail) {
      checkOutgoingEmail(message)
      const { messageId } = await binding.send({
        from: senderOf(message.from),
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.bcc !== undefined && { bcc: message.bcc }),
        ...(message.replyTo !== undefined && { replyTo: message.replyTo }),
        ...(message.headers !== undefined && { headers: { ...message.headers } }),
      })
      return { id: messageId }
    },
  }
}

/** `Name <address>` as the binding's `{ name, email }`; a bare address stays a string. */
function senderOf(from: string): string | EmailAddress {
  const named = /^\s*"?([^"<]*?)"?\s*<([^<>]+)>\s*$/.exec(from)
  if (!named) return from.trim()
  const [, name = '', email = ''] = named
  return name ? { name, email: email.trim() } : email.trim()
}
