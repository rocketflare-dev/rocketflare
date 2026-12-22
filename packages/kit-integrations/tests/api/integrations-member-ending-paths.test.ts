/**
 * Every path that ends a membership revokes the leaver's own connections at the vendor first
 * (`beforeMembershipEnded`, run BEFORE the operation's transaction on the database, never inside
 * one), then the rows go; the organisation connections they made are flagged `needs_reconnect`. A
 * vendor that fails never keeps the membership. `removeMember` has its own file
 * (`integrations-member-leaving.test.ts`); this one is the provider's sync and events, a support
 * row ending, and a block (which deletes the rows without a call).
 */
import { integrationConnections, tenantUsers, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  leaveSupport,
  setGlobalAdmin,
  setUserBlocked,
} from '@rocketflare/kit-core/admin/internal/admin'
import { removeIdpMembership } from '@rocketflare/kit-core/identity/idp/internal/idp-tenancy'
import { createTestUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createConnectionAs } from '../../src/connections'
import { defineIntegration, oauth2Auth } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import type { IntegrationUnit } from '../../src/registry'
import { fakeVendor } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

const rev = defineIntegration({
  id: 'ender',
  title: 'Ender',
  description: 'An OAuth vendor with an RFC 7009 endpoint.',
  hosts: ['login.ender.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.ender.example.com/authorize',
      tokenUrl: 'https://login.ender.example.com/token',
      revocationUrl: 'https://login.ender.example.com/revoke',
      scopes: ['read'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    }),
  ],
  ownership: 'both',
})
const units = [
  ...kit.units,
  { id: 'fixture-ender', kind: 'plugin', integrations: [rev] },
] as unknown as readonly IntegrationUnit[]
const after = {
  platform: {} as never,
  config: cfgZ as never,
  logger: { warn: () => undefined, error: () => undefined },
}

afterEach(() => vi.unstubAllGlobals())

async function connect(w: World, who: 'admin' | 'member' | 'member2', token: string) {
  const row = await createConnectionAs(scopeIn(w, who, [], { units }), {
    integrationId: 'ender',
    owner: 'user',
    label: `${who}'s`,
  })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: row.id },
    { name: 'refresh', value: token }
  )
  return row
}

/** The leaver (`member`) with a connection of their own, one made for the organisation, and a bystander. */
async function seed(w: World) {
  await updateInstallationAs(scopeIn(w, 'admin', [], { units }), 'ender', {
    enabled: true,
    policy: {},
  })
  const own = await connect(w, 'member', 'LEAVER-REFRESH')
  const other = await connect(w, 'member2', 'OTHER-REFRESH')
  const shared = await createConnectionAs(scopeIn(w, 'admin', [], { units }), {
    integrationId: 'ender',
    owner: 'org',
    label: 'made by the leaver',
  })
  await db
    .update(integrationConnections)
    .set({ createdByUserId: w.people.member.id })
    .where(eq(integrationConnections.id, shared.id))
  return { leaver: w.people.member, own, other, shared }
}

const rowsOf = (id: string) =>
  db.select().from(integrationConnections).where(eq(integrationConnections.id, id))

async function expectEnded(
  vendor: ReturnType<typeof fakeVendor>,
  s: Awaited<ReturnType<typeof seed>>
) {
  expect(vendor.calls.map(c => new URLSearchParams(c.body ?? '').get('token'))).toEqual([
    'LEAVER-REFRESH',
  ])
  expect(await rowsOf(s.own.id)).toEqual([])
  expect(await rowsOf(s.other.id)).toHaveLength(1)
  expect((await rowsOf(s.other.id))[0]).toMatchObject({ state: 'healthy' })
  const [org] = await rowsOf(s.shared.id)
  expect(org).toMatchObject({ state: 'needs_reconnect' })
  expect(org?.lastProblem?.code).toBe('connected_by_left_member')
}

