/**
 * An integration whose address an admin enters (`baseUrl: { by: 'admin' }`). When the address
 * changes, the organisation's connections follow it to the new host, but a person's own connection
 * does not: its credential was given for the old host, so the connection is held for reconnect and
 * its sealed credentials are deleted in the same change. Until its owner reconnects, nothing of
 * theirs is sent anywhere.
 */
import { integrationConnections, integrationCredentials } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { resolveConnection } from '../../../src/client/acting'
import { createIntegrationClient } from '../../../src/client/client'
import { createConnectionAs } from '../../../src/connections'
import { apiKeyAuth, defineIntegration } from '../../../src/define'
import { updateInstallationAs } from '../../../src/installations'
import { putCredential } from '../../../src/internal/credentials'
import type { IntegrationUnit } from '../../../src/registry'
import { cfgZ, scopeIn, type World, world } from '../integrations-world'

const db = setupTestDatabase()

const site = defineIntegration({
  id: 'selfsite',
  title: 'Self-hosted site',
  description: 'Read pages from your own site.',
  hosts: [],
  baseUrl: { by: 'admin', label: 'Your site' },
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'both',
})
const units = [
  { id: 'fixture-selfsite', kind: 'plugin', integrations: [site] },
] as unknown as readonly IntegrationUnit[]

const FIRST = 'https://site.first.example.com'
const SECOND = 'https://site.second.example.net'
const as = (w: World, who: keyof World['people']) => scopeIn(w, who, [], { units })

async function connect(w: World, who: 'admin' | 'member', owner: 'org' | 'user', key: string) {
  const made = await createConnectionAs(as(w, who), {
    integrationId: 'selfsite',
    owner,
    label: `${owner} site`,
  })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: made.id },
    { name: 'key', value: key }
  )
  return made.id
}

const rowOf = async (w: World, id: string) =>
  (
    await w.db
      .select()
      .from(integrationConnections)
      .where(
        and(eq(integrationConnections.tenantId, w.tenant.id), eq(integrationConnections.id, id))
      )
  )[0]
const credentialsOf = (w: World, id: string) =>
  w.db
    .select({ id: integrationCredentials.id })
    .from(integrationCredentials)
    .where(
      and(
        eq(integrationCredentials.tenantId, w.tenant.id),
        eq(integrationCredentials.connectionId, id)
      )
    )

/** What a tool does for `requester`: resolve who acts, then call a path under the address. */
async function callAs(w: World, requesterUserId: string | null) {
  const seen: { host: string; authorization: string | null }[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    seen.push({ host: new URL(req.url).host, authorization: req.headers.get('authorization') })
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof globalThis.fetch
  const env = { db: w.db as never, cfg: cfgZ, units, fetch }
  const resolution = await resolveConnection(env, {
    actor: systemActor('fixture-selfsite'),
    tenantId: w.tenant.id,
    integrationId: 'selfsite',
    requesterUserId,
  })
  if (resolution.ok) {
    await createIntegrationClient(env, resolution)
      .fetch('/api/me')
      .catch(() => undefined)
  }
  return { resolution, seen }
}

describe('a person’s own connection when the installation address changes', () => {
  it('is held for reconnect with its credentials deleted, and its key never reaches the new host', async () => {
    const w = await world(db)
    await updateInstallationAs(as(w, 'admin'), 'selfsite', {
      enabled: true,
      baseUrl: FIRST,
      policy: { allowUserConnections: true },
    })
    const mine = await connect(w, 'member', 'user', 'member-own-key')
    const before = await callAs(w, w.people.member.id)
    expect(before.seen).toEqual([
      { host: new URL(FIRST).host, authorization: 'Bearer member-own-key' },
    ])

    await updateInstallationAs(as(w, 'admin'), 'selfsite', { baseUrl: SECOND })

    const row = await rowOf(w, mine)
    expect(row?.state).toBe('needs_reconnect')
    expect(row?.lastProblem?.code).toBe('address_changed')
    expect(await credentialsOf(w, mine)).toEqual([])
    const after = await callAs(w, w.people.member.id)
    expect(after.seen.filter(c => c.authorization === 'Bearer member-own-key')).toEqual([])
  })

  it('leaves the organisation’s connection connected, following the new address', async () => {
    const w = await world(db)
    await updateInstallationAs(as(w, 'admin'), 'selfsite', { enabled: true, baseUrl: FIRST })
    const org = await connect(w, 'admin', 'org', 'org-key')

    await updateInstallationAs(as(w, 'admin'), 'selfsite', { baseUrl: SECOND })

    expect((await rowOf(w, org))?.state).not.toBe('needs_reconnect')
    expect(await credentialsOf(w, org)).toHaveLength(1)
    const { seen } = await callAs(w, null)
    expect(seen).toEqual([{ host: new URL(SECOND).host, authorization: 'Bearer org-key' }])
  })

  it('changes nothing for a person’s connection when the address stays the same', async () => {
    const w = await world(db)
    await updateInstallationAs(as(w, 'admin'), 'selfsite', {
      enabled: true,
      baseUrl: FIRST,
      policy: { allowUserConnections: true },
    })
    const mine = await connect(w, 'member', 'user', 'member-own-key')

    await updateInstallationAs(as(w, 'admin'), 'selfsite', { baseUrl: FIRST, enabled: true })

    expect((await rowOf(w, mine))?.state).not.toBe('needs_reconnect')
    expect(await credentialsOf(w, mine)).toHaveLength(1)
  })
})
