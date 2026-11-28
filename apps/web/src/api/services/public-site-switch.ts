/**
 * The kill switch as the public-site cache sees it. A cache hit is answered by hostname with no
 * database read (`middleware/public-sites.ts`), so it cannot ask `domain_settings` whether the
 * site's unit is off for the organisation that owns the page. Instead every switch of a unit that
 * declares `publicSites.cache` writes a new value under `public-site-switch:<unit id>` in
 * `RATE_LIMIT_KV`, and the cache key carries that value: after a switch, nothing stored before it
 * is served again, and the next request reaches the router, which proves the tenant and calls
 * `requireOn` (404 `domain_unavailable`, never stored).
 *
 * Per unit, not per organisation: the host never knows which tenant a host name belongs to, so a
 * switch in one organisation re-renders every site of that unit once. Switches are rare. KV is
 * eventually consistent, so another location may serve its stored pages for up to about a minute
 * (plus the site's `generationMaxAgeSeconds` memo). Without the binding nothing is written or read,
 * and the key is the plugin's generation alone, as before.
 */
import type { AppBindings } from '../types'

interface SwitchKv {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
}

const kvOf = (env: AppBindings): SwitchKv | undefined =>
  (env as { RATE_LIMIT_KV?: SwitchKv }).RATE_LIMIT_KV

export function publicSiteSwitchKey(unitId: string): string {
  return `public-site-switch:${unitId}`
}

/** The unit's current switch value, or null when it was never switched (or there is no KV). */
export async function readPublicSiteSwitch(
  env: AppBindings,
  unitId: string
): Promise<string | null> {
  return (await kvOf(env)?.get(publicSiteSwitchKey(unitId))) ?? null
}

/** A new value, so every page stored under the old one is passed over. */
export async function bumpPublicSiteSwitch(env: AppBindings, unitId: string): Promise<void> {
  const value = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}`
  await kvOf(env)?.put(publicSiteSwitchKey(unitId), value)
}
