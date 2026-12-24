/**
 * The mail that carries an external person's link: the site's own (`publicSites.visitors.mail` of the
 * unit that serves the host), else a plain one of the kit's. It names the organisation and the site,
 * never the app (`APP_NAME`, `APP_URL`): the person knows neither. So the sender's display name is
 * the organisation's by default, while the address stays `EMAIL_FROM`'s, the one the deployment may
 * send from.
 */
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import { emailButton, escapeHtml } from '../../email/internal/layout'
import type { EmailMessage } from '../../email/outbound'
import type { VisitorMail, VisitorMailContent } from '../../http/middleware/internal/public-types'
import { publicSiteClaimFor } from '../../http/middleware/public-site-claims'
import type { Logger } from '../../observability/logger'
import type { CoreUnit } from '../../units/units'
import { describedAs } from './invitation-description'

const WORDS: Record<
  VisitorMailContent['kind'],
  (m: VisitorMailContent) => { subject: string; line: string; button: string }
> = {
  sign_in: m => ({
    subject: `Sign in to ${m.org}`,
    line: 'Here is your sign-in link.',
    button: 'Sign in',
  }),
  register: m => ({
    subject: `Confirm your email address for ${m.org}`,
    line: `Confirm this is your email address to finish registering with ${m.org}.`,
    button: 'Confirm and sign in',
  }),
  invite: m => ({
    subject: `You've been invited to ${m.org}`,
    line: `${m.inviter ?? 'Someone'} has invited you to join ${m.org}.`,
    button: 'Accept the invitation',
  }),
}

function plainMail(mail: VisitorMailContent): VisitorMail {
  const { subject, line, button } = WORDS[mail.kind](mail)
  const about = mail.description ? describedAs(mail.description) : null
  const terms = `The link expires in ${mail.expiresIn} and can be used once. If you were not expecting this email you can ignore it.`
  return {
    subject,
    html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;">
<p>${escapeHtml(line)}</p>${about ? `\n<p>${escapeHtml(about)}</p>` : ''}
${emailButton(mail.url, button)}
<p style="font-size:13px;">${escapeHtml(terms)}</p>
</body></html>`,
    text: `${line}\n\n${about ? `${about}\n\n` : ''}${button}: ${mail.url}\n\n${terms}`,
  }
}

export async function siteLinkEmail(
  deps: {
    units: readonly CoreUnit[]
    config: CoreConfig
    logger: Pick<Logger, 'error'>
  },
  host: string,
  to: string,
  content: VisitorMailContent
): Promise<EmailMessage> {
  const claim = publicSiteClaimFor(deps.units, deps.config, deps.logger, host)
  const visitors = claim?.site.declaration.visitors
  let mail: VisitorMail | undefined
  if (claim && typeof visitors === 'object' && visitors.mail) {
    const { siteKey } = claim.binding
    try {
      mail = await visitors.mail(content, {
        host,
        ...(siteKey === undefined ? {} : { siteKey }),
        config: asAppConfig(deps.config),
      })
    } catch (err) {
      // The error may quote what it was rendering, which is the link.
      const error = err instanceof Error ? err.name : 'Error'
      deps.logger.error({ plugin: claim.site.id, host, error }, 'visitor mail: renderer threw')
    }
  }
  const { subject, html, text, fromName } = mail ?? plainMail(content)
  return {
    to,
    subject,
    html,
    text,
    fromName: fromName ?? content.org,
    link: content.url,
    confidential: true,
  }
}
