/**
 * A public site's hosts var (`SITES_HOSTS`), read one way for every unit: which hosts it lists, and
 * which organisation each one belongs to. A comma-separated list of entries:
 *
 * | Entry | `TENANCY_MODE=single` | `multi` |
 * |---|---|---|
 * | `host` | the one tenant | the unit names the owner itself |
 * | `host=<siteKey>` | the one tenant | the unit names the owner itself |
 * | `host=<tenantId>`, `host=<tenantId>:<siteKey>` | refused | that tenant |
 *
 * Only a UUID is read as a tenant id, so a site key is never mistaken for one; a mistyped id is a
 * site key, which binds the host to no tenant. A tenant id under `single` is refused rather than
 * ignored: the host would otherwise serve another organisation than the one it names.
 *
 * Config only: no database, no request, no unit code. A problem is returned, never thrown, because
 * a unit's bad value must leave the rest of the app running.
 */
import type { CoreConfig } from '../../config'

/** Lowercase DNS labels, no scheme, port or path. The gate and the runtime read the same rule. */
export const PUBLIC_SITE_HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Whose organisation a host is:
 *
 * - `single`: the one tenant (`TENANCY_MODE=single`)
 * - `id`: the tenant the deployment's config names by id
 * - `unit`: under `multi`, the config names none. The unit finds an owner its own way (a slug,
 *   which can be renamed and reused), so nothing that needs a proved organisation may use it
 */
export type PublicSiteTenant =
  | { readonly by: 'single' }
  | { readonly by: 'id'; readonly tenantId: string }
  | { readonly by: 'unit' }

/** One public host and what the deployment's config says about it. */
export interface PublicSiteBinding {
  /** Lowercase, no port. */
  readonly host: string
  readonly tenant: PublicSiteTenant
  /** The unit's own name for the site the host shows, when the entry gives one. */
  readonly siteKey?: string
}

export interface PublicSiteHostProblem {
  readonly code: 'malformed_entry' | 'duplicate_host' | 'app_host' | 'tenant_not_allowed'
  readonly message: string
}

/** Every host the var binds, or everything wrong with it: one bad entry refuses the whole var. */
export type PublicSiteHostsResult =
  | { readonly ok: true; readonly bindings: ReadonlyMap<string, PublicSiteBinding> }
  | { readonly ok: false; readonly problems: readonly PublicSiteHostProblem[] }

/** The slice of the config the parser reads, beside the var itself. */
export type PublicSiteHostsConfig = Pick<CoreConfig, 'TENANCY_MODE' | 'APP_URL'>

/** The var's entries, blank ones dropped: the host as written, and what follows the first `=`. */
export function publicSiteEntries(raw: string): { entry: string; host: string; value?: string }[] {
  return raw
    .split(',')
    .map(entry => entry.trim())
    .filter(entry => entry !== '')
    .map(entry => {
      const eq = entry.indexOf('=')
      return eq === -1
        ? { entry, host: entry }
        : { entry, host: entry.slice(0, eq), value: entry.slice(eq + 1) }
    })
}

/** The app's own host, which no public site may claim. */
export function appHostOf(config: Pick<CoreConfig, 'APP_URL'>): string {
  return new URL(config.APP_URL).hostname
}

/** A host no hosts var binds: the one tenant's under `single`, else the unit's to resolve. */
export function unnamedPublicSiteBinding(
  config: Pick<CoreConfig, 'TENANCY_MODE'>,
  host: string,
  siteKey?: string
): PublicSiteBinding {
  const by = config.TENANCY_MODE === 'single' ? 'single' : 'unit'
  return binding(host, { by }, siteKey)
}

/** Frozen: one object answers every request of the isolate, and units are handed it. */
function binding(host: string, tenant: PublicSiteTenant, siteKey?: string): PublicSiteBinding {
  return Object.freeze({
    host,
    tenant: Object.freeze(tenant),
    ...(siteKey === undefined ? {} : { siteKey }),
  })
}

/** `<tenantId>` or `<tenantId>:<siteKey>`; null when the value does not start with a UUID. */
function namedTenant(value: string): { tenantId: string; siteKey?: string } | null {
  const colon = value.indexOf(':')
  const id = colon === -1 ? value : value.slice(0, colon)
  if (!UUID.test(id)) return null
  const tenantId = id.toLowerCase()
  return colon === -1 ? { tenantId } : { tenantId, siteKey: value.slice(colon + 1) }
}

function parse(config: PublicSiteHostsConfig, hostsVar: string): PublicSiteHostsResult {
  const raw = (config as unknown as Record<string, unknown>)[hostsVar]
  const appHost = appHostOf(config)
  const bindings = new Map<string, PublicSiteBinding>()
  const problems: PublicSiteHostProblem[] = []
  const refuse = (code: PublicSiteHostProblem['code'], message: string) =>
    problems.push({ code, message })
  for (const { entry, host, value } of publicSiteEntries(typeof raw === 'string' ? raw : '')) {
    const named = value === undefined ? null : namedTenant(value)
    if (
      !PUBLIC_SITE_HOST.test(host) ||
      value === '' ||
      value?.includes('=') ||
      named?.siteKey === ''
    ) {
      refuse(
        'malformed_entry',
        `${hostsVar} entry '${entry}' must be host, host=siteKey, host=tenantId or host=tenantId:siteKey (lowercase host, no port)`
      )
    } else if (host === appHost) {
      refuse('app_host', `${hostsVar} cannot claim the app's own host '${host}'`)
    } else if (bindings.has(host)) {
      refuse('duplicate_host', `${hostsVar} lists '${host}' twice`)
    } else if (named && config.TENANCY_MODE === 'single') {
      refuse(
        'tenant_not_allowed',
        `${hostsVar} names a tenant for '${host}', and TENANCY_MODE=single has one: use host or host=siteKey`
      )
    } else {
      bindings.set(
        host,
        named
          ? binding(host, { by: 'id', tenantId: named.tenantId }, named.siteKey)
          : unnamedPublicSiteBinding(config, host, value)
      )
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, bindings }
}

const parsed = new WeakMap<object, Map<string, PublicSiteHostsResult>>()

/**
 * What the deployment's `hostsVar` says. Memoised by the config object, which `loadConfig` creates
 * once per isolate, so it costs a request nothing. An unset var binds no host.
 */
export function publicSiteHosts(
  config: PublicSiteHostsConfig,
  hostsVar: string
): PublicSiteHostsResult {
  let vars = parsed.get(config)
  if (!vars) {
    vars = new Map()
    parsed.set(config, vars)
  }
  let result = vars.get(hostsVar)
  if (!result) {
    result = parse(config, hostsVar)
    vars.set(hostsVar, result)
  }
  return result
}
