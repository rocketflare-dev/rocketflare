/**
 * The mail that carries an external person's link: the site's own (`publicSites.visitors.mail` of the
 * unit that serves the host), else a plain one of the kit's. It calls the site what the
 * page behind the link does (`visitors.page`'s `siteName`, else the organisation's name), never the
 * app (`APP_NAME`, `APP_URL`): the person knows neither. That is the sender's display name too, while
 * the address stays `EMAIL_FROM`'s, the one the deployment may send from.
 */
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import type { KitDatabase } from '../../db/client'
import { emailButton, escapeHtml } from '../../email/internal/layout'
import type { EmailMessage } from '../../email/outbound'
import type { VisitorMail, VisitorMailContent } from '../../http/middleware/internal/public-types'
import { publicSiteClaimFor } from '../../http/middleware/public-site-claims'
import { siteLook } from '../../http/middleware/public-site-look'
import type { Logger } from '../../observability/logger'
import type { CoreUnit } from '../../units/units'
import { describedAs } from './invitation-description'

const WORDS: Record<
  VisitorMailContent['kind'],
  (m: VisitorMailContent) => { subject: string; line: string; button: string }
> = {
  sign_in: m => ({
    subject: `Sign in to ${m.siteName}`,
    line: 'Here is your sign-in link.',
    button: 'Sign in',
  }),
  register: m => ({
    subject: `Confirm your email address for ${m.siteName}`,
    line: `Confirm this is your email address to finish registering with ${m.siteName}.`,
    button: 'Confirm and sign in',
  }),
  invite: m => ({
    subject: `You've been invited to ${m.siteName}`,
    line: `${m.inviter ?? 'Someone'} has invited you to join ${m.siteName}.`,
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

interface MailDeps {
  units: readonly CoreUnit[]
  config: CoreConfig
  logger: Pick<Logger, 'error'>
}

/** What the site calls itself. It may read the database: ask before a transaction, never inside. */
export async function visitorSiteName(
  deps: MailDeps & { db: KitDatabase },
  host: string,
  tenant: { id: string; name: string },
  kind: 'sign_in' | 'invite'
): Promise<string> {
  const claim = publicSiteClaimFor(deps.units, deps.config, deps.logger, host)
  if (!claim) return tenant.name
  const site = { ...claim.site, binding: claim.binding }
  return (await siteLook(deps, site, tenant, kind)).siteName ?? tenant.name
}

export async function siteLinkEmail(
  deps: MailDeps,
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
    fromName: fromName ?? content.siteName,
    link: content.url,
    confidential: true,
  }
}
