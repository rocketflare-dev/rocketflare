/**
 * An integration with a settings form whose key follows a choice (one key, several providers): who
 * may read and change it, that each provider's key goes only where and how that provider takes it,
 * and that a key never outlives the provider it was given for.
 */
import { integrationConnections, integrationInstallations } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { connectAs, fakeVendor as testkitVendor } from '@rocketflare/kit-testkit/integrations'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { resolveConnection } from '../../src/client/acting'
import { createIntegrationClient } from '../../src/client/client'
import type { ClientEnv } from '../../src/client/env'
import type { IntegrationsScope } from '../../src/connections'
import { apiKeyAuth, defineIntegration } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { credentialNames, putCredential } from '../../src/internal/credentials'
import { startConnectionAs } from '../../src/management'
import type { IntegrationUnit } from '../../src/registry'
import { cfg, KEY } from './integrations-fixture'
import { fakeVendor, json } from './integrations-vendor'
import { rowOf, scopeIn, type World, world } from './integrations-world'

const finder = defineIntegration({
  id: 'finder',
  title: 'Finder',
  description: 'Search the web.',
  hosts: [],
  auth: [
    apiKeyAuth({
      fields: [{ name: 'apiKey', label: 'Key', secret: true }],
      place: 'bearer',
      follows: {
        setting: 'provider',
        values: {
          tav: { hosts: ['api.tav.example.com'] },
          bra: { hosts: ['api.bra.example.com'], place: 'header', name: 'x-bra-token' },
        },
      },
    }),
  ],
  ownership: 'both',
  settings: z
    .object({ provider: z.enum(['tav', 'bra']).optional(), region: z.string().max(5).optional() })
    .strict(),
  settingsForm: [
    {
      kind: 'choice',
      name: 'provider',
      label: 'Provider',
      options: [
        { value: 'tav', label: 'Tav' },
        { value: 'bra', label: 'Bra' },
      ],
    },
    { kind: 'text', name: 'region', label: 'Region', optional: true },
  ],
})
const units = [
  { id: 'fixture-finder', kind: 'plugin', integrations: [finder] },
] as unknown as readonly IntegrationUnit[]

const db = setupTestDatabase()
withServerPlugins([{ shared: { id: 'fixture-finder' }, integrations: [finder] }])

let w: World
let vendor: ReturnType<typeof fakeVendor>
beforeEach(async () => {
  w = await world(db)
  vendor = fakeVendor(() => json({ ok: true }))
})
const scope = (who: 'admin' | 'member' = 'admin'): IntegrationsScope =>
  scopeIn(w, who, [], { units, cfg: cfg as never, client: { fetch: vendor.fetch } })
const choose = (provider: string, extra: object = {}) =>
  updateInstallationAs(scope(), 'finder', { enabled: true, settings: { provider, ...extra } })
async function giveKey(key: string, owner: 'org' | 'user' = 'org', connectionId?: string) {
  const answer = await startConnectionAs(scope(owner === 'org' ? 'admin' : 'member'), 'finder', {
    method: 'api_key',
    owner,
    fields: { apiKey: key },
    ...(connectionId ? { connectionId } : {}),
  })
  if (answer.kind !== 'connected') throw new Error('expected a connection')
  return answer.connection
}
const env = (): ClientEnv => ({ db: db as never, cfg: cfg as never, units, fetch: vendor.fetch })
/** The client code gets for the organisation's connection, as a job would. */
async function client() {
  const found = await resolveConnection(env(), {
    actor: systemActor('fixture-finder'),
    tenantId: w.tenant.id,
    integrationId: 'finder',
    requesterUserId: null,
  })
  if (!found.ok) throw new Error(found.hint)
  return createIntegrationClient(env(), found)
}
const TAV = 'https://api.tav.example.com/search'
const BRA = 'https://api.bra.example.com/search'

