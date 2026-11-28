/**
 * Per-unit roles from domain grants. Pure: the session query, the API-key path, the MCP caller
 * and an agent run's requester all read the grant rows their own way and hand them here.
 *
 * The effective role in a unit is the higher of the tenant role and the best grant any of the
 * person's groups holds in it. Grants only RAISE, and only `member` → `admin`: an owner, a support
 * visitor and a global admin are already above anything a group can be granted, so their role in
 * every unit is their tenant role. With no grants, every unit's role IS the tenant role, which is
 * what keeps an organisation that never creates one exactly where it was.
 */
import type { DomainGrantRole } from '@rocketflare/shared/domain-grants'
import type { MembershipRole } from '@rocketflare/shared/tenants'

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

const RANK: Record<MembershipRole, number> = { member: 0, admin: 1, owner: 2, support: 2 }

/**
 * Fold held grants into the per-unit roles that differ from the tenant role. `null` tenant role
 * (no membership) holds nothing, whatever rows exist.
 */
export function resolveDomainRoles(
  tenantRole: MembershipRole | null,
  grants: readonly HeldDomainGrant[]
): DomainRoles {
  if (!tenantRole) return {}
  const out: Record<string, MembershipRole> = {}
  for (const grant of grants) {
    const current = out[grant.domain] ?? tenantRole
    if (RANK[grant.role] > RANK[current]) out[grant.domain] = grant.role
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
