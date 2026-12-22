/**
 * `onConnected(ctx, connection)`: called once after a connection becomes active (a connect or a
 * reconnect), deferred, never inline, and a failure never undoes the connection. A connection made
 * any other way (`createConnectionAs`, what a migration uses) does not call it.
 */
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { connectApiKeyAs } from '../../src/connect'
import { createConnectionAs } from '../../src/connections'
import { apiKeyAuth, defineIntegration, type IntegrationConnectedContext } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import type { IntegrationUnit } from '../../src/registry'
import { fakeVendor, json } from './integrations-vendor'
import { scopeIn, world } from './integrations-world'

const db = setupTestDatabase()

const seen: { tenantId: string; connectionId: string; state: string; actingAs: string }[] = []
let failNext = false
const hooked = defineIntegration({
  id: 'hooked',
  title: 'Hooked',
  description: 'Starts its first sync when connected.',
  hosts: ['api.hooked.example.com'],
  auth: [
    apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
  ],
  ownership: 'org',
  async onConnected(ctx: IntegrationConnectedContext, connection) {
    const res = await ctx.client.fetch('https://api.hooked.example.com/first-sync')
    seen.push({
      tenantId: ctx.tenantId,
      connectionId: connection.id,
      state: connection.state,
      actingAs: `${ctx.client.actingAs}:${res.status}`,
    })
    if (failNext) throw new Error('vendor said secret-token-123')
  },
})
const units = [
  { id: 'fixture-hooked', kind: 'plugin', integrations: [hooked] },
] as unknown as readonly IntegrationUnit[]

describe('onConnected', () => {
  it('runs deferred after a connect and again after a reconnect, never inline', async () => {
    const w = await world(db)
    const vendor = fakeVendor(() => json({ ok: true }))
    const pending: Promise<unknown>[] = []
    const scope = {
      ...scopeIn(w, 'admin', pending, { units }),
      client: { fetch: vendor.fetch },
    }
    await updateInstallationAs(scope, 'hooked', { enabled: true, policy: {} })
    seen.length = 0
    const made = await connectApiKeyAs(scope, {
      integrationId: 'hooked',
      owner: 'org',
      fields: { token: 'k-1' },
    })
    // Not yet: the hook is deferred behind the response.
    expect(seen).toHaveLength(0)
    await Promise.all(pending.splice(0))
    expect(seen).toEqual([
      { tenantId: w.tenant.id, connectionId: made.id, state: 'healthy', actingAs: 'person:200' },
    ])

    await connectApiKeyAs(scope, {
      integrationId: 'hooked',
      owner: 'org',
      fields: { token: 'k-2' },
      reconnectId: made.id,
    })
    await Promise.all(pending.splice(0))
    expect(seen).toHaveLength(2)
    expect(seen[1]?.connectionId).toBe(made.id)
  })

  it('a failing hook never undoes the connection and never logs what the vendor said', async () => {
    const w = await world(db)
    const logged: string[] = []
    const pending: Promise<unknown>[] = []
    const scope = {
      ...scopeIn(w, 'admin', pending, { units }),
      client: { fetch: fakeVendor(() => json({})).fetch },
      logger: { warn: (...args: unknown[]) => void logged.push(JSON.stringify(args)) },
    }
    await updateInstallationAs(scope, 'hooked', { enabled: true, policy: {} })
    failNext = true
    try {
      const made = await connectApiKeyAs(scope, {
        integrationId: 'hooked',
        owner: 'org',
        fields: { token: 'k-1' },
      })
      await Promise.all(pending.splice(0))
      expect(made.state).toBe('healthy')
      expect(logged.join()).toContain('onConnected failed')
      expect(logged.join()).not.toContain('secret-token-123')
    } finally {
      failNext = false
    }
  })

  it('a connection made without the connect flow (a migration) does not call it', async () => {
    const w = await world(db)
    const pending: Promise<unknown>[] = []
    const scope = scopeIn(w, 'admin', pending, { units })
    await updateInstallationAs(scope, 'hooked', { enabled: true, policy: {} })
    seen.length = 0
    await createConnectionAs(scope, { integrationId: 'hooked', owner: 'org', label: 'migrated' })
    await Promise.all(pending.splice(0))
    expect(seen).toHaveLength(0)
  })
})
