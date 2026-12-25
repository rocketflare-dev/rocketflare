/**
 * What a handle may do is held by the driver seam, on every driver (a kit check: `pnpm test` runs
 * this project under each driver the app runs), under row-level security and without it:
 *
 * - `readOnlyDatabase`: reads answer as the handle's own do, and Postgres refuses every write,
 *   however it is written and whatever the handle is turned into.
 * - A transaction's handle, and its savepoints', refuse once the callback has settled, however the
 *   statement was built and however the transaction ended; what comes after is not affected.
 */
import {
  asDatabaseOwner,
  asTenant,
  type DatabaseHandle,
  type KitDatabase,
  openDatabase,
  ownerDatabase,
  pgErrorCode,
  rows,
  scopedTenantOf,
  tenantDatabase,
} from '@rocketflare/kit-core/db/client'
import { EndedTransactionError } from '@rocketflare/kit-core/db/internal/ended-transactions'
import { READ_ONLY_VIOLATION, readOnlyDatabase } from '@rocketflare/kit-core/db/internal/read-only'
import { groupTypes, tenants, tenantUsers, users } from '@rocketflare/kit-core/schema'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestTenantWithUser } from '../../src/fixtures/auth'
import { setupTestDatabase, testDatabaseUrl } from '../../src/fixtures/db'
import { loadTestApp, testApp } from '../../src/fixtures/test-app'

const fixtures = setupTestDatabase()

