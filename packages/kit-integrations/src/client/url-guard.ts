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

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/
const PRIVATE_SUFFIXES = ['.local', '.internal', '.localhost', '.localdomain', '.home.arpa']

/** A hostname that names something on the internet, not inside a network or this machine. */
export function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.startsWith('[') || host.includes(':')) return false // IPv6 literal
  if (IPV4.test(host)) return false
  // `0x7f.1`, `2130706433` and friends: an all-numeric or hex label is an address, not a name.
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i.test(host)) return false
  if (host === 'localhost' || !host.includes('.')) return false
  return !PRIVATE_SUFFIXES.some(suffix => host.endsWith(suffix))
}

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
