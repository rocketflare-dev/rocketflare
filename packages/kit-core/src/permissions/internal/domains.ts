/**
 * Per-unit roles from domain grants. Pure: the session query, the API-key path, the MCP caller
 * and an agent run's requester all read the grant rows their own way and hand them here.
 *
 * The effective role in a unit is the higher of the tenant role and the best grant any of the
 * person's groups holds in it, by RANK (the app's role contracts: member 100, admin 200, owner and
 * support above or level). Grants only RAISE, and only to `member` or `admin`: an owner, a support
 * visitor and a global admin are already at or above anything a group can be granted, so their
 * role in every unit is their tenant role; a role the app added is raised by an `admin` grant when
 * it ranks below admin, and by a `member` grant only when it ranks below member. A stored role the
 * app no longer declares is never raised (its ability is empty; a unit must not open it). With no grants, every unit's role IS the tenant role, which is
 * what keeps an organisation that never creates one exactly where it was.
 */
import type { DomainAccess, DomainGrantRole } from '@rocketflare/kit-contracts/org/domain-grants'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import { type RoleContracts, roleRankIn } from '@rocketflare/kit-contracts/registry/roles'
import { KIT_ROLE_CONTRACTS } from '../roles'

/** One grant the person holds through one of their groups. */
export interface HeldDomainGrant {
  domain: string
  role: DomainGrantRole
}

/**
 * The person's effective role per unit id, for the units where a grant raised it. A unit absent
 * here runs on the tenant role — read it with {@link unitRoleOf}, never by indexing.
 */
export type DomainRoles = Readonly<Record<string, MembershipRole>>

/**
 * Fold held grants into the per-unit roles that differ from the tenant role, comparing ranks in
 * `roles` (the app's role contracts: `roleContractsOf(matrix)`). `null` tenant role (no
 * membership), or one `roles` does not declare, holds nothing, whatever rows exist.
 */
export function resolveDomainRoles(
  tenantRole: MembershipRole | null,
  grants: readonly HeldDomainGrant[],
  roles: Pick<RoleContracts, 'definitions'> = KIT_ROLE_CONTRACTS
): DomainRoles {
  if (!tenantRole || !Object.hasOwn(roles.definitions, tenantRole)) return {}
  // A confined role (`AddedRole.confinedTo`) is an outside party: no group's grant raises it.
  if (roles.definitions[tenantRole]?.confinedTo) return {}
  const out: Record<string, MembershipRole> = {}
  for (const grant of grants) {
    const current = out[grant.domain] ?? tenantRole
    if (roleRankIn(roles, grant.role) > roleRankIn(roles, current)) out[grant.domain] = grant.role
  }
  return out
}

/** The role this person acts with inside `unitId`: a grant's, else the tenant role. */
export function unitRoleOf(
  tenantRole: MembershipRole | null,
  domains: DomainRoles | undefined,
  unitId: string | undefined
): MembershipRole | null {
  if (!tenantRole) return null
  if (!unitId) return tenantRole
  return domains?.[unitId] ?? tenantRole
}

// ---- Who may open a unit ------------------------------------------------------------------------

/** One installed unit and the access mode its code declares (`defineDomain({ access })`). */
export interface UnitAccessDefault {
  id: string
  access?: DomainAccess
}

/** One organisation's stored row for a unit (`domain_settings`); absent = defaults, on. */
export interface StoredDomainSetting {
  domain: string
  access: DomainAccess | null
  enabled: boolean
}

/** What one person may open in one organisation, and where they hold any grant. */
export interface OpenDomains {
  /** The installed units this person may open: `auth.domains`. */
  domains: string[]
  /** The units where one of their groups holds a grant, of any role, whatever the mode. */
  granted: string[]
}

/** The mode a unit runs under here: the stored one, else the code's default, else `tenant`. */
export function accessModeOf(
  unit: UnitAccessDefault,
  setting: StoredDomainSetting | undefined
): DomainAccess {
  return setting?.access ?? unit.access ?? 'tenant'
}

/**
 * Fold the organisation's settings and the person's grants into the units they may open.
 *
 * - a unit turned OFF is closed to everyone, admins and global admins included: off means its
 *   code does not run;
 * - a `tenant` unit is open to every member;
 * - a `groups` unit is open to the organisation's admins (`bypass`, the same set that sees every
 *   row) and to a member of any group holding a grant in it, of any role.
 *
 * No membership (`tenantRole` null) opens nothing. With no rows and no `access` declared, every
 * installed unit is open, which is what keeps an organisation that never sets one where it was.
 */
export function resolveOpenDomains(input: {
  units: readonly UnitAccessDefault[]
  settings: readonly StoredDomainSetting[]
  tenantRole: MembershipRole | null
  bypass: boolean
  grants: readonly HeldDomainGrant[]
}): OpenDomains {
  const granted = [...new Set(input.grants.map(g => g.domain))]
  if (!input.tenantRole) return { domains: [], granted: [] }
  const byDomain = new Map(input.settings.map(s => [s.domain, s]))
  const domains: string[] = []
  for (const unit of input.units) {
    const setting = byDomain.get(unit.id)
    if (setting?.enabled === false) continue
    if (accessModeOf(unit, setting) === 'tenant' || input.bypass || granted.includes(unit.id)) {
      domains.push(unit.id)
    }
  }
  return { domains, granted }
}
