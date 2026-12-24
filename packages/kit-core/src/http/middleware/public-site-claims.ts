/**
 * Which unit serves which public host, and the binding each host has: every unit's `publicSites`
 * claim, evaluated against the deployment's config. The public-sites middleware answers a request
 * from it; an invitation sent from the app's own host reads one host's binding from the same answer,
 * so a link is never built for a host the middleware would not serve.
 */
import type { CoreConfig } from '../../config'
import { asAppConfig } from '../../config/registry'
import type { Logger } from '../../observability/logger'
import { roleMatrixIfAny } from '../../permissions/internal/abilities'
import { externalRoles } from '../../permissions/roles'
import type { CoreUnit } from '../../units/units'
import {
  appHostOf,
  PUBLIC_SITE_HOST,
  type PublicSiteBinding,
  publicSiteHosts,
  unnamedPublicSiteBinding,
} from '../internal/public-site-hosts'
import type { PublicSitesDeclaration } from './internal/public-types'

/** A unit's claim to some hosts, whatever else the caller keeps beside it. */
interface Claimant {
  readonly id: string
  readonly declaration: PublicSitesDeclaration
}

export interface PublicSiteClaims<S extends Claimant> {
  readonly hosts: ReadonlyMap<string, { site: S; binding: PublicSiteBinding }>
  /** A plugin's `hosts` returned null or threw: foreign hosts get a 503. */
  readonly dormant: boolean
}

/** Evaluate every plugin's claim. Callers keep the answer per config, so a bad one is logged once. */
export function claimPublicSiteHosts<S extends Claimant>(
  sites: readonly S[],
  config: CoreConfig,
  logger: Pick<Logger, 'error'>
): PublicSiteClaims<S> {
  const appHost = appHostOf(config)
  const hosts = new Map<string, { site: S; binding: PublicSiteBinding }>()
  let dormant = false
  for (const site of sites) {
    const { hostsVar } = site.declaration
    const named = hostsVar === undefined ? null : publicSiteHosts(config, hostsVar)
    if (named && !named.ok) {
      const problems = named.problems.map(problem => problem.message)
      logger.error({ plugin: site.id, problems }, 'public site hosts refused; plugin is dormant')
      dormant = true
      continue
    }
    let claimed: readonly string[] | null
    try {
      claimed = site.declaration.hosts(asAppConfig(config))
    } catch (err) {
      logger.error({ err, plugin: site.id }, 'public site hosts() threw; plugin is dormant')
      claimed = null
    }
    if (claimed === null) {
      dormant = true
      continue
    }
    for (const host of claimed) {
      const owner = hosts.get(host)
      if (!PUBLIC_SITE_HOST.test(host) || host === appHost || (owner && owner.site !== site)) {
        logger.error({ plugin: site.id, host }, 'public site host claim ignored')
        continue
      }
      const binding = named?.bindings.get(host) ?? unnamedPublicSiteBinding(config, host)
      hosts.set(host, { site, binding })
    }
  }
  return { hosts, dormant }
}

const known = new WeakMap<
  readonly CoreUnit[],
  WeakMap<CoreConfig, PublicSiteClaims<Claimant>['hosts']>
>()

/** The unit that serves `host` here and the host's binding; undefined for any other host. */
export function publicSiteClaimFor(
  units: readonly CoreUnit[],
  config: CoreConfig,
  logger: Pick<Logger, 'error'>,
  host: string
): { site: Claimant; binding: PublicSiteBinding } | undefined {
  let byConfig = known.get(units)
  if (!byConfig) {
    byConfig = new WeakMap()
    known.set(units, byConfig)
  }
  let hosts = byConfig.get(config)
  if (!hosts) {
    const sites = units.flatMap(unit =>
      unit.publicSites ? [{ id: unit.id, declaration: unit.publicSites }] : []
    )
    hosts = claimPublicSiteHosts(sites, config, logger).hosts
    byConfig.set(config, hosts)
  }
  return hosts.get(host)
}

/** Are there visitors here at all: declared, for a host with an organisation, in an app with a role. */
export function siteHasVisitors(
  units: readonly CoreUnit[],
  { visitors }: Pick<PublicSitesDeclaration, 'visitors'>,
  { tenant }: PublicSiteBinding
): boolean {
  if (!visitors || tenant.by === 'unit') return false
  const matrix = roleMatrixIfAny(units)
  return matrix !== undefined && externalRoles(matrix).length > 0
}

/** {@link publicSiteClaimFor}'s binding alone. */
export function publicSiteBindingFor(
  ...args: Parameters<typeof publicSiteClaimFor>
): PublicSiteBinding | undefined {
  return publicSiteClaimFor(...args)?.binding
}
