/**
 * Outbound webhooks' tables (`src/tables/outbound.ts`) at the DATABASE layer, before any service
 * writes them:
 *
 * - tenant isolation: under the app role another organisation reads no switch and no delivery, and
 *   cannot point a delivery of its own at another's connection (composite foreign key);
 * - a webhook starts off, with no failures, and has one row per installation per key;
 * - an event reaches a webhook of a connection once;
 * - removing a connection removes its deliveries, and another connection's stay;
 * - a delivery keeps a digest and no payload; the nightly prune deletes it after the retention period.
 */
import {
  integrationConnections,
  integrationDeliveries,
  integrationInstallations,
  integrationOutboundState,
} from '@kit-app/db/schema'
import { isUniqueViolation, pgErrorCode } from '@rocketflare/kit-core/db/client'
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { pruneOperational } from '../../src/retention'
import { twoOrganisations } from './integrations-fixture'

const db = setupTestDatabase()

let orgs: Awaited<ReturnType<typeof twoOrganisations>>
beforeAll(async () => {
  orgs = await twoOrganisations(db)
})

class RollBack extends Error {}

/** Run `fn` as the app's database role in one organisation, then roll back. */
async function asTenant<T>(tenantId: string, fn: (tx: typeof db) => Promise<T>): Promise<T> {
  let out: T | undefined
  await db
    .transaction(async tx => {
      await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`)
      out = await fn(tx as typeof db)
      throw new RollBack()
    })
    .catch(err => {
      if (!(err instanceof RollBack)) throw err
    })
  return out as T
}

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
    return null
  } catch (err) {
    return err
  }
}

let n = 0
async function connection(tenantId: string) {
  n += 1
  const [inst] = await db
    .insert(integrationInstallations)
    .values({
      tenantId,
      integrationId: 'vendor',
      enabled: true,
      policy: { allowUserConnections: false, extraScopes: [] },
    })
    .onConflictDoUpdate({
      target: [integrationInstallations.tenantId, integrationInstallations.integrationId],
      set: { enabled: true },
    })
    .returning()
  if (!inst) throw new Error('no installation row')
  const [row] = await db
    .insert(integrationConnections)
    .values({
      tenantId,
      installationId: inst.id,
      integrationId: 'vendor',
      ownerType: 'org',
      slot: `outbound-slot-${n}`,
      label: `Account ${n}`,
    })
    .returning()
  if (!row) throw new Error('no connection row')
  return row
}

const deliver = (
  tenantId: string,
  connectionId: string,
  over: Partial<typeof integrationDeliveries.$inferInsert> = {}
) =>
  db
    .insert(integrationDeliveries)
    .values({
      tenantId,
      integrationId: 'vendor',
      connectionId,
      key: 'changed',
      eventId: crypto.randomUUID(),
      ...over,
    })
    .returning()

describe('the switch', () => {
  it('R6 a webhook starts off, with no failures and no reason, until an admin turns it on', async () => {
    const [row] = await db
      .insert(integrationOutboundState)
      .values({ tenantId: orgs.a.tenant.id, integrationId: 'vendor', key: 'defaults' })
      .returning()
    expect(row).toMatchObject({
      enabled: false,
      consecutiveFailures: 0,
      disabledReason: null,
      disabledAt: null,
      updatedByUserId: null,
    })
  })

  it('R2 one row per installation per key; another key, integration or organisation has its own', async () => {
    const a = orgs.a.tenant.id
    const add = (tenantId: string, integrationId: string, key: string) =>
      db.insert(integrationOutboundState).values({ tenantId, integrationId, key })
    await add(a, 'vendor', 'once')
    const error = await failure(() => add(a, 'vendor', 'once'))
    expect(isUniqueViolation(error)).toBe(true)
    await add(a, 'vendor', 'twice')
    await add(a, 'other', 'once')
    await add(orgs.b.tenant.id, 'vendor', 'once')
  })

  it('R2 a failure count below zero is refused', async () => {
    const error = await failure(() =>
      db.insert(integrationOutboundState).values({
        tenantId: orgs.a.tenant.id,
        integrationId: 'vendor',
        key: 'negative',
        consecutiveFailures: -1,
      })
    )
    expect(pgErrorCode(error)).toBe('23514')
  })
})

describe('tenant isolation', () => {
  it('R2 another organisation reads no switch and no delivery, under the app role', async () => {
    const a = orgs.a.tenant.id
    const conn = await connection(a)
    await db
      .insert(integrationOutboundState)
      .values({ tenantId: a, integrationId: 'vendor', key: 'iso', enabled: true })
    const [d] = await deliver(a, conn.id)

    const seenByB = await asTenant(orgs.b.tenant.id, async tx => ({
      state: await tx
        .select()
        .from(integrationOutboundState)
        .where(eq(integrationOutboundState.key, 'iso')),
      deliveries: await tx.select().from(integrationDeliveries),
    }))
    expect(seenByB).toEqual({ state: [], deliveries: [] })

    const seenByA = await asTenant(a, async tx =>
      tx
        .select()
        .from(integrationDeliveries)
        .where(eq(integrationDeliveries.id, d?.id ?? ''))
    )
    expect(seenByA).toHaveLength(1)
  })

  it('R2 an organisation cannot write a switch or a delivery for another, nor point one at its connection', async () => {
    const a = orgs.a.tenant.id
    const b = orgs.b.tenant.id
    const conn = await connection(a)
    expect(
      await failure(() =>
        asTenant(b, tx =>
          tx
            .insert(integrationOutboundState)
            .values({ tenantId: a, integrationId: 'vendor', key: 'cross' })
        )
      )
    ).not.toBeNull()
    // B's own row, aimed at A's connection: the composite key refuses it.
    const error = await failure(() => deliver(b, conn.id))
    expect(pgErrorCode(error)).toBe('23503')
  })
})

describe('the delivery log', () => {
  it('R2 a delivery starts pending with no tries, and keeps a digest column, never a payload', async () => {
    const conn = await connection(orgs.a.tenant.id)
    const [row] = await deliver(orgs.a.tenant.id, conn.id)
    expect(row).toMatchObject({
      status: 'pending',
      attempts: 0,
      lastStatusCode: null,
      lastError: null,
      digest: null,
      nextRetryAt: null,
      sentAt: null,
    })
    const columns = Object.keys(integrationDeliveries)
    expect(columns).toContain('digest')
    expect(columns).not.toContain('payload')
    expect(columns).not.toContain('body')
  })

  it('R2 an event is one delivery per webhook of a connection: a redelivery is the same row', async () => {
    const conn = await connection(orgs.a.tenant.id)
    const eventId = crypto.randomUUID()
    await deliver(orgs.a.tenant.id, conn.id, { eventId })
    expect(
      isUniqueViolation(await failure(() => deliver(orgs.a.tenant.id, conn.id, { eventId })))
    ).toBe(true)
    await deliver(orgs.a.tenant.id, conn.id, { eventId, key: 'other_key' })
  })

  it('R2 a status outside pending, sent and failed is refused', async () => {
    const conn = await connection(orgs.a.tenant.id)
    const error = await failure(() =>
      deliver(orgs.a.tenant.id, conn.id, { status: 'done' as never })
    )
    expect(pgErrorCode(error)).toBe('23514')
  })

  it("R2 removing a connection removes its deliveries; another connection's stay", async () => {
    const a = orgs.a.tenant.id
    const gone = await connection(a)
    const kept = await connection(a)
    await deliver(a, gone.id)
    await deliver(a, kept.id)
    await db.delete(integrationConnections).where(eq(integrationConnections.id, gone.id))
    const left = async (connectionId: string) =>
      (
        await db
          .select()
          .from(integrationDeliveries)
          .where(eq(integrationDeliveries.connectionId, connectionId))
      ).length
    expect(await left(gone.id)).toBe(0)
    expect(await left(kept.id)).toBe(1)
  })

  it('R2 the nightly prune deletes a delivery after the retention period, in that organisation only', async () => {
    const a = orgs.a.tenant.id
    const b = orgs.b.tenant.id
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    const connA = await connection(a)
    const connB = await connection(b)
    const [oldA] = await deliver(a, connA.id, { createdAt: old, status: 'sent' })
    const [newA] = await deliver(a, connA.id)
    const [oldB] = await deliver(b, connB.id, { createdAt: old, status: 'failed' })

    const report = await pruneOperational(db as never, a, 30)
    expect(report.deliveries).toBeGreaterThanOrEqual(1)
    const exists = async (id?: string) =>
      (
        await db
          .select()
          .from(integrationDeliveries)
          .where(eq(integrationDeliveries.id, id ?? ''))
      ).length
    expect(await exists(oldA?.id)).toBe(0)
    expect(await exists(newA?.id)).toBe(1)
    expect(await exists(oldB?.id)).toBe(1)
  })
})
