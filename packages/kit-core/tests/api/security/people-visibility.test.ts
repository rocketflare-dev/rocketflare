/**
 * Whom an organisation's own connection can see and change in `users`, which has no `tenant_id`: the two
 * policies of `db/internal/rls.ts`, read with no predicate of the query's own to hide a mistake in them.
 */
import { pgErrorCode, rows, tenantDatabase } from '@rocketflare/kit-core/db/client'
import { activityEvents, tenantDepartures, tenantUsers, users } from '@rocketflare/kit-core/schema'
import { createTestTenant, createTestUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq, inArray, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { APP_ROLE } from '../../../src/db/internal/rls'

const db = setupTestDatabase()

/** Who each person is to organisation `here`, and whether it may see them. */
const PEOPLE = {
  member: true,
  outsideMember: true,
  departed: true,
  inTheLog: true,
  memberElsewhere: false,
  departedElsewhere: false,
  inTheLogElsewhere: false,
  subjectOfSomethingElse: false,
  nobody: false,
} as const
type Who = keyof typeof PEOPLE

let here: string
let there: string
const ids = {} as Record<Who, string>

beforeEach(async () => {
  here = (await createTestTenant(db)).id
  there = (await createTestTenant(db)).id
  for (const who of Object.keys(PEOPLE) as Who[]) ids[who] = (await createTestUser(db)).id
  await db.insert(tenantUsers).values([
    { tenantId: here, userId: ids.member, role: 'member' },
    { tenantId: here, userId: ids.outsideMember, role: 'support' },
    { tenantId: there, userId: ids.memberElsewhere, role: 'owner' },
  ])
  await db.insert(tenantDepartures).values([
    { tenantId: here, userId: ids.departed, how: 'left' },
    { tenantId: there, userId: ids.departedElsewhere, how: 'left' },
  ])
  const joined = { type: 'member.joined', subjectType: 'TenantMember' } as const
  await db.insert(activityEvents).values([
    { ...joined, tenantId: here, subjectId: ids.inTheLog },
    { ...joined, tenantId: there, subjectId: ids.inTheLogElsewhere },
    { ...joined, tenantId: here, subjectType: 'Document', subjectId: ids.subjectOfSomethingElse },
  ])
})

const name = (id: string) => (Object.keys(ids) as Who[]).find(who => ids[who] === id)
const expected = (Object.keys(PEOPLE) as Who[]).filter(who => PEOPLE[who]).sort()

describe('an organisation’s connection, over users', () => {
  it('sees its members and its former members, and nobody else', async () => {
    const seen = await tenantDatabase(db, here, 'enforce').select({ id: users.id }).from(users)
    expect(seen.map(row => name(row.id)).sort()).toEqual(expected)
  })

  it('changes its members alone', async () => {
    const all = inArray(users.id, Object.values(ids))
    const scoped = tenantDatabase(db, here, 'enforce')
    const changed = await scoped
      .update(users)
      .set({ name: 'Changed' })
      .where(all)
      .returning({ id: users.id })
    expect(changed.map(row => name(row.id)).sort()).toEqual(['member', 'outsideMember'])
    const named = await db.select({ id: users.id }).from(users).where(eq(users.name, 'Changed'))
    expect(named.map(row => name(row.id)).sort()).toEqual(['member', 'outsideMember'])
  })

  it('creates nobody', async () => {
    const created = tenantDatabase(db, here, 'enforce')
      .insert(users)
      .values({ email: `${crypto.randomUUID()}@example.test`, name: 'New' })
    expect(pgErrorCode(await created.then(() => null).catch((err: unknown) => err))).toBe('42501')
  })

  it('sees nobody with no organisation set', async () => {
    const seen = await db.transaction(async tx => {
      await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
      return tx.select({ id: users.id }).from(users)
    })
    expect(seen).toEqual([])
  })

  it('looks each person up, and does not read the organisation’s whole membership for one', async () => {
    const plan = await db.transaction(async tx => {
      // Enough people for reading them all to cost more than looking one up.
      await tx.execute(sql`
        with crowd as (
          insert into users (email, name)
          select gen_random_uuid()::text || '@example.test', 'Crowd' from generate_series(1, 2000) returning id
        ), joined as (
          insert into tenant_users (tenant_id, user_id, role) select ${here}::uuid, id, 'member' from crowd
        )
        insert into activity_events (tenant_id, type, subject_type, subject_id)
        select ${here}::uuid, 'member.joined', 'TenantMember', id::text from crowd`)
      await tx.execute(sql.raw('analyze users, tenant_users, activity_events'))
      await tx.execute(sql`select set_config('app.tenant_id', ${here}, true)`)
      await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
      return rows<{ 'QUERY PLAN': string }>(
        await tx.execute(sql`explain select name from users where id = ${ids.member}::uuid`)
      ).map(row => row['QUERY PLAN'])
    })
    const text = plan.join('\n')
    for (const [table, person] of [
      ['tenant_users', 'user_id'],
      ['activity_events', 'subject_id'],
    ]) {
      const at = plan.findIndex(line => line.includes(` on ${table}`))
      expect(at, `${table} in\n${text}`).toBeGreaterThan(-1)
      // An index condition on the person: a filter on them would read every row first.
      expect(plan[at + 1], text).toMatch(new RegExp(`Index Cond: .*\\b${person} = `))
    }
  })
})
