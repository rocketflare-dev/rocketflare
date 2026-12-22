/**
 * A per-installation host (`defineIntegration({ baseUrl })`): the admin's address is checked,
 * pinned for that organisation's calls alone, and changed without disconnecting anything.
 *
 * - R1: a foundation that is secure and simple: the address an admin types is the only host their
 *   organisation's calls reach, and a wrong one is refused before a byte leaves.
 * - R2: manageable: an admin sees the address, changes it, and the connection and the audit follow.
 */
import { activityEvents, integrationConnections } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { resolveConnection } from '../../src/client/acting'
import { createIntegrationClient } from '../../src/client/client'
import { createConnectionAs } from '../../src/connections'
import { apiKeyAuth, defineIntegration } from '../../src/define'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import { probeConnection } from '../../src/probe'
import type { IntegrationUnit } from '../../src/registry'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
const ACTOR = systemActor('fixture-wiki')

/** A self-hosted vendor: no fixed host at all, the admin enters the site. */
const wiki = defineIntegration({
  id: 'wiki',
  title: 'Wiki',
  description: 'Read pages from your own wiki.',
  hosts: [],
  baseUrl: { by: 'admin', label: 'Your wiki site' },
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'org',
  health: async client => {
    const res = await client.fetch(`${client.baseUrl}/api/ping`)
    return res.ok ? { ok: true } : { ok: false, code: 'down', message: 'The wiki did not answer.' }
  },
})
/** A vendor with a fixed host, to prove an address is refused where none was declared. */
const fixed = defineIntegration({
  id: 'fixed',
  title: 'Fixed',
  description: 'A vendor at one address.',
  hosts: ['api.fixed.example.com'],
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'org',
})
const units = [
  { id: 'fixture-wiki', kind: 'plugin', integrations: [wiki, fixed] },
] as unknown as readonly IntegrationUnit[]

const admin = (w: World, pending: Promise<unknown>[] = []) =>
  scopeIn(w, 'admin', pending, { units })
const SITE = 'https://wiki.acme.example.com'

const vendorFor = (...hosts: string[]) =>
  fakeVendor({ hosts, routes: { '/api/ping': { ok: true }, '/api/pages': [{ id: 1 }] } })

/** An organisation with the wiki turned on at `address`, and an organisation connection with a key. */
async function wikiWorld(address: string | null = SITE) {
  const w = await world(db)
  await updateInstallationAs(admin(w), 'wiki', {
    enabled: true,
    ...(address ? { baseUrl: address } : {}),
  })
  const made = await createConnectionAs(admin(w), {
    integrationId: 'wiki',
    owner: 'org',
    label: 'wiki',
  })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: made.id },
    { name: 'key', value: 'wiki-key-1' }
  )
  return { w, connectionId: made.id }
}

/** What a tool, an agent or a job does: resolve the connection, then build the client from it. */
async function clientOf(w: World, fetch: typeof globalThis.fetch) {
  const env = { db: w.db as never, cfg: cfgZ, units, fetch }
  const resolution = await resolveConnection(env, {
    actor: ACTOR,
    tenantId: w.tenant.id,
    integrationId: 'wiki',
    requesterUserId: null,
  })
  return {
    env,
    resolution,
    client: resolution.ok ? createIntegrationClient(env, resolution) : null,
  }
}

describe('the address an admin enters', () => {
  it.each([
    ['a private address', 'https://10.0.0.5'],
    ['a private name', 'https://wiki.corp.internal'],
    ['loopback', 'https://127.0.0.1'],
    ['localhost', 'https://localhost'],
    ['plain http', 'http://wiki.acme.example.com'],
    ['a port', 'https://wiki.acme.example.com:8443'],
    ['a user name and password', 'https://user:pw@wiki.acme.example.com'],
    ['not a URL', 'wiki dot acme'],
  ])('R1: refuses %s, and keeps the address it had', async (_name, address) => {
    const { w } = await wikiWorld()
    await expect(updateInstallationAs(admin(w), 'wiki', { baseUrl: address })).rejects.toThrow()
    const overview = await integrationOverviewAs(admin(w))
    const wikiCard = overview.items.find(i => i.integration.id === 'wiki')
    expect(wikiCard?.installation?.baseUrl).toBe(SITE)
  })

  it('R1: keeps the path and the query the admin pasted, and refuses a fragment', async () => {
    const { w } = await wikiWorld(null)
    await expect(
      updateInstallationAs(admin(w), 'wiki', { baseUrl: `${SITE}/wiki/home#top` })
    ).rejects.toThrow()
    const saved = await updateInstallationAs(admin(w), 'wiki', {
      baseUrl: `${SITE}/wiki/home/?sig=abc`,
    })
    expect(saved.baseUrl).toBe(`${SITE}/wiki/home?sig=abc`)
  })

  it('R1: someone who may not manage it sees the host only, and the audit never holds the path', async () => {
    const { w } = await wikiWorld(null)
    await updateInstallationAs(admin(w), 'wiki', { baseUrl: `${SITE}/hook/secret?sig=abc` })
    const asAdmin = await integrationOverviewAs(admin(w))
    expect(asAdmin.items.find(i => i.integration.id === 'wiki')?.installation?.baseUrl).toBe(
      `${SITE}/hook/secret?sig=abc`
    )
    const asMember = await integrationOverviewAs(scopeIn(w, 'member', [], { units }))
    const seen = asMember.items.find(i => i.integration.id === 'wiki')?.installation?.baseUrl
    expect(seen === undefined || seen === SITE).toBe(true)
    const audit = await w.db
      .select({ metadata: activityEvents.metadata })
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, w.tenant.id))
    expect(JSON.stringify(audit)).not.toContain('secret')
    expect(JSON.stringify(audit)).not.toContain('sig=abc')
  })

  it('R1: is refused for an integration that did not ask for one', async () => {
    const w = await world(db)
    await expect(updateInstallationAs(admin(w), 'fixed', { baseUrl: SITE })).rejects.toMatchObject({
      code: 'invalid_base_url',
    })
  })
})

