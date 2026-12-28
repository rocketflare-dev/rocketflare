/**
 * The organisation's people, for the search box: by name or email, for those who may open
 * Settings → People, which is where each one opens.
 */
import { SEARCH_KIND } from '@rocketflare/kit-contracts/search'
import { and, asc, eq, sql } from 'drizzle-orm'
import { tenantUsers, users } from '../schema'
import { nameRank, namesMatch } from './match'
import type { SearchList } from './search'

export const peopleSearchList: SearchList = {
  kind: SEARCH_KIND.person,
  label: 'People',
  order: 40,
  guard: { action: 'manage', subject: 'TenantMember' },
  async find({ db, tenantId }, { q, limit }) {
    const both = sql`(coalesce(${users.name}, '') || ' ' || ${users.email})`
    const rows = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(and(eq(tenantUsers.tenantId, tenantId), namesMatch(both, q)))
      .orderBy(asc(nameRank(sql`coalesce(${users.name}, ${users.email})`, q)), asc(users.email))
      .limit(limit)
    return rows.map(r => ({
      id: r.id,
      title: r.name || r.email,
      detail: r.name ? r.email : null,
      href: `/settings?tab=people&member=${encodeURIComponent(r.id)}`,
    }))
  },
}