describe('every path that ends a membership revokes first', () => {
  it('R1 a provider’s sync removal revokes their connections, then deletes them', async () => {
    const w = await world(db)
    const s = await seed(w)
    await db
      .update(tenantUsers)
      .set({ source: 'idp' })
      .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vendor.fetch)
    const removed = await removeIdpMembership(db as never, {
      tenantId: w.tenant.id,
      userId: s.leaver.id,
      units: units as never,
      after,
    })
    expect(removed).toBe(true)
    await expectEnded(vendor, s)
  })

  it('R1 a support row ending (leaving support) revokes their connections, then deletes them', async () => {
    const w = await world(db)
    const s = await seed(w)
    await db
      .update(tenantUsers)
      .set({ role: 'support' })
      .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vendor.fetch)
    await leaveSupport(db as never, {
      tenantId: w.tenant.id,
      admin: s.leaver as never,
      sessionId: crypto.randomUUID(),
      actor: null,
      units: units as never,
      after,
    })
    await expectEnded(vendor, s)
  })

  it('R1 a global-admin revocation ending support rows revokes their connections, then deletes them', async () => {
    const w = await world(db)
    const s = await seed(w)
    await db
      .update(tenantUsers)
      .set({ role: 'support' })
      .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
    const boss = await createTestUser(db)
    await db.update(users).set({ isGlobalAdmin: true }).where(eq(users.id, s.leaver.id))
    await db.update(users).set({ isGlobalAdmin: true }).where(eq(users.id, boss.id))
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vendor.fetch)
    await setGlobalAdmin(db as never, {
      userId: s.leaver.id,
      isGlobalAdmin: false,
      actor: boss,
      actingAs: null,
      units: units as never,
      after,
    })
    await expectEnded(vendor, s)
  })

  it('R1 a block deletes their connections without a vendor call and flags the organisation’s', async () => {
    const w = await world(db)
    const s = await seed(w)
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vendor.fetch)
    await setUserBlocked(db as never, {
      userId: s.leaver.id,
      blocked: true,
      units: units as never,
      after,
    })
    expect(vendor.calls).toEqual([])
    expect(await rowsOf(s.own.id)).toEqual([])
    expect((await rowsOf(s.other.id))[0]).toMatchObject({ state: 'healthy' })
    expect((await rowsOf(s.shared.id))[0]).toMatchObject({ state: 'needs_reconnect' })
  })

  it('R2 a vendor that fails never keeps the membership, on the sync path as on removal', async () => {
    const w = await world(db)
    const s = await seed(w)
    await db
      .update(tenantUsers)
      .set({ source: 'idp' })
      .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
    vi.stubGlobal(
      'fetch',
      fakeVendor(() => new Response('LEAVER-REFRESH rejected', { status: 500 })).fetch
    )
    await removeIdpMembership(db as never, {
      tenantId: w.tenant.id,
      userId: s.leaver.id,
      units: units as never,
      after,
    })
    expect(
      await db
        .select()
        .from(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
    ).toEqual([])
    expect(await rowsOf(s.own.id)).toEqual([])
  })

  it('R2 the revocation call is made outside any transaction', async () => {
    const w = await world(db)
    const s = await seed(w)
    await db
      .update(tenantUsers)
      .set({ source: 'idp' })
      .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
    // While the vendor is "answering", the membership row must still be readable AND not locked:
    // a delete by another connection would block inside an open transaction that had deleted it.
    let membershipDuringCall: unknown[] | undefined
    vi.stubGlobal(
      'fetch',
      fakeVendor(async () => {
        membershipDuringCall = await db
          .select()
          .from(tenantUsers)
          .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, s.leaver.id)))
        return new Response(null, { status: 200 })
      }).fetch
    )
    await removeIdpMembership(db as never, {
      tenantId: w.tenant.id,
      userId: s.leaver.id,
      units: units as never,
      after,
    })
    expect(membershipDuringCall).toHaveLength(1)
  })
})
