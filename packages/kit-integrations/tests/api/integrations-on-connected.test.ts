/**
 * `onConnected(ctx, connection)`: called once after a connection becomes active (a connect or a
 * reconnect), deferred, never inline, and a failure never undoes the connection. A connection made
 * any other way (`createConnectionAs`, what a migration uses) does not call it.
 *
 * `ctx.enqueue` starts the first sync: a job bound to the connection's organisation, stamped with
 * the person who connected.
 * - R1: foundational capabilities that make building integrations fast, secure, simple to maintain.
 */
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue } from '@rocketflare/kit-testkit/fixtures/platform'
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
let enqueueFor: string | null = null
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
    if (enqueueFor) {
      await ctx.enqueue({
        type: 'email.send',
        // A hook that names another organisation: the context's own wins.
        payload: { emailId: connection.id, tenantId: enqueueFor },
      })
    }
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

  it('R1 enqueue starts work bound to this organisation and the person who connected', async () => {
    const w = await world(db)
    const other = await world(db)
    const jobs = new RecordingJobsQueue()
    const pending: Promise<unknown>[] = []
    const scope = {
      ...scopeIn(w, 'admin', pending, { units }),
      jobs,
      client: { fetch: fakeVendor(() => json({ ok: true })).fetch },
    }
    await updateInstallationAs(scope, 'hooked', { enabled: true, policy: {} })
    enqueueFor = other.tenant.id
    try {
      const made = await connectApiKeyAs(scope, {
        integrationId: 'hooked',
        owner: 'org',
        fields: { token: 'k-1' },
      })
      await Promise.all(pending.splice(0))
      expect(jobs.jobs).toHaveLength(1)
      const [job] = jobs.jobs
      expect(job).toMatchObject({
        type: 'email.send',
        payload: { emailId: made.id, tenantId: w.tenant.id },
        actor: { kind: 'person', userId: w.people.admin.id, tenantId: w.tenant.id },
      })
      // Nothing was addressed to the other organisation.
      expect(JSON.stringify(jobs.jobs)).not.toContain(other.tenant.id)
    } finally {
      enqueueFor = null
    }
  })

  it('R1 enqueue without a jobs queue fails the hook, never the connection', async () => {
    const w = await world(db)
    const logged: string[] = []
    const pending: Promise<unknown>[] = []
    const scope = {
      ...scopeIn(w, 'admin', pending, { units }),
      client: { fetch: fakeVendor(() => json({})).fetch },
      logger: { warn: (...args: unknown[]) => void logged.push(JSON.stringify(args)) },
    }
    await updateInstallationAs(scope, 'hooked', { enabled: true, policy: {} })
    enqueueFor = w.tenant.id
    try {
      const made = await connectApiKeyAs(scope, {
        integrationId: 'hooked',
        owner: 'org',
        fields: { token: 'k-1' },
      })
      await Promise.all(pending.splice(0))
      expect(made.state).toBe('healthy')
      expect(logged.join()).toContain('onConnected failed')
    } finally {
      enqueueFor = null
    }
  })
})