describe('a key goes only where its provider takes it', () => {
  it('to that provider’s host, in its own header, and to no other provider’s', async () => {
    await choose('tav')
    await giveKey('tav-key')
    await (await client()).fetch(TAV)
    await expect((await client()).fetch(BRA)).rejects.toMatchObject({ code: 'host_not_allowed' })

    await choose('bra')
    const [held] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, w.tenant.id))
    await giveKey('bra-key', 'org', held?.id)
    await (await client()).fetch(BRA)
    await expect((await client()).fetch(TAV)).rejects.toMatchObject({ code: 'host_not_allowed' })

    expect(
      vendor.calls.map(c => [
        c.url.hostname,
        c.headers.get('authorization'),
        c.headers.get('x-bra-token'),
      ])
    ).toEqual([
      ['api.tav.example.com', 'Bearer tav-key', null],
      ['api.bra.example.com', null, 'bra-key'],
    ])
  })

  it('code reads the settings as they are now', async () => {
    await choose('tav', { region: 'eu' })
    await giveKey('tav-key')
    const held = await client()
    expect(await held.settings()).toEqual({ provider: 'tav', region: 'eu' })
    await choose('tav', { region: 'us' })
    expect(await held.settings()).toEqual({ provider: 'tav', region: 'us' })
  })
})

describe('choosing another provider', () => {
  it('deletes every key given for the old one, and asks for a new one', async () => {
    await choose('tav')
    const org = await giveKey('tav-key')
    const person = await giveKey('tav-key-of-a-person', 'user')
    const before = await client()
    await choose('bra')
    for (const { id } of [org, person]) {
      expect(await rowOf(w, id)).toMatchObject({
        state: 'needs_reconnect',
        lastProblem: { code: 'setting_changed' },
      })
      expect(
        await credentialNames(db as never, { tenantId: w.tenant.id, connectionId: id })
      ).toEqual([])
    }
    // Not even a client built before the change, to either provider.
    for (const url of [TAV, BRA]) await expect(before.fetch(url)).rejects.toThrow()
    await expect(client()).rejects.toThrow(/reconnect/i)
    expect(vendor.calls).toHaveLength(0)
  })

  it('refuses a key stored while the provider was being changed', async () => {
    await choose('tav')
    const { id } = await giveKey('tav-key')
    await choose('bra')
    // The connect that began under the old provider finishes after the change.
    await db
      .update(integrationConnections)
      .set({ state: 'healthy' })
      .where(eq(integrationConnections.id, id))
    await putCredential(
      db as never,
      cfg as never,
      { tenantId: w.tenant.id, connectionId: id },
      { name: 'apiKey', value: 'tav-key' }
    )
    const held = await client()
    for (const url of [TAV, BRA]) await expect(held.fetch(url)).rejects.toThrow()
    await expect(held.credentials()).rejects.toMatchObject({ code: 'needs_reconnect' })
    expect(vendor.calls).toHaveLength(0)
    expect((await rowOf(w, id)).state).toBe('needs_reconnect')
  })

  it('leaves another organisation’s key alone', async () => {
    await choose('tav')
    const { id } = await giveKey('tav-key')
    const mine = w
    w = await world(db)
    await choose('tav')
    await choose('bra')
    w = mine
    expect((await rowOf(w, id)).state).toBe('healthy')
    await (await client()).fetch(TAV)
    expect(vendor.calls).toHaveLength(1)
  })

  it('keeps the key when another setting changes, or the same provider is saved again', async () => {
    await choose('tav')
    const { id } = await giveKey('tav-key')
    await choose('tav', { region: 'us' })
    expect((await rowOf(w, id)).state).toBe('healthy')
    await (await client()).fetch(TAV)
    expect(vendor.calls).toHaveLength(1)
  })
})

it('a key cannot be given before a provider is chosen', async () => {
  await updateInstallationAs(scope(), 'finder', { enabled: true })
  await expect(giveKey('k')).rejects.toMatchObject({ statusCode: 409 })
})

