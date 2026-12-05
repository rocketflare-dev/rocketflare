/**
 * The deployment's email-domain fence (`ALLOWED_EMAIL_DOMAINS`), a leaf so both admission and the
 * invitations it reads can ask it. Published through `./admission`.
 */
import type { CoreConfig } from '../config'

/**
 * `ALLOWED_EMAIL_DOMAINS`: may this address sign in, be admitted or be invited. Every address when
 * the list is empty; else the part after the last `@`, lowercased, must equal a listed domain
 * (`acme.com` never admits `a@eu.acme.com`); an address in `BOOTSTRAP_ADMIN_EMAILS` always may.
 */
export function emailDomainAllowed(
  cfg: Pick<CoreConfig, 'ALLOWED_EMAIL_DOMAINS' | 'BOOTSTRAP_ADMIN_EMAILS'>,
  email: string
): boolean {
  if (cfg.ALLOWED_EMAIL_DOMAINS.length === 0) return true
  const address = email.trim().toLowerCase()
  if (cfg.BOOTSTRAP_ADMIN_EMAILS.includes(address)) return true
  const at = address.lastIndexOf('@')
  return at > 0 && cfg.ALLOWED_EMAIL_DOMAINS.includes(address.slice(at + 1))
}
