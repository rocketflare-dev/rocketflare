/**
 * An app-only connection (`client_credentials`, `admin_consent`) mints and re-mints its access
 * token from the installation alone: the installation's app, the integration's scope and a token
 * URL built from the installation's `externalTenantId`. A connection made without the connect flow
 * (a migration: installation and connection rows, a cached token or none) carries no `grant`
 * credential and needs none, so no plugin writes the vault.
 * - R2: they need to be manageable (a migrated connection works as a connected one does).
 */
import { integrationConnections, integrationInstallations } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { readCredentials } from '../../src/internal/credentials'
import { fakeVendor, json, tokens } from './integrations-vendor'
import { cfgZ, clientFor, connectWith, rowOf, type World, world } from './integrations-world'

const db = setupTestDatabase()
const past = () => new Date(Date.now() - 3600_000)

async function bindTenant(w: World) {
  const externalTenantId = `tenant-${w.tenant.id}`
  await w.db
    .update(integrationInstallations)
    .set({ externalTenantId })
    .where(eq(integrationInstallations.tenantId, w.tenant.id))
}

async function stored(w: World, id: string) {
  const { values } = await readCredentials(w.db as never, cfgZ, {
    tenantId: w.tenant.id,
    connectionId: id,
  })
  return values
}

describe('app-only connections with no stored grant', () => {
  it('R2 mints on the first call from the installation alone, writing no grant', async () => {
    const w = await world(db)
    const row = await connectWith(w, { owner: 'org', creds: [] })
    await bindTenant(w)
    const vendor = fakeVendor(call =>
      call.url.pathname.endsWith('/token') ? tokens('minted-1') : json({ ok: true })
    )
    const res = await clientFor(w, row, { fetch: vendor.fetch }).fetch(
      'https://api.zed.example.com/things'
    )
    expect(res.status).toBe(200)
    const [mint] = vendor.calls
    expect(mint?.url.pathname).toBe(`/tenant-${w.tenant.id}/token`)
    const body = new URLSearchParams(mint?.body ?? '')
    expect(body.get('grant_type')).toBe('client_credentials')
    expect(body.get('client_id')).toBe('zed-client')
    expect(body.get('scope')).toBe('zed/.default')
    expect(vendor.calls[1]?.headers.get('authorization')).toBe('Bearer minted-1')
    // The access token is cached through the vault; nothing else was written.
    expect(Object.keys(await stored(w, row.id))).toEqual(['access'])
    expect((await rowOf(w, row.id)).state).toBe('healthy')
  })

  it('R2 re-mints an expired cached token (a migrated legacy one) and then reuses the new one', async () => {
    const w = await world(db)
    const row = await connectWith(w, {
      owner: 'org',
      creds: [{ name: 'access', value: 'legacy-cached', expiresAt: past() }],
    })
    await bindTenant(w)
    const vendor = fakeVendor(call =>
      call.url.pathname.endsWith('/token') ? tokens('minted-2') : json({ ok: true })
    )
    const client = clientFor(w, row, { fetch: vendor.fetch })
    await client.fetch('https://api.zed.example.com/a')
    await client.fetch('https://api.zed.example.com/b')
    expect(vendor.calls.filter(c => c.url.pathname.endsWith('/token'))).toHaveLength(1)
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer minted-2')
    expect((await stored(w, row.id)).access).toBe('minted-2')
  })

  it('R2 builds the token URL from the installation, and refuses an unbound tenant', async () => {
    const w = await world(db)
    const row = await connectWith(w, { owner: 'org', creds: [] })
    const vendor = fakeVendor(() => tokens('never'))
    const failure = await clientFor(w, row, { fetch: vendor.fetch })
      .fetch('https://api.zed.example.com/things')
      .catch(e => e)
    expect(failure).toMatchObject({ code: 'credential_missing' })
    expect(vendor.calls).toHaveLength(0)
  })

  it('R2 a connection that says it signed in by a code still needs a reconnect', async () => {
    const w = await world(db)
    const row = await connectWith(w, {
      owner: 'org',
      creds: [{ name: 'grant', value: 'auth_code' }],
    })
    await bindTenant(w)
    const vendor = fakeVendor(() => tokens('never'))
    const failure = await clientFor(w, row, { fetch: vendor.fetch })
      .fetch('https://api.zed.example.com/things')
      .catch(e => e)
    expect(failure).toMatchObject({ code: 'needs_reconnect' })
    expect(vendor.calls).toHaveLength(0)
    const after = await w.db
      .select()
      .from(integrationConnections)
      .where(and(eq(integrationConnections.id, row.id)))
    expect(after[0]?.state).toBe('needs_reconnect')
  })
})
