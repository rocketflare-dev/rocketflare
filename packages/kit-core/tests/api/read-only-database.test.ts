/**
 * `readOnlyDatabase`: reads answer as the handle's own do, and Postgres refuses every write, however
 * it is written and whatever the handle is turned into. Under row-level security and without it.
 */
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testApp } from '@rocketflare/kit-testkit/fixtures/test-app'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  asDatabaseOwner,
  asTenant,
  type Database,
  type DatabaseHandle,
  openDatabase,
  ownerDatabase,
  pgErrorCode,
  rows,
  scopedTenantOf,
  tenantDatabase,
} from '../../src/db/client'
import { READ_ONLY_VIOLATION, readOnlyDatabase } from '../../src/db/internal/read-only'
import { groupTypes, tenants, tenantUsers, users } from '../../src/schema'

const fixtures = setupTestDatabase()

describe.each(['off', 'enforce'] as const)('a read-only handle, row-level security %s', mode => {
  let handle: DatabaseHandle
  let own: Awaited<ReturnType<typeof createTestTenantWithUser>>
  let other: typeof own
  let source: Database
  let db: Database
  const type = (name: string) => ({ tenantId: own.tenant.id, name })
  const refused = async (work: Promise<unknown>) =>
    expect(
      await work.then(
        () => 'written',
        err => pgErrorCode(err)
      )
    ).toBe(READ_ONLY_VIOLATION)

  beforeAll(async () => {
    const env = { ...process.env, TENANT_SCOPE_MODE: mode }
    handle = openDatabase(env, testApp().schema) as DatabaseHandle
    own = await createTestTenantWithUser(fixtures, 'owner')
    other = await createTestTenantWithUser(fixtures, 'owner')
    await fixtures.insert(groupTypes).values(type('Team'))
    source = tenantDatabase(handle.db, own.tenant.id)
    db = readOnlyDatabase(source)
  })
  afterAll(() => handle.close())

  it('reads as the handle it wraps', async () => {
    const mine = eq(tenantUsers.tenantId, own.tenant.id)
    const joined = (on: Database) =>
      on
        .select({ user: users.id, tenant: tenants })
        .from(tenantUsers)
        .innerJoin(users, eq(users.id, tenantUsers.userId))
        .leftJoin(tenants, and(eq(tenants.id, tenantUsers.tenantId), eq(tenants.name, 'none')))
        .where(mine)
    expect(await joined(db)).toEqual([{ user: own.user.id, tenant: null }])
    expect(await joined(db)).toEqual(await joined(source))
    expect(await db.$count(tenantUsers, mine)).toBe(1)
    expect(await db.query.tenants.findFirst({ where: eq(tenants.id, own.tenant.id) })).toEqual(
      await source.query.tenants.findFirst({ where: eq(tenants.id, own.tenant.id) })
    )
    expect(rows(await db.execute(sql`select 1 as one`))).toEqual([{ one: 1 }])
    const several = await Promise.all([joined(db), joined(db), db.transaction(tx => joined(tx))])
    expect(several.map(r => r.length)).toEqual([1, 1, 1])
  })

  it('writes nothing, however it is asked', async () => {
    const insert = sql`insert into group_types (id, tenant_id, name) values (gen_random_uuid(), ${own.tenant.id}, 'raw')`
    await refused(db.insert(groupTypes).values(type('a')).returning())
    await refused(db.update(groupTypes).set({ name: 'b' }).where(eq(groupTypes.name, 'Team')))
    await refused(db.delete(groupTypes).where(eq(groupTypes.tenantId, own.tenant.id)))
    await refused(db.execute(insert) as unknown as Promise<unknown>)
    await refused(db.execute(sql`with w as (${insert} returning 1) select * from w`) as never)
    await refused(db.transaction(tx => tx.insert(groupTypes).values(type('c'))))
    await refused(db.transaction(tx => tx.transaction(t => t.insert(groupTypes).values(type('d')))))
    const strict = { isolationLevel: 'repeatable read' } as const
    await refused(db.transaction(tx => tx.insert(groupTypes).values(type('e')), strict))
    const found = await fixtures
      .select({ name: groupTypes.name })
      .from(groupTypes)
      .where(eq(groupTypes.tenantId, own.tenant.id))
    expect(found).toEqual([{ name: 'Team' }])
  })

  it('cannot be turned back into one that writes', async () => {
    for (const how of ['set transaction read write', 'set local transaction_read_only = off']) {
      const turned = db.transaction(async tx => {
        await tx.execute(sql.raw(how))
        await tx.insert(groupTypes).values(type('f'))
      })
      await expect(turned, how).rejects.toThrow()
    }
    const write = (on: Database) => on.insert(groupTypes).values(type('g'))
    await refused(asDatabaseOwner(db, write))
    await refused(db.transaction(tx => asDatabaseOwner(tx as Database, write)))
    await refused(asTenant(db, own.tenant.id, write))
    await refused(write(ownerDatabase(db)))
    await refused(write(tenantDatabase(db, own.tenant.id)))
    await refused(write(readOnlyDatabase(db)))
    expect(await fixtures.$count(groupTypes, eq(groupTypes.tenantId, own.tenant.id))).toBe(1)
  })

  it('keeps the scope of the handle it wraps', async () => {
    expect(scopedTenantOf(db)).toBe(mode === 'enforce' ? own.tenant.id : undefined)
    const seen = await db.select({ id: tenantUsers.tenantId }).from(tenantUsers)
    const ids = new Set(seen.map(r => r.id))
    expect(ids.has(other.tenant.id)).toBe(mode === 'off')
    if (mode === 'enforce') expect(() => tenantDatabase(db, other.tenant.id)).toThrow()
    expect(readOnlyDatabase(source)).toBe(db)
    expect(() => readOnlyDatabase({})).toThrow('not a database handle')
  })
})
