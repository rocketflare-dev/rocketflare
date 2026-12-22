/**
 * Inbound webhooks' tables (`src/tables/webhooks.ts`) and the index the app mode routes by, at the
 * DATABASE layer, before any service writes them:
 *
 * - tenant isolation: under the app role another organisation reads no endpoint or delivery, and
 *   cannot point a row of its own at another's connection or endpoint (composite foreign keys);
 * - a retry of a delivery is refused as the same row (per endpoint, or per integration in app mode);
 * - removing a connection removes its endpoints and their deliveries; another connection's stay;
 * - one vendor account belongs to one organisation per integration (`integration_installations`);
 * - the nightly prune deletes deliveries, payload and all, after the retention period.
 */
import {
  integrationConnections,
  integrationInbox,
  integrationInstallations,
  integrationWebhookEndpoints,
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

/** The error a statement fails with, or null. */
async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
    return null
  } catch (err) {
    return err
  }
}

let n = 0
async function installation(tenantId: string, integrationId = 'vendor', externalTenantId?: string) {
  const [row] = await db
    .insert(integrationInstallations)
    .values({
      tenantId,
      integrationId,
      enabled: true,
      externalTenantId: externalTenantId ?? null,
      policy: { allowUserConnections: false, extraScopes: [] },
    })
    .onConflictDoUpdate({
      target: [integrationInstallations.tenantId, integrationInstallations.integrationId],
      set: { enabled: true },
    })
    .returning()
  if (!row) throw new Error('no installation row')
  return row
}

async function connection(tenantId: string) {
  n += 1
  const inst = await installation(tenantId)
  const [row] = await db
    .insert(integrationConnections)
    .values({
      tenantId,
      installationId: inst.id,
      integrationId: 'vendor',
      ownerType: 'org',
      slot: `slot-${n}`,
      label: `Account ${n}`,
    })
    .returning()
  if (!row) throw new Error('no connection row')
  return row
}

async function endpoint(tenantId: string, connectionId: string) {
  const [row] = await db
    .insert(integrationWebhookEndpoints)
    .values({ tenantId, integrationId: 'vendor', connectionId, secretEnc: 'v1.sealed' })
    .returning()
  if (!row) throw new Error('no endpoint row')
  return row
}

const deliver = (
  tenantId: string,
  over: Partial<typeof integrationInbox.$inferInsert> & { deliveryId: string }
) =>
  db
    .insert(integrationInbox)
    .values({ tenantId, integrationId: 'vendor', payload: { hello: 'world' }, ...over })
    .returning()

describe('tenant isolation', () => {
  it('another organisation reads none of the endpoints or deliveries, under the app role', async () => {
    const a = orgs.a.tenant.id
    const conn = await connection(a)
    const ep = await endpoint(a, conn.id)
    await deliver(a, { endpointId: ep.id, connectionId: conn.id, deliveryId: 'iso-1' })

    const seenByB = await asTenant(orgs.b.tenant.id, async tx => ({
      endpoints: await tx.select().from(integrationWebhookEndpoints),
      inbox: await tx.select().from(integrationInbox),
    }))
    expect(seenByB).toEqual({ endpoints: [], inbox: [] })

    const seenByA = await asTenant(a, async tx => ({
      endpoints: await tx
        .select()
        .from(integrationWebhookEndpoints)
        .where(eq(integrationWebhookEndpoints.id, ep.id)),
      inbox: await tx.select().from(integrationInbox).where(eq(integrationInbox.endpointId, ep.id)),
    }))
    expect(seenByA.endpoints).toHaveLength(1)
    expect(seenByA.inbox).toHaveLength(1)
  })

  it('another organisation cannot point an endpoint or a delivery of its own at a connection or endpoint it does not own', async () => {
    const conn = await connection(orgs.a.tenant.id)
    const ep = await endpoint(orgs.a.tenant.id, conn.id)
    const b = orgs.b.tenant.id
    const otherConn = await connection(b)

    expect(pgErrorCode(await failure(() => endpoint(b, conn.id)))).toBe('23503')
    expect(
      pgErrorCode(
        await failure(() =>
          deliver(b, { endpointId: ep.id, connectionId: otherConn.id, deliveryId: 'x-1' })
        )
      )
    ).toBe('23503')
    expect(
      pgErrorCode(await failure(() => deliver(b, { connectionId: conn.id, deliveryId: 'x-2' })))
    ).toBe('23503')
  })
})