describe('the host the client pins', () => {
  it('R1: works with no declared hosts, calls the entered host and joins a path to it', async () => {
    const { w } = await wikiWorld()
    const vendor = vendorFor('wiki.acme.example.com')
    const { client } = await clientOf(w, vendor.fetchAs('system:fixture-wiki'))
    expect(client?.baseUrl).toBe(SITE)
    await client?.fetch('/api/pages')
    await client?.fetch(`${SITE}/api/pages`)
    expect(vendor.calls.map(c => c.url.href)).toEqual([`${SITE}/api/pages`, `${SITE}/api/pages`])
    expect(vendor.calls[0]?.headers.get('authorization')).toBe('Bearer wiki-key-1')
  })

  it('R1: refuses a host other than the entered one, and sends nothing', async () => {
    const { w } = await wikiWorld()
    const vendor = vendorFor('wiki.acme.example.com')
    const { client } = await clientOf(w, vendor.fetchAs('system:fixture-wiki'))
    for (const url of [
      'https://evil.example.com/api/pages',
      'https://evil.wiki.acme.example.com/api/pages',
      'https://wiki.acme.example.com.evil.net/api/pages',
      'http://wiki.acme.example.com/api/pages',
      'https://wiki.acme.example.com:8443/api/pages',
      'https://u:p@wiki.acme.example.com/api/pages',
      '//evil.example.com/api/pages',
    ]) {
      await expect(client?.fetch(url)).rejects.toMatchObject({ code: 'host_not_allowed' })
    }
    expect(vendor.calls).toHaveLength(0)
  })

  it('R1: an address stored some other way that breaks the rule pins nothing', async () => {
    const { w } = await wikiWorld()
    for (const bad of ['https://10.0.0.5', 'http://wiki.acme.example.com']) {
      await w.db.execute(
        `update integration_installations set base_url = '${bad}' where tenant_id = '${w.tenant.id}'` as never
      )
      const { client, resolution } = await clientOf(w, vendorFor('10.0.0.5').fetch)
      expect(resolution.ok).toBe(true)
      expect(client?.baseUrl).toBeNull()
      await expect(client?.fetch(`${bad}/api/pages`)).rejects.toMatchObject({
        code: 'base_url_missing',
      })
    }
  })

  it('R1: an address stored on an integration that did not ask for one pins nothing', async () => {
    const w = await world(db)
    await updateInstallationAs(admin(w), 'fixed', { enabled: true })
    await w.db.execute(
      `update integration_installations set base_url = 'https://stray.example.com' where tenant_id = '${w.tenant.id}'` as never
    )
    const made = await createConnectionAs(admin(w), {
      integrationId: 'fixed',
      owner: 'org',
      label: 'fixed',
    })
    await putCredential(
      w.db as never,
      cfgZ,
      { tenantId: w.tenant.id, connectionId: made.id },
      { name: 'key', value: 'fixed-key-1' }
    )
    const vendor = fakeVendor({ hosts: ['api.fixed.example.com', 'stray.example.com'], routes: {} })
    const env = { db: w.db as never, cfg: cfgZ, units, fetch: vendor.fetch }
    const resolution = await resolveConnection(env, {
      actor: ACTOR,
      tenantId: w.tenant.id,
      integrationId: 'fixed',
      requesterUserId: null,
    })
    if (!resolution.ok) throw new Error('not connected')
    const client = createIntegrationClient(env, resolution)
    expect(client.baseUrl).toBeNull()
    await expect(client.fetch('https://stray.example.com/x')).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    expect(vendor.calls).toHaveLength(0)
  })

  it("R1: another organisation's address never applies", async () => {
    const a = await wikiWorld(SITE)
    const b = await wikiWorld('https://wiki.other.example.com')
    const vendor = vendorFor('wiki.acme.example.com', 'wiki.other.example.com')
    const asA = (await clientOf(a.w, vendor.fetchAs('system:fixture-wiki'))).client
    const asB = (await clientOf(b.w, vendor.fetchAs('system:fixture-wiki'))).client
    expect(asA?.baseUrl).toBe(SITE)
    expect(asB?.baseUrl).toBe('https://wiki.other.example.com')
    await expect(asA?.fetch('https://wiki.other.example.com/api/pages')).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    await expect(asB?.fetch(`${SITE}/api/pages`)).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    expect(vendor.calls).toHaveLength(0)
    await asA?.fetch('/api/pages')
    await asB?.fetch('/api/pages')
    expect(vendor.calls.map(c => c.url.hostname)).toEqual([
      'wiki.acme.example.com',
      'wiki.other.example.com',
    ])
  })

  it('R1: a redirect to another host does not carry the credential', async () => {
    const { w } = await wikiWorld()
    const vendor = fakeVendor({
      hosts: ['wiki.acme.example.com', 'cdn.example.org'],
      routes: {
        '/away': () =>
          new Response(null, { status: 302, headers: { location: 'https://cdn.example.org/f' } }),
        '/f': { ok: true },
      },
    })
    const { client } = await clientOf(w, vendor.fetchAs('system:fixture-wiki'))
    await client?.fetch('/away')
    expect(vendor.calls[0]?.headers.get('authorization')).toBe('Bearer wiki-key-1')
    expect(vendor.calls[1]?.url.hostname).toBe('cdn.example.org')
    expect(vendor.calls[1]?.headers.get('authorization')).toBeNull()
  })

  it('R1: health is handed the address and builds its URL from it', async () => {
    const { w, connectionId } = await wikiWorld()
    const vendor = vendorFor('wiki.acme.example.com')
    const [row] = await w.db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, connectionId))
    const env = { db: w.db as never, cfg: cfgZ, units, fetch: vendor.fetchAs('system:probe') }
    const verdict = await probeConnection(env, row as never, {
      scheduled: ACTOR,
    })
    expect(verdict).toEqual({ ok: true })
    expect(vendor.calls[0]?.url.href).toBe(`${SITE}/api/ping`)
  })
})

