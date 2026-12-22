/**
 * `probeConnection` (`probe.ts`): the integration's own `health(client)` run through the client,
 * the one function a person's Test button and a scheduled probe share. It says whom it ran as
 * (R3), answers a verdict and never throws vendor text, and a scheduled one is the unit's, never
 * the connection owner's.
 */
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { createConnectionAs } from '../../src/connections'
import { apiKeyAuth, defineIntegration } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import { actingOfAuth, probeConnection } from '../../src/probe'
import type { IntegrationUnit } from '../../src/registry'
import { authFor } from './integrations-fixture'
import { fakeVendor, json, recordingTracer } from './integrations-vendor'
import { cfgZ, rowOf, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
/** The actor a schedule runs as. */
const scheduled = { scheduled: systemActor('fixture-probe') }

let behave: 'ok' | 'down' | 'throws' = 'ok'
const probed = defineIntegration({
  id: 'zp',
  title: 'Zp',
  description: 'Has a health check.',
  hosts: ['api.zp.example.com'],
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'org',
  health: async client => {
    if (behave === 'throws') throw new Error('vendor said secret-detail')
    const res = await client.fetch('https://api.zp.example.com/health')
    return res.ok ? { ok: true } : { ok: false, code: 'down', message: 'Zp is down.' }
  },
})
const bare = defineIntegration({
  id: 'zb',
  title: 'Zb',
  description: 'No health check.',
  hosts: ['api.zb.example.com'],
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'org',
})
const units = [
  { id: 'fixture-probe', kind: 'plugin', integrations: [probed, bare] },
] as unknown as readonly IntegrationUnit[]

/** An organisation connection of this file's integrations holding `key`. */
async function seed(w: World, integrationId: string, key: string) {
  const admin = scopeIn(w, 'admin', [], { units })
  await updateInstallationAs(admin, integrationId, { enabled: true })
  const made = await createConnectionAs(admin, {
    integrationId,
    owner: 'org',
    label: integrationId,
  })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: made.id },
    {
      name: 'key',
      value: key,
    }
  )
  return rowOf(w, made.id)
}

describe('R3 a probe says whom it ran as, and answers a verdict', () => {
  it('R3 a scheduled probe is the integration’s unit on the organisation’s connection; a person’s Test is that person', async () => {
    const w = await world(db)
    const target = await seed(w, 'zp', 'k-1')
    const vendor = fakeVendor(() => json({}))
    const { tracer, spans } = recordingTracer()
    const env = { db: w.db as never, cfg: cfgZ, units, fetch: vendor.fetch, tracer }

    behave = 'ok'
    expect(await probeConnection(env, target, scheduled)).toEqual({ ok: true })
    const system = spans.find(s => s.name === 'integration.fetch zp')
    expect(system?.attributes).toMatchObject({
      'rocketflare.tenant_id': w.tenant.id,
      'rocketflare.integration.connection_id': target.id,
      'rocketflare.integration.connection_owner': 'org',
      'rocketflare.integration.acting_as': 'system:fixture-probe',
    })
    expect(system?.attributes['user.id']).toBeUndefined()

    const auth = authFor(w.people.admin, w.tenant, 'admin')
    await probeConnection(env, target, actingOfAuth(auth))
    const person = spans.filter(s => s.name === 'integration.fetch zp').at(-1)
    expect(person?.attributes).toMatchObject({
      'user.id': w.people.admin.id,
      'rocketflare.integration.acting_as': 'person',
    })
    expect(vendor.calls.at(-1)?.headers.get('authorization')).toBe('Bearer k-1')

    // A vendor that is down is a verdict; a health that throws is a fixed sentence, no vendor text.
    const down = fakeVendor(() => json({}, { status: 503 }))
    expect(await probeConnection({ ...env, fetch: down.fetch }, target, scheduled)).toMatchObject({
      ok: false,
      code: 'down',
    })
    behave = 'throws'
    const thrown = await probeConnection(env, target, scheduled)
    expect(thrown).toMatchObject({ ok: false, code: 'probe_failed' })
    expect(JSON.stringify(thrown)).not.toContain('secret-detail')
  })

  it('R3 an integration that declares no health check probes as healthy without a call', async () => {
    const w = await world(db)
    const row = await seed(w, 'zb', 'k-2')
    const vendor = fakeVendor(() => json({}))
    expect(
      await probeConnection(
        { db: w.db as never, cfg: cfgZ, units, fetch: vendor.fetch },
        row,
        scheduled
      )
    ).toEqual({ ok: true })
    expect(vendor.calls).toHaveLength(0)
  })
})