describe('what the tables hold', () => {
  it('R1 an endpoint’s id is a fresh random uuid the database draws, never one a caller picks', async () => {
    const conn = await connection(orgs.a.tenant.id)
    const ids = new Set<string>()
    // One endpoint per connection (a unique index), so each draws its own connection.
    ids.add((await endpoint(orgs.a.tenant.id, conn.id)).id)
    for (let i = 1; i < 5; i++) {
      const other = await connection(orgs.a.tenant.id)
      ids.add((await endpoint(orgs.a.tenant.id, other.id)).id)
    }
    expect(ids.size).toBe(5)
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('R2 a rotation’s previous secret always has its cut-over time', async () => {
    const conn = await connection(orgs.a.tenant.id)
    const ep = await endpoint(orgs.a.tenant.id, conn.id)
    const noCutOver = await failure(() =>
      db
        .update(integrationWebhookEndpoints)
        .set({ previousSecretEnc: 'v1.old' })
        .where(eq(integrationWebhookEndpoints.id, ep.id))
    )
    expect(pgErrorCode(noCutOver)).toBe('23514')
    const [rotated] = await db
      .update(integrationWebhookEndpoints)
      .set({
        previousSecretEnc: 'v1.old',
        previousSecretValidUntil: new Date(Date.now() + 60_000),
        secretEnc: 'v1.new',
        rotatedAt: new Date(),
      })
      .where(eq(integrationWebhookEndpoints.id, ep.id))
      .returning()
    expect(rotated?.previousSecretEnc).toBe('v1.old')
  })

  it('R1 a retry of a delivery is the same row: its id is unique per endpoint, and a second endpoint’s same id is its own', async () => {
    const tenantId = orgs.a.tenant.id
    const conn = await connection(tenantId)
    const one = await endpoint(tenantId, conn.id)
    const two = await endpoint(tenantId, (await connection(tenantId)).id)
    const [first] = await deliver(tenantId, {
      endpointId: one.id,
      connectionId: conn.id,
      deliveryId: 'evt-1',
    })
    expect(first).toMatchObject({ status: 'received', eventIds: [], processedAt: null })
    const retry = await failure(() =>
      deliver(tenantId, { endpointId: one.id, connectionId: conn.id, deliveryId: 'evt-1' })
    )
    expect(isUniqueViolation(retry, 'integration_inbox_endpoint_delivery_idx')).toBe(true)
    const deduped = await db
      .insert(integrationInbox)
      .values({
        tenantId,
        integrationId: 'vendor',
        endpointId: one.id,
        connectionId: conn.id,
        deliveryId: 'evt-1',
        payload: {},
      })
      .onConflictDoNothing()
      .returning()
    expect(deduped).toEqual([])
    await expect(
      deliver(tenantId, { endpointId: two.id, connectionId: conn.id, deliveryId: 'evt-1' })
    ).resolves.toHaveLength(1)
  })

  it('R6 an app-mode delivery has no endpoint, and its id is unique per integration in the organisation', async () => {
    const tenantId = orgs.b.tenant.id
    await deliver(tenantId, { deliveryId: 'zoom-1' })
    const retry = await failure(() => deliver(tenantId, { deliveryId: 'zoom-1' }))
    expect(isUniqueViolation(retry, 'integration_inbox_app_delivery_idx')).toBe(true)
    await expect(
      deliver(tenantId, { integrationId: 'other', deliveryId: 'zoom-1' })
    ).resolves.toHaveLength(1)
    // An endpoint delivery always names its connection.
    const conn = await connection(tenantId)
    const ep = await endpoint(tenantId, conn.id)
    expect(
      pgErrorCode(await failure(() => deliver(tenantId, { endpointId: ep.id, deliveryId: 'z-2' })))
    ).toBe('23514')
    expect(
      pgErrorCode(
        await failure(() =>
          db.insert(integrationInbox).values({
            tenantId,
            integrationId: 'vendor',
            deliveryId: 'z-3',
            payload: {},
            status: 'lost' as never,
          })
        )
      )
    ).toBe('23514')
  })

  it('R6 one vendor account belongs to one organisation per integration: the index the app mode routes by', async () => {
    await installation(orgs.a.tenant.id, 'meetings', 'acct-42')
    const clash = await failure(() => installation(orgs.b.tenant.id, 'meetings', 'acct-42'))
    expect(isUniqueViolation(clash, 'integration_installations_external_tenant_idx')).toBe(true)
    // Another integration's same account id, and unbound installations, are their own.
    await expect(installation(orgs.b.tenant.id, 'chat', 'acct-42')).resolves.toBeTruthy()
    await expect(installation(orgs.a.tenant.id, 'unbound-1')).resolves.toBeTruthy()
    await expect(installation(orgs.b.tenant.id, 'unbound-1')).resolves.toBeTruthy()
  })

  it('R2 removing a connection removes its endpoints and their deliveries; another connection’s stay', async () => {
    const tenantId = orgs.a.tenant.id
    const gone = await connection(tenantId)
    const kept = await connection(tenantId)
    const goneEp = await endpoint(tenantId, gone.id)
    const keptEp = await endpoint(tenantId, kept.id)
    await deliver(tenantId, { endpointId: goneEp.id, connectionId: gone.id, deliveryId: 'c-1' })
    await deliver(tenantId, { endpointId: keptEp.id, connectionId: kept.id, deliveryId: 'c-1' })

    await db.delete(integrationConnections).where(eq(integrationConnections.id, gone.id))

    const left = async (connectionId: string) => ({
      endpoints: (
        await db
          .select()
          .from(integrationWebhookEndpoints)
          .where(eq(integrationWebhookEndpoints.connectionId, connectionId))
      ).length,
      inbox: (
        await db
          .select()
          .from(integrationInbox)
          .where(eq(integrationInbox.connectionId, connectionId))
      ).length,
    })
    expect(await left(gone.id)).toEqual({ endpoints: 0, inbox: 0 })
    expect(await left(kept.id)).toEqual({ endpoints: 1, inbox: 1 })
  })

  it('R2 the nightly prune deletes a delivery and its payload after the retention period, in that organisation only', async () => {
    const a = orgs.a.tenant.id
    const b = orgs.b.tenant.id
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    await deliver(a, { deliveryId: 'old-a', receivedAt: old, status: 'processed' })
    await deliver(a, { deliveryId: 'new-a' })
    await deliver(b, { deliveryId: 'old-b', receivedAt: old, status: 'failed' })

    const report = await pruneOperational(db as never, a, 30)
    expect(report.inbox).toBe(1)
    const ids = async (tenantId: string) =>
      (
        await db
          .select({ deliveryId: integrationInbox.deliveryId })
          .from(integrationInbox)
          .where(eq(integrationInbox.tenantId, tenantId))
      ).map(r => r.deliveryId)
    expect(await ids(a)).toContain('new-a')
    expect(await ids(a)).not.toContain('old-a')
    expect(await ids(b)).toContain('old-b')
  })
})