describe.each(['off', 'enforce'] as const)('row-level security %s', mode => {
  let handle: DatabaseHandle
  let own: Awaited<ReturnType<typeof createTestTenantWithUser>>
  let other: typeof own
  let source: KitDatabase
  let db: KitDatabase
  const type = (name: string) => ({ tenantId: own.tenant.id, name })
  const names = async () => {
    const mine = eq(groupTypes.tenantId, own.tenant.id)
    const found = await fixtures.select({ name: groupTypes.name }).from(groupTypes).where(mine)
    return found.map(row => row.name).sort()
  }

  beforeAll(async () => {
    await loadTestApp()
    // As a deployed Worker opens it: `postgres` behind its pooler, `neon` over HTTP with a pool of one.
    const url = testDatabaseUrl()
    const env = { ...process.env, DATABASE_URL: url, poolerUrl: url, TENANT_SCOPE_MODE: mode }
    handle = openDatabase(env, testApp().schema) as DatabaseHandle
  })
  afterAll(() => handle.close())
  beforeEach(async () => {
    own = await createTestTenantWithUser(fixtures, 'owner')
    other = await createTestTenantWithUser(fixtures, 'owner')
    await fixtures.insert(groupTypes).values(type('Team'))
    source = tenantDatabase(handle.db, own.tenant.id)
    db = readOnlyDatabase(source)
  })

  describe('a read-only handle', () => {
    const refused = async (work: Promise<unknown>) =>
      expect(
        await work.then(
          () => 'written',
          err => pgErrorCode(err)
        )
      ).toBe(READ_ONLY_VIOLATION)

    it('reads as the handle it wraps', async () => {
      const mine = eq(tenantUsers.tenantId, own.tenant.id)
      const joined = (on: KitDatabase) =>
        on
          .select({ user: users.id, tenant: tenants })
          .from(tenantUsers)
          .innerJoin(users, eq(users.id, tenantUsers.userId))
          .leftJoin(tenants, and(eq(tenants.id, tenantUsers.tenantId), eq(tenants.name, 'none')))
          .where(mine)
      expect(await joined(db)).toEqual([{ user: own.user.id, tenant: null }])
      expect(await joined(db)).toEqual(await joined(source))
      expect(await db.$count(tenantUsers, mine)).toBe(1)
      expect(await db.transaction(tx => tx.$count(tenantUsers, mine))).toBe(1)
      expect(await db.transaction(tx => readOnlyDatabase(tx).$count(tenantUsers, mine))).toBe(1)
      const tenant = { where: eq(tenants.id, own.tenant.id) }
      expect(await db.query.tenants.findFirst(tenant)).toEqual(
        await source.query.tenants.findFirst(tenant)
      )
      expect(rows(await db.execute(sql`select 1 as one`))).toEqual([{ one: 1 }])
      const several = await Promise.all([
        joined(db),
        joined(db),
        db.transaction(tx => joined(tx as KitDatabase)),
      ])
      expect(several.map(r => r.length)).toEqual([1, 1, 1])
    })

    it('reads while its own transaction is open', async () => {
      const mine = eq(groupTypes.tenantId, own.tenant.id)
      const counts = await db.transaction(async tx => [
        await tx.$count(groupTypes, mine),
        await db.$count(groupTypes, mine),
        (await db.select().from(groupTypes).where(mine)).length,
      ])
      expect(counts).toEqual([1, 1, 1])
    })

    it('writes nothing, however it is asked', async () => {
      const insert = sql`insert into group_types (id, tenant_id, name) values (gen_random_uuid(), ${own.tenant.id}, 'raw')`
      await refused(db.insert(groupTypes).values(type('a')).returning())
      await refused(db.update(groupTypes).set({ name: 'b' }).where(eq(groupTypes.name, 'Team')))
      await refused(db.delete(groupTypes).where(eq(groupTypes.tenantId, own.tenant.id)))
      await refused(db.execute(insert) as unknown as Promise<unknown>)
      await refused(db.execute(sql`with w as (${insert} returning 1) select * from w`) as never)
      await refused(db.transaction(tx => tx.insert(groupTypes).values(type('c'))))
      await refused(
        db.transaction(tx => tx.transaction(t => t.insert(groupTypes).values(type('d'))))
      )
      const strict = { isolationLevel: 'repeatable read', accessMode: 'read write' } as const
      await refused(db.transaction(tx => tx.insert(groupTypes).values(type('e')), strict))
      expect(await names()).toEqual(['Team'])
    })

    it('cannot be turned back into one that writes', async () => {
      for (const how of ['set transaction read write', 'set local transaction_read_only = off']) {
        const turned = db.transaction(async tx => {
          await tx.execute(sql.raw(how))
          await tx.insert(groupTypes).values(type('f'))
        })
        await expect(turned, how).rejects.toThrow()
      }
      const write = (on: KitDatabase) => on.insert(groupTypes).values(type('g'))
      await refused(asDatabaseOwner(db, write))
      await refused(db.transaction(tx => asDatabaseOwner(tx as KitDatabase, write)))
      await refused(asTenant(db, own.tenant.id, write))
      await refused(write(ownerDatabase(db)))
      await refused(write(tenantDatabase(db, own.tenant.id)))
      await refused(write(readOnlyDatabase(db)))
      expect(await names()).toEqual(['Team'])
    })

    it('has its queries ended when its time to read is up', async () => {
      const slow = sql`select pg_sleep(5)`
      const until = (ms: number) => readOnlyDatabase(source, Date.now() + ms)
      const same = tenantDatabase(until(150), own.tenant.id)
      const runs = [
        () => until(150).execute(slow),
        () => until(150).transaction(tx => tx.execute(slow)),
        () => same.execute(slow),
      ]
      const ended = async (work: Promise<unknown>) =>
        expect(await work.then(() => 'ran', pgErrorCode)).toBe('57014')
      for (const run of runs) {
        const began = Date.now()
        await ended(run())
        expect(Date.now() - began).toBeLessThan(3_000)
      }
      // The time is the handle's, not each statement's.
      const twice = until(400)
      await twice.execute(sql`select pg_sleep(0.3)`)
      await ended(twice.execute(sql`select pg_sleep(0.3)`))
      await ended(twice.execute(sql`select 1`))
      // The connection is free, and the limit stayed with the handle that had it.
      expect(rows(await db.execute(sql`select 1 as one from pg_sleep(0.3)`))).toEqual([{ one: 1 }])
    })

    it('keeps the scope of the handle it wraps', async () => {
      expect(scopedTenantOf(db)).toBe(mode === 'enforce' ? own.tenant.id : undefined)
      const reads = [
        db.select({ id: tenantUsers.tenantId }).from(tenantUsers),
        db.transaction(tx => tx.select({ id: tenantUsers.tenantId }).from(tenantUsers)),
      ]
      for (const seen of await Promise.all(reads)) {
        const ids = new Set(seen.map(r => r.id))
        expect(ids.has(own.tenant.id)).toBe(true)
        expect(ids.has(other.tenant.id)).toBe(mode === 'off')
      }
      if (mode === 'enforce') expect(() => tenantDatabase(db, other.tenant.id)).toThrow()
      expect(readOnlyDatabase(source)).toBe(db)
      expect(() => readOnlyDatabase({})).toThrow('not a database handle')
    })
  })

  describe('a transaction that has ended', () => {
    type Tx = Parameters<Parameters<KitDatabase['transaction']>[0]>[0]
    const EVERY: Record<string, (tx: Tx) => () => PromiseLike<unknown>> = {
      insert: tx => () => tx.insert(groupTypes).values(type('late')),
      'an insert built before the end': tx => {
        const built = tx.insert(groupTypes).values(type('late')).returning()
        return () => built
      },
      'a query prepared before the end': tx => {
        const prepared = tx.select().from(groupTypes).prepare('late_read')
        return () => prepared.execute()
      },
      select: tx => () => tx.select().from(groupTypes),
      'a relational query': tx => () => tx.query.tenants.findMany(),
      $count: tx => () => tx.$count(groupTypes),
      execute: tx => () => tx.execute(sql`select 1`),
      'a savepoint': tx => () =>
        tx.transaction(async t => t.insert(groupTypes).values(type('late'))),
      'a step to the owner': tx => () =>
        asDatabaseOwner(tx as KitDatabase, on => on.insert(groupTypes).values(type('late'))),
    }
    const ended = async (late: () => PromiseLike<unknown>, what: string) => {
      const outcome = await Promise.resolve()
        .then(late)
        .then(
          () => 'ran',
          err => err
        )
      expect(outcome, what).toBeInstanceOf(EndedTransactionError)
    }

    it('refuses every late statement, committed or rolled back, on each kind of handle', async () => {
      for (const on of [source, db, handle.db]) {
        for (const fails of [false, true]) {
          const late: Record<string, () => PromiseLike<unknown>> = {}
          const work = on.transaction(async tx => {
            for (const [what, make] of Object.entries(EVERY)) late[what] = make(tx)
            await tx.transaction(async inner => {
              for (const [what, make] of Object.entries(EVERY)) late[`inner ${what}`] = make(inner)
            })
            await tx.select().from(groupTypes).limit(1)
            if (fails) throw new Error('rolled back')
          })
          if (fails) await expect(work).rejects.toThrow('rolled back')
          else await work
          for (const [what, run] of Object.entries(late)) await ended(run, what)
        }
      }
      expect(await names()).toEqual(['Team'])
      expect(await source.$count(groupTypes, eq(groupTypes.tenantId, own.tenant.id))).toBe(1)
    })

    it('refuses a savepoint that has ended while its transaction goes on', async () => {
      await source.transaction(async tx => {
        let inner: Tx | undefined
        await tx.transaction(async t => {
          inner = t
          await t.insert(groupTypes).values(type('kept'))
        })
        await ended(() => (inner as Tx).insert(groupTypes).values(type('late')), 'inner')
        await tx.insert(groupTypes).values(type('after'))
      })
      expect(await names()).toEqual(['Team', 'after', 'kept'])
    })

    it('refuses the rest of work left running in a savepoint', async () => {
      let rest: Promise<unknown> | undefined
      let refused = false
      let go = () => {}
      const gate = new Promise<void>(resolve => {
        go = resolve
      })
      await source
        .transaction(async tx => {
          rest = tx.transaction(async inner => {
            await inner.insert(groupTypes).values(type('started'))
            await gate
            await ended(() => inner.transaction(async () => {}), 'a savepoint in it')
            await ended(() => inner.insert(groupTypes).values(type('late')), 'an insert in it')
            refused = true
          })
          // A driver may reject the savepoint itself, in its own words.
          rest.catch(() => {})
          await tx.select().from(groupTypes).limit(1)
        })
        .catch(() => {})
      go()
      await rest?.catch(() => {})
      await vi.waitFor(() => expect(refused).toBe(true))
      expect(await names()).not.toContain('late')
    })
  })
})
