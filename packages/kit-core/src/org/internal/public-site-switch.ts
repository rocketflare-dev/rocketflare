/**
 * The kill switch as the public-site cache sees it. A cache hit is answered by hostname with no
 * database read (`middleware/public-sites.ts`), so it cannot ask `domain_settings` whether the
 * site's unit is off for the organisation that owns the page. Instead every switch of a unit that
 * declares `publicSites.cache` writes a new value to the platform's `publicSiteSwitches`, and the
 * cache key carries that value: after a switch, nothing stored before it is served again, and the
 * next request reaches the router, which proves the tenant and calls `requireOn` (404
 * `domain_unavailable`, never stored).
 *
 * Per unit, not per organisation: the host never knows which tenant a host name belongs to, so a
 * switch in one organisation re-renders every site of that unit once. Switches are rare. The store
 * is eventually consistent (on Cloudflare, KV: another location may serve its stored pages for up
 * to about a minute, plus the site's `generationMaxAgeSeconds` memo). Without a store nothing is
 * written or read, and the key is the plugin's generation alone.
 *
 * An organisation suspended, reactivated or deleted moves the value of every such unit
 * (`bumpPublicSiteSwitches`), for the same reason: a stored page never asks whose it is.
 */
import type { PublicSiteUnit } from '../../http/middleware/internal/public-types'
import type { PublicSiteSwitches } from '../../platform/types'

/** The unit's current switch value, or null when it was never switched (or there is no store). */
export async function readPublicSiteSwitch(
  switches: PublicSiteSwitches | null,
  unitId: string
): Promise<string | null> {
  return (await switches?.read(unitId)) ?? null
}

/** A new value, so every page stored under the old one is passed over. */
export async function bumpPublicSiteSwitch(
  switches: PublicSiteSwitches | null,
  unitId: string
): Promise<void> {
  const value = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}`
  await switches?.write(unitId, value)
}

/** After an organisation's status changed or it was deleted: a new value for every unit that caches. */
export async function bumpPublicSiteSwitches(
  switches: PublicSiteSwitches | null,
  units: readonly PublicSiteUnit[]
): Promise<void> {
  const cached = units.filter(unit => unit.publicSites?.cache)
  await Promise.all(cached.map(unit => bumpPublicSiteSwitch(switches, unit.id)))
}
