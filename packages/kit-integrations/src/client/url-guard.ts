/**
 * The URL guard: which hosts a server-side request may reach. Two questions, kept in one place so
 * the MCP server's client-metadata fetch (`kit-mcp`'s `cimd.ts`) and an integration's client
 * (`client.ts`) cannot drift:
 *
 * - `isPublicHostname`: does the name point at the internet, not at something inside a network or
 *   on this machine? A Worker cannot resolve DNS itself, so a public name that resolves to a
 *   private address is not caught here; the platform's egress does not reach private networks,
 *   which is the layer that holds.
 * - `hostAllowed`: is the host one the integration declared in `hosts`?
 */

import { isPublicHostname, publicHttpsUrlProblem } from '@rocketflare/kit-contracts/integrations'

/**
 * A hostname that names something on the internet, not inside a network or this machine. Defined
 * in the contracts, so the schemas that check an admin-entered address hold the same rule.
 */
export { isPublicHostname }

/**
 * Is `url` an https URL on the default port, with no credentials in it, whose host is exactly one
 * of `hosts`? The allow-list is exact: `api.acme.com` does not admit `evil.api.acme.com` or
 * `api.acme.com.evil.net`.
 */
export function hostAllowed(url: URL, hosts: readonly string[]): boolean {
  if (url.protocol !== 'https:' || url.port !== '') return false
  if (url.username || url.password) return false
  return hosts.includes(url.hostname.toLowerCase().replace(/\.$/, ''))
}

/**
 * The address an installation holds, when it may pin a host: only for an integration that declared
 * `baseUrl`, and only if it still passes the rule it was entered under (a value written some other
 * way is not trusted). Null otherwise, and then nothing is pinned beyond `hosts`.
 */
export function pinnableBaseUrl(declared: boolean, stored: string | null): URL | null {
  if (!declared || !stored || publicHttpsUrlProblem(stored) !== null) return null
  return new URL(new URL(stored).origin)
}
