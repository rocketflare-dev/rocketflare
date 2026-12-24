/**
 * The organisation's external users (people holding an `external` role, `AddedRole.external`) as a
 * predicate over `tenant_users`. They hold a membership like anybody, so every read that means "the
 * organisation's own people" says so with one of these. Both are `undefined`, leaving the query as
 * it was, in an app that declares no external role.
 */
import { notInArray, type SQL } from 'drizzle-orm'
import { rolesOf } from '../http/middleware/internal/permissions'
import type { AuthContext } from '../http/types'
import { externalRoles, type RoleMatrix } from '../permissions/roles'
import { tenantUsers } from './internal/tables/tenant-users'

/** Only staff, whoever asks: pickers, assignees and anything that hands a person work. */
export function staffMembers(matrix: RoleMatrix<string>): SQL | undefined {
  const external = externalRoles(matrix)
  return external.length > 0
    ? notInArray(tenantUsers.role, external as (typeof tenantUsers.$inferSelect.role)[])
    : undefined
}

/** The members this reader may know of: staff, and external users with `read ExternalMember`. */
export function visibleMembers(auth: Pick<AuthContext, 'ability'>): SQL | undefined {
  return auth.ability.can('read', 'ExternalMember') ? undefined : staffMembers(rolesOf(auth))
}