describe('no address yet', () => {
  it('R2: answers plainly, calls nowhere and says what to do', async () => {
    const { w } = await wikiWorld(null)
    const vendor = vendorFor('wiki.acme.example.com')
    const { resolution } = await clientOf(w, vendor.fetchAs('system:fixture-wiki'))
    expect(resolution).toMatchObject({
      ok: false,
      error: 'not_connected',
      hint: expect.stringContaining('Enter the address first'),
    })
    // Tested from a connection row: the Test button says the same, and a client built anyway refuses.
    const [row] = await w.db
      .select()
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, w.tenant.id),
          eq(integrationConnections.integrationId, 'wiki')
        )
      )
    const env = { db: w.db as never, cfg: cfgZ, units, fetch: vendor.fetch }
    expect(
      await probeConnection(env, row as never, {
        scheduled: ACTOR,
      })
    ).toMatchObject({ ok: false, code: 'address_missing' })
    const bare = createIntegrationClient(env, {
      registered: { definition: wiki, unit: 'fixture-wiki' } as never,
      row: row as never,
      acting: { actor: ACTOR, userId: null, actingAs: 'system:fixture-wiki' },
      baseUrl: null,
    })
    await expect(bare.fetch(`${SITE}/api/pages`)).rejects.toMatchObject({
      code: 'base_url_missing',
    })
    expect(vendor.calls).toHaveLength(0)
  })
})

describe('changing the address', () => {
  it('R2: re-pins to the new host, disconnects nothing and writes an audit row', async () => {
    const { w, connectionId } = await wikiWorld()
    const vendor = vendorFor('wiki.acme.example.com', 'wiki.moved.example.com')
    const moved = 'https://wiki.moved.example.com'
    const pending: Promise<unknown>[] = []
    await updateInstallationAs(admin(w, pending), 'wiki', { baseUrl: moved })
    await Promise.all(pending)

    const { client } = await clientOf(w, vendor.fetchAs('system:fixture-wiki'))
    expect(client?.baseUrl).toBe(moved)
    await expect(client?.fetch(`${SITE}/api/pages`)).rejects.toMatchObject({
      code: 'host_not_allowed',
    })
    await client?.fetch('/api/pages')
    expect(vendor.calls.map(c => c.url.hostname)).toEqual(['wiki.moved.example.com'])

    const [connection] = await w.db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, connectionId))
    expect(connection?.state).not.toBe('disconnected')
    expect(connection?.state).not.toBe('needs_reconnect')

    const audit = await w.db
      .select({ type: activityEvents.type, metadata: activityEvents.metadata })
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, w.tenant.id))
    const row = audit.find(a => (a.metadata as { baseUrlTo?: string }).baseUrlTo === moved)
    expect(row?.type).toBe('integration.updated')
    expect(row?.metadata).toMatchObject({ baseUrlFrom: SITE, baseUrlTo: moved })
  })

  it('R2: an admin sees the address on the overview', async () => {
    const { w } = await wikiWorld()
    const overview = await integrationOverviewAs(admin(w))
    const card = overview.items.find(i => i.integration.id === 'wiki')
    expect(card?.integration.baseUrl).toMatchObject({ label: 'Your wiki site' })
    expect(card?.installation?.baseUrl).toBe(SITE)
  })
})
