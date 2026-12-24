/**
 * The mail that carries an external person's link. It names the organisation and the site, never the
 * app (`APP_NAME`, `APP_URL`): the person knows neither. One plain layout for now, given typed content
 * so that a site host's own renderer can take its place.
 */
import { emailButton, escapeHtml } from '../../email/internal/layout'
import type { EmailMessage } from '../../email/outbound'
import type { MagicLinkToken } from '../tables/magic-link-tokens'

type SiteLinkKind = NonNullable<MagicLinkToken['intentKind']>

export interface SiteLinkMail {
  kind: SiteLinkKind
  to: string
  url: string
  /** "15 minutes", "7 days". */
  expiresIn: string
  /** The organisation whose site it is. */
  organisation: string
  /** Who sent an invitation. */
  inviter?: string
}

const WORDS: Record<
  SiteLinkKind,
  (m: SiteLinkMail) => { subject: string; line: string; button: string }
> = {
  sign_in: m => ({
    subject: `Sign in to ${m.organisation}`,
    line: 'Here is your sign-in link.',
    button: 'Sign in',
  }),
  register: m => ({
    subject: `Confirm your email address for ${m.organisation}`,
    line: `Confirm this is your email address to finish registering with ${m.organisation}.`,
    button: 'Confirm and sign in',
  }),
  invite: m => ({
    subject: `You've been invited to ${m.organisation}`,
    line: `${m.inviter ?? 'Someone'} has invited you to join ${m.organisation}.`,
    button: 'Accept the invitation',
  }),
}

export function siteLinkEmail(mail: SiteLinkMail): EmailMessage {
  const { subject, line, button } = WORDS[mail.kind](mail)
  const terms = `The link expires in ${mail.expiresIn} and can be used once. If you were not expecting this email you can ignore it.`
  return {
    to: mail.to,
    subject,
    html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;">
<p>${escapeHtml(line)}</p>
${emailButton(mail.url, button)}
<p style="font-size:13px;">${escapeHtml(terms)}</p>
</body></html>`,
    text: `${line}\n\n${button}: ${mail.url}\n\n${terms}`,
    link: mail.url,
    confidential: true,
  }
}
