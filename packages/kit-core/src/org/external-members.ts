/**
 * Which members are the organisation's own people, as predicates over `tenant_users`. An external
 * user (`AddedRole.external`) holds a membership like anybody, and so does a person left in a role
 * the app no longer declares, who may have been one: neither is staff. Every read that means "the
 * organisation's own people", or that names a member to somebody, says so with one of these.
 */
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { rolesOf } from '../http/middleware/internal/permissions'
import type { AuthContext } from '../http/types'
import { externalRoles, type RoleMatrix, staffRoles } from '../permissions/roles'
import { tenantUsers } from './internal/tables/tenant-users'

type StoredRole = typeof tenantUsers.$inferSelect.role
type Reader = Pick<AuthContext, 'ability'>

const seesExternal = (auth: Reader) => auth.ability.can('read', 'ExternalMember')

/** Only staff, whoever asks: pickers, assignees and anything that hands a person work. */
export function staffMembers(matrix: RoleMatrix<string>): SQL {
  return inArray(tenantUsers.role, staffRoles(matrix) as StoredRole[])
}

/** The members this reader may know of: staff, and everybody with `read ExternalMember`. */
export function visibleMembers(auth: Reader): SQL | undefined {
  return seesExternal(auth) ? undefined : staffMembers(rolesOf(auth))
}

/**
 * The same over `group_members` (`alias`: that table's name in the query), for a group in which one
 * was left. No reader is the kit's own bookkeeping, which leaves nobody out. The organisation is a value and
 * not the row's own column, so that Postgres reads who is external once and not for each membership.
 */
export function visibleGroupMembers(auth: Reader | undefined, alias: SQL, tenantId: string): SQL {
  if (!auth || seesExternal(auth)) return sql`true`
  const staff = sql.join(
    staffRoles(rolesOf(auth)).map(role => sql`${role}`),
    sql`, `
  )
  return sql`${alias}.user_id not in (select tu.user_id from "tenant_users" tu where tu.tenant_id = ${tenantId} and tu.role not in (${staff}))`
}

/** An activity row, as far as it says whose it is. */
interface ActivityRow {
  userId: string | null
  subjectType: string | null
  subjectId: string | null
  metadata: Record<string, unknown>
}

/** The subject types of a row about a person, whose id its `subjectId` is. */
export const PERSON_SUBJECTS = ['TenantMember', 'user']
/** Where the kit's own rows name a role. */
const ROLE_KEYS = ['role', 'from', 'to']

/** The person a row is about, when it is about one. */
export const personIn = (row: Pick<ActivityRow, 'subjectType' | 'subjectId'>): string | null =>
  PERSON_SUBJECTS.includes(row.subjectType ?? '') ? row.subjectId : null

/**
 * A row for this reader: about a person they may not be told of (`named`, {@link namedTo} over
 * {@link personIn}), it says neither who nor, in any row, a role that is not staff's.
 */
export function withoutExternal<R extends ActivityRow>(auth: Reader, row: R, named: boolean): R {
  if (seesExternal(auth)) return row
  const staff = staffRoles(rolesOf(auth))
  const metadata = Object.fromEntries(
    Object.entries(row.metadata).filter(
      ([key, value]) =>
        !(ROLE_KEYS.includes(key) && typeof value === 'string' && !staff.includes(value))
    )
  ) as R['metadata']
  const subject = personIn(row)
  if (subject === null || named) return { ...row, metadata }
  // Somebody who joined or left by themselves is who acted, too.
  return { ...row, metadata, subjectId: null, userId: row.userId === subject ? null : row.userId }
}

/**
 * Whether this reader may be told who `userId` is, over the people a page names. A person who left
 * holds no role to judge by, so in an app with external roles only the platform's admins among them
 * are named.
 */
export async function namedTo(
  db: KitDatabase,
  tenantId: string,
  auth: Reader,
  userIds: readonly (string | null)[]
): Promise<(person: { userId: string | null; isGlobalAdmin: boolean }) => boolean> {
  const ids = [...new Set(userIds.filter(id => id !== null))]
  if (seesExternal(auth) || ids.length === 0) return () => true
  const matrix = rolesOf(auth)
  const staff = staffRoles(matrix)
  const nameDeparted = externalRoles(matrix).length === 0
  const rows = await db
    .select({ userId: tenantUsers.userId, role: tenantUsers.role })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), inArray(tenantUsers.userId, ids)))
  const held = new Map<string, string>(rows.map(r => [r.userId, r.role]))
  return ({ userId, isGlobalAdmin }) => {
    const role = held.get(userId ?? '')
    return role === undefined ? nameDeparted || isGlobalAdmin : staff.includes(role)
  }
}
