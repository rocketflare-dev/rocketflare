/**
 * The management services the routes call: connecting an API key (with the vendor's first check
 * when a probe is supplied) and testing a connection. An integration of its own declares `health`;
 * a test may inject the probe, and with none the real one runs `health` through the client.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { apiKeyAuth, defineIntegration, type IntegrationHealth } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { type ConnectionProbe, startConnectionAs, testConnectionAs } from '../../src/management'
import type { IntegrationUnit } from '../../src/registry'
import { authFor, scopeFor, twoOrganisations } from './integrations-fixture'

const probed = defineIntegration({
  id: 'probed',
  title: 'Probed',
  description: 'Checks its key.',
  hosts: ['api.probed.example.com'],
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'org',
  settings: z.object({}).strict(),
  health: async () => ({ ok: true }),
})
const units = [
  { id: 'probed-fixture', kind: 'plugin', integrations: [probed] },
] as unknown as readonly IntegrationUnit[]

const db = setupTestDatabase()
let orgs: Awaited<ReturnType<typeof twoOrganisations>>
beforeAll(async () => {
  orgs = await twoOrganisations(db)
  const admin = { ...scopeFor(db, authFor(orgs.a.people.admin, orgs.a.tenant, 'admin')), units }
  await updateInstallationAs(admin, 'probed', { enabled: true })
})

const admin = (probe?: ConnectionProbe) => ({
  ...scopeFor(db, authFor(orgs.a.people.admin, orgs.a.tenant, 'admin')),
  units,
  probe,
})
const verdict =
  (health: IntegrationHealth): ConnectionProbe =>
  async () =>
    health

describe('R2 the first check and Test make a connection manageable', () => {
  it('R2 a key the vendor refuses never becomes a connection (422), one it accepts does', async () => {
    const refused = verdict({ ok: false, code: 'bad_key', message: 'No such key.' })
    await expect(
      startConnectionAs(admin(refused), 'probed', {
        method: 'api_key',
        owner: 'org',
        fields: { key: 'nope' },
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'credential_refused' })
    expect(
      await db
        .select()
        .from(integrationConnections)
        .where(eq(integrationConnections.integrationId, 'probed'))
    ).toHaveLength(0)
    const accepted = await startConnectionAs(admin(verdict({ ok: true })), 'probed', {
      method: 'api_key',
      owner: 'org',
      fields: { key: 'good' },
    })
    expect(accepted).toMatchObject({ kind: 'connected', connection: { state: 'healthy' } })
  })

  it('R2 Test stores the verdict: needs_reconnect when the vendor refuses the credential, healthy again after', async () => {
    const [row] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.integrationId, 'probed'))
    const id = row?.id ?? ''
    const down = await testConnectionAs(
      admin(verdict({ ok: false, code: 'revoked', message: 'Revoked.', needsReconnect: true })),
      id
    )
    expect(down).toMatchObject({ state: 'needs_reconnect', problem: { code: 'revoked' } })
    const [stored] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, id))
    expect(stored).toMatchObject({ state: 'needs_reconnect' })
    expect(stored?.healthCheckedAt).toBeInstanceOf(Date)
    const throwing: ConnectionProbe = async () => {
      throw new Error('vendor said secret-detail')
    }
    const thrown = await testConnectionAs(admin(throwing), id)
    expect(thrown).toMatchObject({ state: 'error', problem: { code: 'probe_failed' } })
    expect(JSON.stringify(thrown)).not.toContain('secret-detail')
    const up = await testConnectionAs(admin(verdict({ ok: true })), id)
    expect(up).toMatchObject({ state: 'healthy', problem: null })
    expect(up.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('R2 with no probe supplied Test runs the integration’s own health through the client', async () => {
    const [row] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.integrationId, 'probed'))
    await expect(testConnectionAs(admin(), row?.id ?? '')).resolves.toMatchObject({
      state: 'healthy',
      problem: null,
    })
  })

  it('R2 a reconnect with a refused key marks the connection needs_reconnect (422)', async () => {
    const [row] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.integrationId, 'probed'))
    await expect(
      startConnectionAs(admin(verdict({ ok: false, code: 'bad_key', message: 'No.' })), 'probed', {
        method: 'api_key',
        owner: 'org',
        connectionId: row?.id,
        fields: { key: 'again' },
      })
    ).rejects.toMatchObject({ statusCode: 422 })
    const [after] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, row?.id ?? ''))
    expect(after?.state).toBe('needs_reconnect')
  })
})
