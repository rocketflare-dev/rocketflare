/**
 * Roles against the fixture registry, which adds `auditor`: the registered role union is exactly
 * the kit's four and the app's one; contracts built from the app's declaration are `KitContracts`
 * (a declaration that forgot the role is refused); a table keyed by the union must name the added
 * role; and the role schemas a request embeds infer the app's union.
 */
import type { z } from 'zod'
import type { MembershipRole, TenantRole } from '../../src/org/tenants'
import { buildKitContracts, type KitContracts } from '../../src/registry/contracts'
import type { Role } from '../../src/registry/permissions'
import type { RegisteredRole } from '../../src/registry/registry'
import type { Assert, Equal } from '../equal'
import { FIXTURE_ROLES, FIXTURE_UNITS } from './units'

const contracts = buildKitContracts(FIXTURE_UNITS, FIXTURE_ROLES)

export type RoleChecks = [
  Assert<Equal<RegisteredRole, 'owner' | 'admin' | 'member' | 'support' | 'auditor'>>,
  Assert<Equal<Role, RegisteredRole>>,
  Assert<Equal<MembershipRole, RegisteredRole>>,
  Assert<Equal<TenantRole, 'owner' | 'admin' | 'member' | 'auditor'>>,
  Assert<Equal<typeof contracts, KitContracts>>,
  Assert<Equal<(typeof contracts.roles.keys)[number], RegisteredRole>>,
  Assert<Equal<z.infer<typeof contracts.roles.assignableRoleSchema>, TenantRole>>,
  Assert<Equal<z.infer<typeof contracts.roles.idpRoleSchema>, 'admin' | 'member' | 'auditor'>>,
]

// @ts-expect-error contracts built without the app's roles are not this app's
export const refusedNoRoles: KitContracts = buildKitContracts(FIXTURE_UNITS)

// A table keyed by the registered roles must name the added one.
// @ts-expect-error `auditor` is missing
export const labels: Record<RegisteredRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  support: 'Support',
}