it('a connection that names no provider calls nowhere (one moved in without it)', async () => {
  await choose('tav')
  const { id } = await giveKey('tav-key')
  await db
    .update(integrationConnections)
    .set({ keySetting: null })
    .where(eq(integrationConnections.id, id))
  await expect((await client()).fetch(TAV)).rejects.toMatchObject({ code: 'needs_reconnect' })
  expect(vendor.calls).toHaveLength(0)
})

it('the test kit connects a key for the provider its settings name', async () => {
  const stub = testkitVendor({ hosts: ['api.bra.example.com'], routes: { '/search': { ok: 1 } } })
  const made = await connectAs(
    db as never,
    w.tenant,
    w.people.admin,
    finder,
    { apiKey: 'k' },
    {
      vendor: stub,
      settings: { provider: 'bra' },
    }
  )
  await made.client().fetch(BRA)
  expect(stub.calls[0]?.headers.get('x-bra-token')).toBe('k')
})

describe('the form, over HTTP', () => {
  const testEnv = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
  async function person(tenantId: string, role: string) {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role as never)
    return sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
  const api = (headers: Record<string, string>, method: string, path: string, body?: unknown) =>
    request(`/api/integrations${path}`, { method, headers }, { env: testEnv, json: body })
  const save = (who: Record<string, string>, settings: unknown) =>
    api(who, 'PUT', '/finder/installation', { settings })
  const seen = async (who: Record<string, string>) => {
    const { items } = (await (await api(who, 'GET', '')).json()) as {
      items: { integration: { id: string }; settingsForm?: unknown; needsSetting?: string }[]
    }
    return items.find(i => i.integration.id === 'finder')
  }
  const stored = async (tenantId: string) =>
    (
      await db
        .select()
        .from(integrationInstallations)
        .where(
          and(
            eq(integrationInstallations.tenantId, tenantId),
            eq(integrationInstallations.integrationId, 'finder')
          )
        )
    )[0]?.settings

  it('an admin sees it and saves it, checked by the integration’s own schema', async () => {
    const admin = await person(w.tenant.id, 'admin')
    expect(await seen(admin)).toMatchObject({
      needsSetting: 'Provider',
      settingsForm: { values: {}, keyFollows: 'provider' },
    })
    expect((await save(admin, { provider: 'nobody' })).status).toBe(400)
    expect((await save(admin, { provider: 'tav', region: 'far too long' })).status).toBe(400)
    expect(await stored(w.tenant.id)).toBeUndefined()
    expect((await save(admin, { provider: 'tav', region: 'eu' })).status).toBe(200)
    const after = await seen(admin)
    expect(after).toMatchObject({ settingsForm: { values: { provider: 'tav', region: 'eu' } } })
    expect(after?.needsSetting).toBeUndefined()
  })

  it('a member is refused and shown no form', async () => {
    const admin = await person(w.tenant.id, 'admin')
    const member = await person(w.tenant.id, 'member')
    await save(admin, { provider: 'tav' })
    expect((await save(member, { provider: 'bra' })).status).toBe(403)
    expect(await stored(w.tenant.id)).toEqual({ provider: 'tav' })
    expect((await seen(member))?.settingsForm).toBeUndefined()
  })

  it('another organisation neither sees nor changes it, nor loses this one its key', async () => {
    const other = await createTestTenant(db)
    const stranger = await person(other.id, 'admin')
    await choose('tav')
    const { id } = await giveKey('tav-key')
    expect(await seen(stranger)).toMatchObject({ settingsForm: { values: {} } })
    expect((await save(stranger, { provider: 'bra' })).status).toBe(200)
    expect(await stored(w.tenant.id)).toEqual({ provider: 'tav' })
    expect((await rowOf(w, id)).state).toBe('healthy')
    await (await client()).fetch(TAV)
    expect(vendor.calls).toHaveLength(1)
  })
})
