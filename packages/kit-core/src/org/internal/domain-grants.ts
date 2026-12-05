/**
 * Domain grants — "group X holds role R in unit D" (`org/tables/domain-grants.ts`).
 *
 * Two halves. The READ every non-cookie credential needs (`listUserDomainGrants`: an API key, an
 * MCP token, an agent run's requester — the cookie path gets the same rows from `resolveSession`'s
 * LATERAL join), and the admin half behind `/api/domain-grants`. Every query names the tenant, and
 * a group id from a client is checked against it before it is stored (`assertGroupsInTenant`).
 *
 * Which units a grant may name comes from the caller (on a request `unitsOf(c)`, the app's
 * `kit.units`), and is only ever a governed one: a kit unit is never grantable.
 */
import type {
  DomainGrant,
  DomainGrantRole,
  DomainUnit,
} from '@rocketflare/kit-contracts/org/domain-grants'
import { and, asc, eq } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import { NotFoundError } from '../../http/errors'
import type { HeldDomainGrant } from '../../permissions/internal/domains'
import { domainGrants, groupMembers, groups, groupTypes } from '../../schema'
import { type CoreUnit, isGovernedUnit } from '../../units/units'
import { assertGroupsInTenant } from './groups'

/** The grants one person holds in one tenant, through every group they are in. */
export async function listUserDomainGrants(
  db: KitDatabase,
  tenantId: string,
  userId: string
): Promise<HeldDomainGrant[]> {
  return db
    .select({ domain: domainGrants.domain, role: domainGrants.role })
    .from(domainGrants)
    .innerJoin(
      groupMembers,
      and(eq(groupMembers.groupId, domainGrants.groupId), eq(groupMembers.tenantId, tenantId))
    )
    .where(and(eq(domainGrants.tenantId, tenantId), eq(groupMembers.userId, userId)))
    .orderBy(asc(domainGrants.domain), asc(domainGrants.role))
}

/** Every unit a grant may name, in unit order: the governed units of `units`, never the kit's. */
export function grantableUnits(units: readonly CoreUnit[]): DomainUnit[] {
  return units.filter(isGovernedUnit).map(unit => ({
    id: unit.id,
    kind: unit.kind,
    dependsOn: [...(unit.dependsOn ?? [])],
  }))
}

/** 404 `unknown_domain` unless `domain` names a grantable unit of `units`. */
export function assertGrantableUnit(units: readonly CoreUnit[], domain: string): void {
  if (!grantableUnits(units).some(unit => unit.id === domain)) {
    throw new NotFoundError(`No installed domain or plugin is called '${domain}'`, 'unknown_domain')
  }
}

/** Every grant in the organisation, with each group's name and type, for the admin list. */
export async function listDomainGrants(db: KitDatabase, tenantId: string): Promise<DomainGrant[]> {
  return db
    .select({
      domain: domainGrants.domain,
      groupId: domainGrants.groupId,
      groupName: groups.name,
      groupTypeName: groupTypes.name,
      role: domainGrants.role,
      createdAt: domainGrants.createdAt,
      updatedAt: domainGrants.updatedAt,
    })
    .from(domainGrants)
    .innerJoin(groups, eq(groups.id, domainGrants.groupId))
    .innerJoin(groupTypes, eq(groupTypes.id, groups.groupTypeId))
    .where(eq(domainGrants.tenantId, tenantId))
    .orderBy(asc(domainGrants.domain), asc(groupTypes.name), asc(groups.name))
}

export interface SetDomainGrantInput {
  domain: string
  groupId: string
  role: DomainGrantRole
  grantedByUserId: string
}

/**
 * Create or change one grant. 404 `unknown_domain` for a unit that is not installed, 400
 * `unknown_group` for a group of another organisation (or none). Answers the stored row.
 */
export async function setDomainGrant(
  db: KitDatabase,
  tenantId: string,
  units: readonly CoreUnit[],
  input: SetDomainGrantInput
): Promise<DomainGrant> {
  assertGrantableUnit(units, input.domain)
  await assertGroupsInTenant(db, tenantId, [input.groupId])
  await db
    .insert(domainGrants)
    .values({
      tenantId,
      domain: input.domain,
      groupId: input.groupId,
      role: input.role,
      grantedByUserId: input.grantedByUserId,
    })
    .onConflictDoUpdate({
      target: [domainGrants.tenantId, domainGrants.domain, domainGrants.groupId],
      set: { role: input.role, grantedByUserId: input.grantedByUserId, updatedAt: new Date() },
    })
  const row = (await listDomainGrants(db, tenantId)).find(
    g => g.domain === input.domain && g.groupId === input.groupId
  )
  if (!row) throw new Error('setDomainGrant: the grant was not stored')
  return row
}

/** Remove one grant. 404 `domain_grant_not_found` when there is none. */
export async function removeDomainGrant(
  db: KitDatabase,
  tenantId: string,
  domain: string,
  groupId: string
): Promise<void> {
  const removed = await db
    .delete(domainGrants)
    .where(
      and(
        eq(domainGrants.tenantId, tenantId),
        eq(domainGrants.domain, domain),
        eq(domainGrants.groupId, groupId)
      )
    )
    .returning({ groupId: domainGrants.groupId })
  if (removed.length === 0) {
    throw new NotFoundError('That group holds no grant in that domain', 'domain_grant_not_found')
  }
}
