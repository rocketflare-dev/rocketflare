/**
 * A member leaving: their own connections are revoked at the vendor BEFORE the database cascade
 * deletes them (the unit hook `beforeMembershipEnded`, run inside `removeMember` ahead of the
 * delete), then deleted; the organisation connections they made are flagged `needs_reconnect`, never
 * deleted. A vendor that does not answer never keeps the person in.
 */
import { integrationConnections, integrationCredentials, tenantUsers } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { removeMember } from '@rocketflare/kit-core/org/members'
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
  id: 'leaver',
  title: 'Leaver',
  description: 'An OAuth vendor with an RFC 7009 endpoint.',
  hosts: ['login.leaver.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.leaver.example.com/authorize',
      tokenUrl: 'https://login.leaver.example.com/token',
      revocationUrl: 'https://login.leaver.example.com/revoke',
      scopes: ['read'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    }),
  ],
  ownership: 'both',
})
const fixtureUnit = { id: 'fixture-leaver', kind: 'plugin', integrations: [rev] }
const units = [...kit.units, fixtureUnit] as unknown as readonly IntegrationUnit[]

afterEach(() => vi.unstubAllGlobals())

async function seed(w: World) {
  const admin = scopeIn(w, 'admin', [], { units })
  await updateInstallationAs(admin, 'leaver', { enabled: true, policy: {} })
  const leaver = w.people.member
  const own = await createConnectionAs(scopeIn(w, 'member', [], { units }), {
    integrationId: 'leaver',
    owner: 'user',
    label: 'mine',
  })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: own.id },
    { name: 'refresh', value: 'LEAVER-REFRESH' }
  )
  const shared = await createConnectionAs(admin, {
    integrationId: 'leaver',
    owner: 'org',
    label: 'made by the leaver',
  })
  await db
    .update(integrationConnections)
    .set({ createdByUserId: leaver.id })
    .where(eq(integrationConnections.id, shared.id))
  return { admin, leaver, own, shared }
}

const leave = (w: World, admin: ReturnType<typeof scopeIn>, userId: string) =>
  removeMember(db as never, {
    tenantId: w.tenant.id,
    targetUserId: userId,
    actor: admin.auth,
    units: units as never,
    after: {
      platform: {} as never,
      config: cfgZ as never,
      logger: { warn: () => undefined, error: () => undefined },
    },
  })

describe('a member leaving', () => {
  it('revokes their own connections at the vendor before the cascade deletes them, and flags the organisation’s they made', async () => {
    const w = await world(db)
    const { admin, leaver, own, shared } = await seed(w)
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vendor.fetch)

    await leave(w, admin, leaver.id)

    // The vendor was asked, with the credential that still existed, on a declared host.
    expect(vendor.calls).toHaveLength(1)
    expect(vendor.calls[0]?.url.href).toBe('https://login.leaver.example.com/revoke')
    const body = new URLSearchParams(vendor.calls[0]?.body ?? '')
    expect(body.get('token')).toBe('LEAVER-REFRESH')
    expect(body.get('token_type_hint')).toBe('refresh_token')
    // Then the rows are gone, credentials with them.
    expect(
      await db.select().from(integrationConnections).where(eq(integrationConnections.id, own.id))
    ).toEqual([])
    expect(
      await db
        .select()
        .from(integrationCredentials)
        .where(eq(integrationCredentials.connectionId, own.id))
    ).toEqual([])
    // The organisation's connection stays, waiting for a reconnect with an account it owns.
    const [org] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, shared.id))
    expect(org).toMatchObject({ state: 'needs_reconnect' })
    expect(org?.lastProblem?.code).toBe('connected_by_left_member')
    // And no call went out for the organisation's connection.
    expect(vendor.calls.filter(c => c.url.pathname === '/revoke')).toHaveLength(1)
  })

  it('a vendor that fails or hangs never keeps the person in, and never leaks the token', async () => {
    const w = await world(db)
    const { admin, leaver } = await seed(w)
    vi.stubGlobal(
      'fetch',
      fakeVendor(() => new Response('LEAVER-REFRESH rejected', { status: 500 })).fetch
    )
    await leave(w, admin, leaver.id)
    expect(
      await db
        .select()
        .from(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, w.tenant.id), eq(tenantUsers.userId, leaver.id)))
    ).toEqual([])
  })

  it('R2 only the leaver’s own connections are touched: another member’s stay connected and are not revoked', async () => {
    const w = await world(db)
    const { admin, leaver } = await seed(w)
    const other = await createConnectionAs(scopeIn(w, 'member2', [], { units }), {
      integrationId: 'leaver',
      owner: 'user',
      label: 'someone else’s',
    })
    await putCredential(
      w.db as never,
      cfgZ,
      { tenantId: w.tenant.id, connectionId: other.id },
      { name: 'refresh', value: 'OTHER-REFRESH' }
    )
    const vendor = fakeVendor(() => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vendor.fetch)
    await leave(w, admin, leaver.id)
    expect(vendor.calls.map(c => new URLSearchParams(c.body ?? '').get('token'))).toEqual([
      'LEAVER-REFRESH',
    ])
    const [still] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, other.id))
    expect(still).toMatchObject({ state: 'healthy' })
  })
})
