/**
 * The CONFORMANCE suites for the database driver seam (`packages/kit-testkit/README.md`, "Driver
 * conformance"): every test states one equivalence and passes UNCHANGED under every driver. A
 * runtime runs them by handing in its database (`DatabaseImplementation`): the driver kit check
 * (`checks/driver/`, over `./database-host.ts`) runs them under `postgres`, and `pnpm test` again
 * under `neon` where the app runs both. A test that fails under one driver is a hole in the opener
 * the implementation hands in (`src/db/client.ts` here) or in the guard over app code: fix it
 * THERE, never by skipping or weakening the test
 * (`packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts` fails a skip or a
 * per-driver expectation in this file).
 *
 * Everything goes through `open()`, the runtime's own path (under `neon`: neon-http for queries,
 * the WebSocket pool for transactions), NOT the pool-only handle scripts and fixtures get.
 */

import {
  budgetOverview,
  resolveBudgetChain,
  setBudgetOverride,
} from '@rocketflare/kit-agents/budgets/budgets'
import { agentSpendToday } from '@rocketflare/kit-agents/budgets/internal/run-spend'
import { createAgentDirectory } from '@rocketflare/kit-agents/definition'
import { agentRuns } from '@rocketflare/kit-agents/schema'
import { ingestText } from '@rocketflare/kit-ai/knowledge/documents/ingest'
import {
  ingestPlatformText,
  prunePlatformText,
} from '@rocketflare/kit-ai/knowledge/documents/internal/platform-documents'
import { searchKnowledgeChunks } from '@rocketflare/kit-ai/knowledge/internal/retrieval'
import { aiUsage } from '@rocketflare/kit-ai/schema'
import { MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import type { RegisteredBindings } from '@rocketflare/kit-contracts/registry/registry'
import type { AppConfig } from '@rocketflare/kit-core/config/registry'
import {
  affected,
  asDatabaseOwner,
  asTenant,
  type CreateDatabaseOptions,
  DATABASE_DRIVERS,
  type DatabaseHandle,
  isUniqueViolation,
  pgErrorCode,
  rows,
  tenantDatabase,
} from '@rocketflare/kit-core/db/client'
import { beginRequestMemo } from '@rocketflare/kit-core/db/internal/request-memo'
import { withTenantScope } from '@rocketflare/kit-core/db/internal/tenant-scope'
import { listFeatureFlagRows } from '@rocketflare/kit-core/features/internal/features'
import { classifyInfrastructureError } from '@rocketflare/kit-core/http/errors'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { resolveSession } from '@rocketflare/kit-core/identity/sessions/internal/sessions'
import { evaluateSsoPolicyForAll } from '@rocketflare/kit-core/identity/sign-in/sso-policy'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import { isUnitOff } from '@rocketflare/kit-core/org/internal/domain-switch'
import { getSingleTenant } from '@rocketflare/kit-core/org/internal/tenant-creation'
import { tenantStatusOf } from '@rocketflare/kit-core/org/internal/tenant-status'
import { fullAccessScope } from '@rocketflare/kit-core/permissions/internal/access'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import {
  aiSpans,
  domainSettings,
  featureFlags,
  oauthProviders,
  pluginEvents,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@rocketflare/kit-core/schema'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { identityFor, type PluginSignInInput, provisionFor } from '@rocketflare/kit-sdk/identity'
import { and, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { PinoLogger } from 'hono-pino'
import { afterAll, expect, it } from 'vitest'
import {
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  uniqueId,
} from '../fixtures/auth'
import { setupTestDatabase } from '../fixtures/db'
import { testHost } from '../fixtures/entry-points'
import { FIXTURE_AGENT, fixtureServer } from '../fixtures/fixture-agents'
import { statementRecorder, statementsOn } from '../fixtures/statements'
import { conformance, whenComposed } from './index'

/** What a runtime hands the database suites: its driver, opened its own way. */
export interface DatabaseImplementation {
  /** The driver's name, in each suite's title. */
  readonly driver: string
  /**
   * A handle over the test database, through the runtime's own opener, with the opener's
   * options (`instrument`) passed through.
   */
  open(options?: Pick<CreateDatabaseOptions, 'instrument'>): DatabaseHandle
  /** A handle through the same opener to a database nothing answers on. */
  openUnreachable(): DatabaseHandle
  /** Runs the migrator over the test database, under this driver. */
  migrate(): Promise<void>
  /** The runtime's environment for a test, with `overrides` applied (the app's config reads it). */
  env(overrides?: Record<string, string>): RegisteredBindings
  /** The app's config over that environment. */
  config(env: RegisteredBindings): AppConfig
  /** The runtime's platform over that environment. */
  platform(env: RegisteredBindings): Platform
}

/** Opens handles through the implementation and closes every one after the file. */
function handlesOf(
  database: DatabaseImplementation
): (options?: Pick<CreateDatabaseOptions, 'instrument'>) => DatabaseHandle {
  const handles: DatabaseHandle[] = []
  afterAll(async () => {
    await Promise.all(handles.map(h => h.close()))
  })
  return options => {
    const handle = database.open(options)
    handles.push(handle)
    return handle
  }
}

/** Raw results, errors, transactions and the kit's raw-SQL readers, the same under the driver. */
export const describeDatabase = conformance(
  'database:driver',
  (database: DatabaseImplementation) => `database driver: ${database.driver}`,
  database => {
    const fixtures = setupTestDatabase()
    const open = handlesOf(database)

    it('runs under the driver the environment selects', () => {
      expect(DATABASE_DRIVERS).toContain(database.driver)
    })

    // One probe, read over HTTP (a plain query) and over the WebSocket pool (inside a transaction),
    // because under `neon` those are two different clients with their own type handling.
    const PROBE = sql`
    SELECT 1::int AS n, 9007199254740993::bigint AS big, 1.5::numeric AS num, 1.5::float8 AS f,
           true AS b, '{"a":1}'::jsonb AS j, to_jsonb(ARRAY['x','y']) AS json_arr,
           ARRAY['x','y']::text[] AS text_arr, ARRAY[1,2]::int[] AS int_arr,
           ARRAY[3]::bigint[] AS big_arr, ARRAY[true,false] AS bool_arr,
           ARRAY['00000000-0000-4000-8000-000000000001'::uuid] AS uuid_arr,
           ARRAY['{"a":1}'::jsonb] AS jsonb_arr,
           '[1,2,3]'::vector AS v, '2026-01-02 03:04:05.678+00'::timestamptz AS tstz,
           '2026-01-02 03:04:05.678'::timestamp AS ts, '2026-01-02'::date AS d,
           ARRAY['2026-01-02 03:04:05+00'::timestamptz] AS tstz_arr, '1 day'::interval AS iv,
           NULL AS nothing`
    const EXPECTED = {
      n: 1,
      // bigint and numeric stay strings — never silently rounded through a JS number.
      big: '9007199254740993',
      num: '1.5',
      f: 1.5,
      b: true,
      j: { a: 1 },
      json_arr: ['x', 'y'],
      // Raw arrays parse to arrays under both (client.ts `ARRAY_PARSERS`).
      text_arr: ['x', 'y'],
      int_arr: [1, 2],
      big_arr: ['3'],
      bool_arr: [true, false],
      uuid_arr: ['00000000-0000-4000-8000-000000000001'],
      jsonb_arr: [{ a: 1 }],
      v: '[1,2,3]',
      // Raw date/time values are Postgres's text under both (drizzle keeps them unparsed so its
      // column mappers can): code reading one from raw SQL parses it itself.
      tstz: '2026-01-02 03:04:05.678+00',
      ts: '2026-01-02 03:04:05.678',
      d: '2026-01-02',
      tstz_arr: '{"2026-01-02 03:04:05+00"}',
      iv: '1 day',
      nothing: null,
    }

    it('hands the driver’s own client to the app’s instrumentation: a plain statement and one in a transaction both pass it', async () => {
      const recorder = statementRecorder()
      const { db } = open({ instrument: recorder.instrument })
      await db.execute(sql`SELECT 'instrumented outside' AS probe`)
      await db.transaction(async tx => tx.execute(sql`SELECT 'instrumented inside' AS probe`))
      expect(recorder.statements.filter(s => s.includes('instrumented'))).toEqual([
        "SELECT 'instrumented outside' AS probe",
        "SELECT 'instrumented inside' AS probe",
      ])
    })

    it('rows() reads a raw result: every type parses the same way under both drivers', async () => {
      const { db } = open()
      expect(rows(await db.execute(PROBE))[0]).toEqual(EXPECTED)
      expect(rows(await db.execute(sql`SELECT 1 WHERE false`))).toEqual([])
    })

    it('… and the same inside a transaction', async () => {
      const { db } = open()
      const inside = await db.transaction(async tx => rows(await tx.execute(PROBE))[0])
      expect(inside).toEqual(EXPECTED)
    })

    it('a unique violation reads as one (pgErrorCode / isUniqueViolation), in and out of a transaction', async () => {
      const { db } = open()
      // Raised by name, so no table is touched: the SQLSTATE is the thing under test.
      const violate = sql`DO $$ BEGIN RAISE unique_violation USING MESSAGE = 'driver probe'; END $$`
      const failure = (run: () => Promise<unknown>) =>
        run().then(
          () => null,
          (error: unknown) => error
        )
      const plain = await failure(() => db.execute(violate))
      const inTx = await failure(() => db.transaction(async tx => tx.execute(violate)))
      expect(pgErrorCode(plain)).toBe('23505')
      expect(isUniqueViolation(plain)).toBe(true)
      expect(pgErrorCode(inTx)).toBe('23505')
      expect(isUniqueViolation(inTx)).toBe(true)
      expect(isUniqueViolation(new Error('not a database error'))).toBe(false)
    })

    it('isUniqueViolation(err, constraint) matches the constraint the error names, in and out of a transaction', async () => {
      const { db } = open()
      const violate = sql`DO $$ BEGIN RAISE unique_violation USING MESSAGE = 'driver probe', CONSTRAINT = 'probe_slug_unique'; END $$`
      const failure = (run: () => Promise<unknown>) =>
        run().then(
          () => null,
          (error: unknown) => error
        )
      for (const error of [
        await failure(() => db.execute(violate)),
        await failure(() => db.transaction(async tx => tx.execute(violate))),
      ]) {
        expect(isUniqueViolation(error, 'probe_slug_unique')).toBe(true)
        expect(isUniqueViolation(error, 'probe_other_unique')).toBe(false)
        expect(isUniqueViolation(error)).toBe(true)
      }
      // Another SQLSTATE naming the same constraint is not a unique violation.
      const other = await failure(() =>
        db.execute(
          sql`DO $$ BEGIN RAISE foreign_key_violation USING MESSAGE = 'driver probe', CONSTRAINT = 'probe_slug_unique'; END $$`
        )
      )
      expect(pgErrorCode(other)).toBe('23503')
      expect(isUniqueViolation(other, 'probe_slug_unique')).toBe(false)
    })

    it('affected() counts an insert / delete without .returning()', async () => {
      const { db } = open()
      const { tenant } = await createTestTenantWithUser(fixtures)
      const span = (id: string) => ({
        tenantId: tenant.id,
        traceId: 'd'.repeat(32),
        spanId: id,
        name: 'driver probe',
        kind: 'llm' as const,
        status: 'ok' as const,
        startedAt: new Date(),
        endedAt: new Date(),
        durationMs: 0,
        attributes: {},
      })
      expect(
        affected(await db.insert(aiSpans).values([span('1'.repeat(16)), span('2'.repeat(16))]))
      ).toBe(2)
      expect(affected(await db.delete(aiSpans).where(eq(aiSpans.tenantId, tenant.id)))).toBe(2)
      expect(affected(await db.delete(aiSpans).where(eq(aiSpans.tenantId, tenant.id)))).toBe(0)
    })

    it('onConflictDoNothing().returning() on a PARTIAL unique index: a row, then none (plugin events)', async () => {
      const { db } = open()
      const { tenant } = await createTestTenantWithUser(fixtures)
      const event = (idempotencyKey: string | null) => ({
        tenantId: tenant.id,
        name: 'driver-probe.thing.happened',
        source: 'driver-probe',
        payload: { n: 1, nested: { ok: true } },
        idempotencyKey,
      })
      const [first] = await db
        .insert(pluginEvents)
        .values(event('k1'))
        .onConflictDoNothing()
        .returning()
      expect(first?.payload).toEqual({ n: 1, nested: { ok: true } })
      expect(first?.createdAt).toBeInstanceOf(Date)
      expect(
        await db.insert(pluginEvents).values(event('k1')).onConflictDoNothing().returning()
      ).toEqual([])
      // NULL keys are never equal: both keyless rows land.
      expect(affected(await db.insert(pluginEvents).values([event(null), event(null)]))).toBe(2)
      expect(
        affected(await db.delete(pluginEvents).where(eq(pluginEvents.tenantId, tenant.id)))
      ).toBe(3)
    })

    it('the query builder maps rows (timestamps as Date) the same under both', async () => {
      const { db } = open()
      const { tenant } = await createTestTenantWithUser(fixtures)
      const [first] = await db
        .select({ id: aiSpans.id })
        .from(aiSpans)
        .where(and(eq(aiSpans.tenantId, tenant.id)))
      expect(first).toBeUndefined()
      const [flag] = await db.select().from(featureFlags).limit(1)
      if (flag) expect(flag.updatedAt).toBeInstanceOf(Date)
    })

    it('transaction: set_config(…, true) and SET LOCAL hold inside, vanish after, roll back on throw', async () => {
      const { db } = open()
      const inside = await db.transaction(async tx => {
        await tx.execute(sql`select set_config('app.tenant_id', 'driver-probe', true)`)
        await tx.execute(sql`set local statement_timeout = 4321`)
        return rows<{ t: string; st: string }>(
          await tx.execute(
            sql`select current_setting('app.tenant_id') as t, current_setting('statement_timeout') as st`
          )
        )[0]
      })
      expect(inside).toEqual({ t: 'driver-probe', st: '4321ms' })

      const after = rows<{ t: string | null }>(
        await db.execute(sql`select nullif(current_setting('app.tenant_id', true), '') as t`)
      )[0]
      expect(after?.t ?? null).toBeNull()

      const { tenant } = await createTestTenantWithUser(fixtures)
      await expect(
        db.transaction(async tx => {
          await tx.insert(aiSpans).values({
            tenantId: tenant.id,
            traceId: 'e'.repeat(32),
            spanId: '3'.repeat(16),
            name: 'rolled back',
            kind: 'llm',
            status: 'ok',
            startedAt: new Date(),
            endedAt: new Date(),
            durationMs: 0,
            attributes: {},
          })
          throw new Error('roll back')
        })
      ).rejects.toThrow('roll back')
      const left = await db.select().from(aiSpans).where(eq(aiSpans.tenantId, tenant.id))
      expect(left).toEqual([])
    })

    it('select … for update in a transaction holds the row: a second one waits, then reads the commit', async () => {
      const first = open().db
      const second = open().db
      const { tenant } = await createTestTenantWithUser(fixtures)
      let waiting: Promise<string | undefined> | undefined
      await first.transaction(async tx => {
        await tx.select().from(tenants).where(eq(tenants.id, tenant.id)).for('update')
        waiting = second.transaction(async tx2 => {
          const [row] = await tx2
            .select({ name: tenants.name })
            .from(tenants)
            .where(eq(tenants.id, tenant.id))
            .for('update')
          return row?.name
        })
        for (let i = 0; i < 300; i++) {
          const blocked = rows<{ n: number }>(
            await fixtures.execute(sql`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query ILIKE '%for update%'
          `)
          )[0]?.n
          if (blocked) break
          await new Promise(resolve => setTimeout(resolve, 10))
        }
        await tx
          .update(tenants)
          .set({ name: 'written under the lock' })
          .where(eq(tenants.id, tenant.id))
      })
      expect(await waiting).toBe('written under the lock')
    })

    it('withTenantScope enforce: the scoped handle sees app.tenant_id', async () => {
      const { db } = open()
      const { tenant } = await createTestTenantWithUser(fixtures)
      const seen = await withTenantScope(db, tenant.id, 'enforce', async scoped =>
        rows<{ t: string }>(await scoped.execute(sql`select current_setting('app.tenant_id') as t`))
      )
      expect(seen[0]?.t).toBe(tenant.id)
    })

    it('a scoped handle answers a forgotten predicate with its own rows, alone and in a transaction, and is traced', async () => {
      const { instrument, statements } = statementRecorder()
      const { db } = open({ instrument })
      const mine = await createTestTenant(fixtures)
      const theirs = await createTestTenant(fixtures)
      const scoped = tenantDatabase(db, mine.id, 'enforce')
      const all = (on: typeof db) => on.select({ id: tenants.id }).from(tenants)
      expect(await all(scoped)).toEqual([{ id: mine.id }])
      expect(statementsOn(statements, 'tenants', 'from')).toBe(1)
      expect(await scoped.transaction(tx => all(tx))).toEqual([{ id: mine.id }])
      expect(
        await scoped.transaction(tx => asDatabaseOwner(tx, async o => (await all(o)).length))
      ).toBeGreaterThan(1)
      const raw = await scoped.execute(sql`select id::text as id from tenants`)
      expect(rows(raw)).toEqual([{ id: mine.id }])
      const write = scoped
        .insert(domainSettings)
        .values({ tenantId: theirs.id, domain: 'x', enabled: true })
      expect(await write.then(() => 'written', pgErrorCode)).toBe('42501')
      const both = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          all(tenantDatabase(db, i % 2 ? mine.id : theirs.id, 'enforce'))
        )
      )
      expect(
        both.every((r, i) => r.length === 1 && r[0]?.id === (i % 2 ? mine.id : theirs.id))
      ).toBe(true)
      expect((await all(db)).length).toBeGreaterThan(1)
    })

    it('a transaction of the owner’s steps into one organisation and back, a throw included', async () => {
      const { db } = open()
      const mine = await createTestTenant(fixtures)
      const theirs = await createTestTenant(fixtures)
      const ids = async (on: typeof db) =>
        (await on.select({ id: tenants.id }).from(tenants)).map(t => t.id)
      const whoAndWhere = async (on: typeof db) =>
        rows<{ who: string; at: string | null }>(
          await on.execute(
            sql`select current_user::text as who, nullif(current_setting('app.tenant_id', true), '') as at`
          )
        )[0]
      await db.transaction(async tx => {
        const before = await whoAndWhere(tx)
        await asTenant(
          tx,
          mine.id,
          async inside => {
            expect(await ids(inside)).toEqual([mine.id])
            // A savepoint is the organisation's too, and either may step out to the owner and back.
            expect(await inside.transaction(ids)).toEqual([mine.id])
            expect((await asDatabaseOwner(inside, ids)).length).toBeGreaterThan(1)
            await inside.transaction(async point => {
              expect((await asDatabaseOwner(point, ids)).length).toBeGreaterThan(1)
              expect(await ids(point)).toEqual([mine.id])
            })
            expect(tenantDatabase(inside, mine.id)).toBe(inside)
            expect(() => tenantDatabase(inside, theirs.id)).toThrow('scoped to')
            await expect(asTenant(inside, theirs.id, ids, 'enforce')).rejects.toThrow('scoped to')
          },
          'enforce'
        )
        expect(await whoAndWhere(tx)).toEqual(before)
        expect((await ids(tx)).length).toBeGreaterThan(1)

        // The caller may catch it and go on: the transaction is the owner's again.
        const failing = asTenant(
          tx,
          mine.id,
          async () => {
            throw new Error('the unit’s own')
          },
          'enforce'
        )
        await expect(failing).rejects.toThrow('the unit’s own')
        expect(await whoAndWhere(tx)).toEqual(before)

        // A failed statement aborts to the savepoint, and the first error is the one reported.
        const refused = tx.transaction(point =>
          asTenant(
            point,
            mine.id,
            inside => inside.insert(domainSettings).values({ tenantId: theirs.id, domain: 'x' }),
            'enforce'
          )
        )
        expect(pgErrorCode(await refused.catch(err => err))).toBe('42501')
        expect(await whoAndWhere(tx)).toEqual(before)
        expect((await ids(tx)).length).toBeGreaterThan(1)
      })
      // Off, the handle is as it was: a unit's own filter is all there is.
      await db.transaction(async tx => {
        expect((await asTenant(tx, mine.id, ids, 'off')).length).toBeGreaterThan(1)
      })
    })

    it('a scoped handle keeps its scope whatever a tracing hook does to the client', async () => {
      // A vendor's hook may send a statement early (await it at once) or late (after work of its own).
      const eager = (call: () => PromiseLike<unknown>) => {
        const sent = call()
        sent.then(
          () => {},
          () => {}
        )
        return sent
      }
      const wrap = (target: object, name: string) => {
        const client = target as Record<string, (...args: unknown[]) => PromiseLike<unknown>>
        const original = client[name] as (...args: unknown[]) => PromiseLike<unknown>
        client[name] = (...args) => eager(() => original.apply(client, args))
      }
      const { db } = open({
        instrument: {
          postgres: client => wrap(client, 'unsafe'),
          neonHttp: query => wrap(query, 'query'),
          neonPool: pool => wrap(pool, 'query'),
        },
      })
      const mine = await createTestTenant(fixtures)
      await createTestTenant(fixtures)
      const scoped = tenantDatabase(db, mine.id, 'enforce')
      const all = (on: typeof db) => on.select({ id: tenants.id }).from(tenants)
      expect(await Promise.all([all(scoped), all(scoped)])).toEqual([
        [{ id: mine.id }],
        [{ id: mine.id }],
      ])
      expect(await scoped.transaction(tx => all(tx))).toEqual([{ id: mine.id }])
    })

    it('a request reads a unit switch once, its tenant scope shares it, the next request reads afresh', async () => {
      const { instrument, statements } = statementRecorder()
      const request = open({ instrument }).db
      beginRequestMemo(request)
      const tenant = await createTestTenant(fixtures)
      const unit = `memo-${uniqueId().toLowerCase()}`
      const reads = () => statements.filter(s => s.includes('domain_settings')).length
      expect(
        await Promise.all([
          isUnitOff(request, tenant.id, unit),
          isUnitOff(request, tenant.id, unit),
        ])
      ).toEqual([false, false])
      await fixtures
        .insert(domainSettings)
        .values({ tenantId: tenant.id, domain: unit, enabled: false })
      expect(await isUnitOff(request, tenant.id, unit)).toBe(false)
      expect(
        await withTenantScope(request, tenant.id, 'enforce', tx => isUnitOff(tx, tenant.id, unit))
      ).toBe(false)
      expect(reads()).toBe(1)
      // The next request opens its own handle: nothing of the last one's memo reaches it.
      const next = open().db
      beginRequestMemo(next)
      expect(await isUnitOff(next, tenant.id, unit)).toBe(true)
    })

    it('an invocation reads the tenant status and flags once, inside its tenant scope too', async () => {
      const { instrument, statements } = statementRecorder()
      const invocation = open({ instrument }).db
      beginRequestMemo(invocation)
      const tenant = await createTestTenant(fixtures)
      const reads = (table: string) =>
        statements.filter(s => s.toLowerCase().includes(`from "${table}"`)).length
      const [status, flags] = await Promise.all([
        tenantStatusOf(invocation, tenant.id),
        listFeatureFlagRows(invocation, tenant.id),
        tenantStatusOf(invocation, tenant.id),
      ])
      expect(status).toMatchObject({ status: 'active', name: tenant.name })
      expect(Array.isArray(flags)).toBe(true)
      await withTenantScope(invocation, tenant.id, 'enforce', async tx => {
        await tenantStatusOf(tx, tenant.id)
        await listFeatureFlagRows(tx, tenant.id)
      })
      expect([reads('tenants'), reads('feature_flags')]).toEqual([1, 1])
    })

    it('the session resolver (one raw query, every request) reads its row', async () => {
      const { db } = open()
      const { user, tenant } = await createTestTenantWithUser(fixtures)
      const token = await createTestSession(fixtures, user.id, tenant.id)
      const resolved = await resolveSession(db, token)
      expect(resolved?.user.id).toBe(user.id)
      expect(resolved?.user.createdAt).toBeInstanceOf(Date)
      expect(resolved?.session.expiresAt).toBeInstanceOf(Date)
      expect(resolved?.membership?.tenantId).toBe(tenant.id)
    })

    it('budgets: an override upserts, and the chain and the overview read the same numbers', async () => {
      const { db } = open()
      const cfg = database.config(database.env({ AGENT_TENANT_DAILY_COST_USD: '10' }))
      const { user, tenant } = await createTestTenantWithUser(fixtures, 'admin')
      // The fixture agents, not the app's: an app may have no agent of its own.
      const agentDirectory = createAgentDirectory(fixtureServer.agents)
      const agentKey = FIXTURE_AGENT
      const set = (values: { dailyCostUsd?: number; maxActiveRuns?: number }) =>
        setBudgetOverride(db, cfg, agentDirectory, testHost.units, tenant.id, {
          scope: 'agent',
          key: agentKey,
          values,
          userId: user.id,
        })
      expect(await set({ dailyCostUsd: 2.5, maxActiveRuns: 3 })).toMatchObject({
        dailyCostUsd: 2.5,
        maxActiveRuns: 3,
      })
      expect(await set({ dailyCostUsd: 1.25 })).toMatchObject({
        dailyCostUsd: 1.25,
        maxActiveRuns: null,
      })
      const chain = await resolveBudgetChain(
        db,
        cfg,
        agentDirectory,
        testHost.units,
        tenant.id,
        agentKey,
        'core'
      )
      expect(chain.agent).toEqual({
        key: agentKey,
        dailyMicrocents: 125_000_000,
        maxActiveRuns: undefined,
      })
      const [run] = await fixtures
        .insert(agentRuns)
        .values({ tenantId: tenant.id, agentKey, status: 'running', input: {}, domain: 'core' })
        .returning()
      await fixtures.insert(aiUsage).values({
        tenantId: tenant.id,
        agentRunId: run?.id ?? null,
        feature: `agent:${agentKey}`,
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        costMicrocents: 9_007_199_254,
      })
      // Sums are bigints on the wire: both drivers hand them back as the same number.
      expect(await agentSpendToday(db, tenant.id, agentKey)).toBe(9_007_199_254)
      const overview = await budgetOverview(db, cfg, agentDirectory, testHost.units, tenant.id)
      expect(overview.targets.find(t => t.scope === 'agent' && t.key === agentKey)).toMatchObject({
        effective: { dailyCostUsd: 1.25, maxActiveRuns: cfg.AGENT_MAX_ACTIVE_RUNS_PER_TENANT },
        spentTodayUsd: 9_007_199_254 / MICROCENTS_PER_USD,
        activeRuns: 1,
      })
      expect(overview.tenant).toMatchObject({ spentTodayUsd: 9_007_199_254 / MICROCENTS_PER_USD })
    })

    it('a handle that never queried closes cleanly, twice', async () => {
      const handle = database.open()
      await handle.close()
      await handle.close()
    })

    // Retrieval is the knowledge unit's: an app without it has no documents to search.
    whenComposed(KIT_UNIT_IDS.knowledge, () => {
      it('hybrid retrieval over tenant + platform documents answers the same (every query shape)', async () => {
        const { db } = open()
        const testEnv = database.env()
        const cfg = database.config(testEnv)
        const { tenant, user } = await createTestTenantWithUser(fixtures)
        const source = `example-feature:driver-${crypto.randomUUID().slice(0, 8)}`
        const platform = await ingestPlatformText(db, cfg, database.platform(testEnv), {
          source,
          externalId: 'members/invite',
          title: 'Inviting a teammate',
          text: 'Inviting a teammate: open Members and choose Invite.',
        })
        // Idempotent re-ingest: one read, no write.
        expect(
          (
            await ingestPlatformText(db, cfg, database.platform(testEnv), {
              source,
              externalId: 'members/invite',
              title: 'Inviting a teammate',
              text: 'Inviting a teammate: open Members and choose Invite.',
            })
          ).status
        ).toBe('unchanged')
        await ingestText(
          db,
          cfg,
          database.platform(testEnv),
          {
            tenantId: tenant.id,
            userId: user.id,
            title: 'Our onboarding',
            text: 'Invite new hires on their first day.',
          },
          { units: testHost.units, contracts: testHost.contracts }
        )
        const scope = fullAccessScope(tenant.id)
        const query = { query: 'invite teammate', limit: 5 }
        const titles = (r: { hits: { title: string; platform: boolean }[] }) =>
          r.hits.map(h => [h.title, h.platform]).sort()

        // The tenant-only shape (no platform sources) — unchanged.
        const tenantOnly = await searchKnowledgeChunks(
          db,
          cfg,
          database.platform(testEnv),
          scope,
          query
        )
        expect(titles(tenantOnly)).toEqual([['Our onboarding', false]])
        // One shared dense leg over both corpora (same model), in a transaction.
        const both = await searchKnowledgeChunks(db, cfg, database.platform(testEnv), scope, {
          ...query,
          platformSources: [source],
        })
        expect(titles(both)).toEqual([
          ['Inviting a teammate', true],
          ['Our onboarding', false],
        ])
        expect(both.semantic).toBe('used')
        // The platform corpus alone (its own dense leg), located at offset 0.
        const platformOnly = await searchKnowledgeChunks(
          db,
          cfg,
          database.platform(testEnv),
          scope,
          {
            ...query,
            sources: [],
            platformSources: [source],
          }
        )
        expect(platformOnly.hits.map(h => [h.documentId, h.charOffset])).toEqual([
          [platform.documentId, 0],
        ])
        expect(await prunePlatformText(db, { source, keepExternalIds: [] })).toBe(1)
      })
    })

    it('the migrator re-runs cleanly (already applied) over this driver', async () => {
      await database.migrate()
    })
  }
)

/**
 * The plugin identity seam's multi-step writes (`@rocketflare/kit-sdk/identity`). A sign-in is a user, a
 * provider link, an `idp` membership and a session; a deprovision deletes sessions and then removes
 * the membership inside `db.transaction(…)` (the WebSocket pool under `neon`) — and, in
 * single-tenant mode, blocks the person and ends every session, which `setMembership` lifts again.
 * Each must leave the same rows under every driver.
 *
 * Each test names the tenancy mode it proves (multi for the sign-in and the provisioning round
 * trip, single for the block), never the checkout's `TENANCY_MODE`: both modes are proven over the
 * driver whichever one the app runs.
 *
 * The plugin id is a probe of this suite's own, not an installed plugin's: the seam takes any
 * well-formed id, and this suite ships to copies that have removed the example plugin.
 */
export const describeIdentitySeam = conformance(
  'database:driver',
  (database: DatabaseImplementation) => `identity seam: ${database.driver}`,
  database => {
    const fixtures = setupTestDatabase()
    const open = handlesOf(database)
    const workerEnv = database.env({ TENANCY_MODE: 'multi' })
    const config = database.config(workerEnv)
    const logger = createLogger({ level: 'silent' })
    const PLUGIN = 'driver-probe'

    /** `identityFor(c, …).signIn` behind a one-route app, so it gets a real Hono context. */
    async function signIn(db: DatabaseHandle['db'], input: PluginSignInInput) {
      const app = new Hono<AppEnv>()
      app.get('/sign-in', c => {
        c.set('db', db)
        c.set('config', config)
        c.set('logger', new PinoLogger(logger))
        c.set('units', testHost.units)
        c.set('contracts', testHost.contracts)
        // The SSO check over the host's plugins and domains, as the app's barrel binds it from
        // `units/sso`: the policy runs against this driver too.
        const sources = testHost.units.filter(
          (u): u is typeof u & { shared: { id: string } } => 'shared' in u
        )
        const sso = (emails: readonly (string | null | undefined)[]) =>
          evaluateSsoPolicyForAll(sources, db, config, emails, logger)
        return identityFor(c, PLUGIN, sso).signIn(input)
      })
      return app.request('/sign-in', {}, workerEnv)
    }

    function email() {
      return `driver_${uniqueId().toLowerCase()}@example.test`
    }

    it('signIn of a new person into a tenant writes user, link, idp membership and pinned session', async () => {
      const { db } = open()
      const tenant = await createTestTenant(fixtures)
      const address = email()
      const res = await signIn(db, {
        subject: `probe|${address}`,
        email: address,
        emailVerified: true,
        linkByEmail: true,
        tenantId: tenant.id,
        role: 'member',
        redirectTo: '/settings',
      })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/settings')
      expect(res.headers.get('set-cookie') ?? '').toMatch(/__Host-session=[^;]+;/)

      const found = await provisionFor(
        {
          units: testHost.units,
          contracts: testHost.contracts,
          db,
          config,
          logger,
          env: workerEnv,
          platform: database.platform(workerEnv),
          actor: systemActor(PLUGIN),
        },
        PLUGIN
      ).findUser({
        subject: `probe|${address}`,
      })
      expect(found).toMatchObject({ email: address, emailVerified: true, blocked: false })
      const userId = found?.id ?? ''
      expect(
        await db
          .select({ provider: oauthProviders.provider, subject: oauthProviders.providerUserId })
          .from(oauthProviders)
          .where(eq(oauthProviders.userId, userId))
      ).toEqual([{ provider: `plugin:${PLUGIN}`, subject: `probe|${address}` }])
      expect(
        await db
          .select({ role: tenantUsers.role, source: tenantUsers.source })
          .from(tenantUsers)
          .where(eq(tenantUsers.userId, userId))
      ).toEqual([{ role: 'member', source: 'idp' }])
      expect(
        await db
          .select({ selected: userSessions.selectedTenantId })
          .from(userSessions)
          .where(eq(userSessions.userId, userId))
      ).toEqual([{ selected: tenant.id }])
    })

    it('provision: upsertUser → setMembership → deprovision, and a repeat changes nothing', async () => {
      const { db } = open()
      const provision = provisionFor(
        {
          units: testHost.units,
          contracts: testHost.contracts,
          db,
          config,
          logger,
          env: workerEnv,
          platform: database.platform(workerEnv),
          actor: systemActor(PLUGIN),
        },
        PLUGIN
      )
      const [here, there] = await Promise.all([
        createTestTenant(fixtures),
        createTestTenant(fixtures),
      ])
      const address = email()
      const person = await provision.upsertUser({
        subject: `probe|${address}`,
        email: address,
        name: 'Driver Probe',
        emailVerified: true,
        linkByEmail: true,
      })
      expect(person).toMatchObject({ email: address, name: 'Driver Probe', blocked: false })
      expect(
        await provision.setMembership({ tenantId: here.id, userId: person.id, role: 'admin' })
      ).toEqual({ role: 'admin', source: 'idp' })
      expect(
        await provision.setMembership({ tenantId: there.id, userId: person.id, role: 'member' })
      ).toEqual({ role: 'member', source: 'idp' })
      await createTestSession(fixtures, person.id, here.id)
      await createTestSession(fixtures, person.id, there.id)

      expect(await provision.deprovision({ tenantId: here.id, userId: person.id })).toEqual({
        removed: true,
        sessionsEnded: 1,
        retained: null,
        blocked: false,
      })
      expect(await provision.deprovision({ tenantId: here.id, userId: person.id })).toEqual({
        removed: false,
        sessionsEnded: 0,
        retained: null,
        blocked: false,
      })
      expect(
        await db
          .select({ tenantId: tenantUsers.tenantId })
          .from(tenantUsers)
          .where(eq(tenantUsers.userId, person.id))
      ).toEqual([{ tenantId: there.id }])
      expect(
        await db
          .select({ selected: userSessions.selectedTenantId })
          .from(userSessions)
          .where(eq(userSessions.userId, person.id))
      ).toEqual([{ selected: there.id }])
      expect(await provision.findUser({ email: address })).toMatchObject({ blocked: false })
    })
    it('single mode: deprovision blocks and ends every session; setMembership lifts the block', async () => {
      const { db } = open()
      const single = (await getSingleTenant(fixtures)) ?? (await createTestTenant(fixtures))
      const singleConfig = database.config(database.env({ TENANCY_MODE: 'single' }))
      const provision = provisionFor(
        {
          units: testHost.units,
          contracts: testHost.contracts,
          db,
          config: singleConfig,
          logger,
          env: workerEnv,
          platform: database.platform(workerEnv),
          actor: systemActor(PLUGIN),
        },
        PLUGIN
      )
      const address = email()
      const person = await provision.upsertUser({
        subject: `probe|${address}`,
        email: address,
        emailVerified: true,
        linkByEmail: true,
      })
      await provision.setMembership({ tenantId: single.id, userId: person.id, role: 'member' })
      await createTestSession(fixtures, person.id, single.id)
      await createTestSession(fixtures, person.id, null)

      expect(await provision.deprovision({ tenantId: single.id, userId: person.id })).toEqual({
        removed: true,
        sessionsEnded: 2,
        retained: null,
        blocked: true,
      })
      const blockedRow = async () =>
        (
          await db
            .select({ blockedAt: users.blockedAt, source: users.blockedSource })
            .from(users)
            .where(eq(users.id, person.id))
        )[0]
      expect(await blockedRow()).toMatchObject({ source: `plugin:${PLUGIN}` })
      expect((await blockedRow())?.blockedAt).toBeInstanceOf(Date)
      expect(
        await db.select().from(userSessions).where(eq(userSessions.userId, person.id))
      ).toHaveLength(0)
      expect(await provision.deprovision({ tenantId: single.id, userId: person.id })).toEqual({
        removed: false,
        sessionsEnded: 0,
        retained: null,
        blocked: true,
      })

      expect(
        await provision.setMembership({ tenantId: single.id, userId: person.id, role: 'member' })
      ).toEqual({ role: 'member', source: 'idp' })
      expect(await blockedRow()).toEqual({ blockedAt: null, source: null })
    })
  }
)

/**
 * A database that cannot be reached is a 503 `database_unavailable` under EVERY driver, not a 500.
 * postgres.js reports a code (`ECONNREFUSED`); Neon hides the transport failure under
 * `NeonDbError.sourceError`, and its WebSocket pool fails a transaction with a bare `ErrorEvent`.
 * Probed through the runtime's own opener against an address nothing listens on.
 */
export const describeUnreachableDatabase = conformance(
  'database:driver',
  (database: DatabaseImplementation) => `an unreachable database under ${database.driver}`,
  database => {
    async function failure(fn: () => Promise<unknown>): Promise<unknown> {
      try {
        await fn()
      } catch (error) {
        return error
      }
      throw new Error('expected the query to fail')
    }

    it('a query is classified database_unavailable', async () => {
      const { db, close } = database.openUnreachable()
      const error = await failure(() => db.execute(sql`select 1`))
      await close()
      expect(classifyInfrastructureError(error)).toBe('database_unavailable')
    })

    it('a transaction is classified database_unavailable', async () => {
      const { db, close } = database.openUnreachable()
      const error = await failure(() => db.transaction(async tx => tx.execute(sql`select 1`)))
      await close()
      expect(classifyInfrastructureError(error)).toBe('database_unavailable')
    })
  }
)
