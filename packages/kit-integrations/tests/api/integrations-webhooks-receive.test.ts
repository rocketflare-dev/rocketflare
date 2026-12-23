// @vitest-isolate
/**
 * Receiving webhooks (`src/webhooks-receive.ts`, the public routes `/api/hooks/integrations/e/:id`
 * and `/a/:id`): every step of the order, through the whole app where the app can carry it.
 *
 * - rate limit (429) → body cap (413) → handshake → verify (Standard Webhooks with its tolerance,
 *   both secrets while a rotation overlaps, a provider's own check) → the organisation → the
 *   delivery id → the inbox, deduplicated → 202 and `integrations.inbox` enqueued with ids only;
 * - a refused delivery inserts nothing and enqueues nothing;
 * - every miss is the same 404, body and all;
 * - an endpoint of one organisation never lands a delivery in another.
 *
 * App mode reads the operator's secret from the app's config, which the test app does not declare
 * for a fixture integration, so its deliveries are driven through the service with that key added
 * to the config (`appDeliver`); over HTTP an app-mode integration with no secret configured is a miss.
 */
import {
  integrationConnections,
  integrationInbox,
  integrationInstallations,
  integrationWebhookEndpoints,
} from '@kit-app/db/schema'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import {
  createTestEnv,
  type RecordingQueue,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant, createTestUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { deliverWebhook } from '@rocketflare/kit-testkit/integrations'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineIntegration, defineWebhooks, noAuth } from '../../src/define'
import { webhookSecretAad } from '../../src/internal/credentials'
import { newStandardWebhookSecret, signStandardWebhook } from '../../src/standard-webhooks'
import {
  INTEGRATION_WEBHOOK_MAX_BODY_BYTES,
  INTEGRATION_WEBHOOK_RATE_LIMIT,
  type ReceiveWebhookEnv,
  receiveWebhook,
  webhookMiss,
} from '../../src/webhooks-receive'
import { KEY } from './integrations-fixture'

// ---- the fixture integrations ---------------------------------------------------------------------

const events = { changed: z.object({ id: z.string() }) }

/** Endpoint mode, Standard Webhooks: the declaration names only its mode and its events. */
const hooky = defineIntegration({
  id: 'hooky',
  title: 'Hooky',
  description: 'Sends Standard Webhooks.',
  hosts: ['api.hooky.example.com'],
  auth: [noAuth],
  ownership: 'org',
  events,
  webhooks: defineWebhooks(events, { mode: 'endpoint', toEvents: () => [] }),
})

/**
 * Endpoint mode, Graph-style: a `validationToken` handshake, its own check (the endpoint's secret
 * echoed as `clientState`), and a delivery id from the payload or, without one, the body's hash.
 */
const graphy = defineIntegration({
  id: 'graphy',
  title: 'Graphy',
  description: 'Sends Graph-style notifications.',
  hosts: ['api.graphy.example.com'],
  auth: [noAuth],
  ownership: 'org',
  events,
  webhooks: defineWebhooks(events, {
    mode: 'endpoint',
    handshake: request => {
      const token = request.url.searchParams.get('validationToken')
      return token ? { contentType: 'text/plain', body: token } : null
    },
    verify: (_request, rawBody, secrets) => {
      const state = (JSON.parse(rawBody) as { clientState?: string }).clientState
      return state && secrets.includes(state) ? { ok: true } : { ok: false, reason: 'clientState' }
    },
    deliveryId: (_request, payload) => (payload as { id?: string }).id ?? null,
    toEvents: () => [],
  }),
})

const ZOOMY_SECRET = newStandardWebhookSecret()

/** App mode, Zoom-style: one URL, the operator's secret, the account in the payload. */
const zoomy = defineIntegration({
  id: 'zoomy',
  title: 'Zoomy',
  description: 'Sends one app-wide webhook.',
  hosts: ['api.zoomy.example.com'],
  auth: [noAuth],
  ownership: 'org',
  events,
  webhooks: defineWebhooks(events, {
    mode: 'app',
    appSecretKey: 'ZOOMY_WEBHOOK_SECRET',
    resolveInstallation: payload => (payload as { account_id?: string }).account_id ?? null,
    handshake: async (_request, rawBody, secrets) => {
      const body = JSON.parse(rawBody) as { event?: string; payload?: { plainToken?: string } }
      if (body.event !== 'endpoint.url_validation' || !body.payload?.plainToken) return null
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secrets[0]),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      )
      const mac = new Uint8Array(
        await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body.payload.plainToken))
      )
      const encryptedToken = Array.from(mac, b => b.toString(16).padStart(2, '0')).join('')
      return {
        contentType: 'application/json',
        body: JSON.stringify({ plainToken: body.payload.plainToken, encryptedToken }),
      }
    },
    toEvents: () => [],
  }),
})

const db = setupTestDatabase()
withServerPlugins([
  { shared: { id: 'integrations-webhooks-fixture' }, integrations: [hooky, graphy, zoomy] },
])

const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
const cfg = { OAUTH_ENCRYPTION_KEY: KEY } as never

// ---- helpers --------------------------------------------------------------------------------------

/** The organisation's installation of `integrationId`, on. */
async function install(tenantId: string, integrationId: string, externalTenantId?: string) {
  const [row] = await db
    .insert(integrationInstallations)
    .values({
      tenantId,
      integrationId,
      enabled: true,
      externalTenantId: externalTenantId ?? null,
      policy: { allowUserConnections: false, extraScopes: [] },
    })
    .returning()
  if (!row) throw new Error('no installation')
  return row
}

interface Endpoint {
  readonly tenantId: string
  readonly id: string
  readonly installationId: string
  readonly connectionId: string
  readonly secret: string
}

/** An organisation, its installation and connection of `integrationId`, and an endpoint. */
async function endpointFor(
  integrationId: string,
  options: { tenantId?: string; secret?: string } = {}
): Promise<Endpoint> {
  const tenantId = options.tenantId ?? (await createTestTenant(db)).id
  const installation = await install(tenantId, integrationId)
  const [connection] = await db
    .insert(integrationConnections)
    .values({
      tenantId,
      installationId: installation.id,
      integrationId,
      ownerType: 'org',
      label: `${integrationId} (test)`,
    })
    .returning()
  if (!connection) throw new Error('no connection')
  const id = crypto.randomUUID()
  const secret = options.secret ?? newStandardWebhookSecret()
  await db.insert(integrationWebhookEndpoints).values({
    id,
    tenantId,
    integrationId,
    connectionId: connection.id,
    secretEnc: await sealSecret(cfg, secret, { aad: webhookSecretAad(id) }),
  })
  return { tenantId, id, installationId: installation.id, connectionId: connection.id, secret }
}

/** The endpoint's secret rotated: `next` current, the old one valid until `until`. */
async function rotate(endpoint: Endpoint, next: string, until: Date) {
  const aad = webhookSecretAad(endpoint.id)
  await db
    .update(integrationWebhookEndpoints)
    .set({
      secretEnc: await sealSecret(cfg, next, { aad }),
      previousSecretEnc: await sealSecret(cfg, endpoint.secret, { aad }),
      previousSecretValidUntil: until,
    })
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, endpoint.tenantId),
        eq(integrationWebhookEndpoints.id, endpoint.id)
      )
    )
}

const inboxOf = (tenantId: string) =>
  db.select().from(integrationInbox).where(eq(integrationInbox.tenantId, tenantId))

/** The `integrations.inbox` jobs sent on `on`'s queue so far. */
function inboxJobs(on: TestEnv = env) {
  return (on.JOBS_QUEUE as unknown as RecordingQueue<{ type: string; payload: unknown }>).messages
    .map(m => m.body)
    .filter(b => b.type === 'integrations.inbox')
}

const deliver = (
  endpoint: Pick<Endpoint, 'id'>,
  payload: unknown,
  options: Parameters<typeof deliverWebhook>[2] = {}
) => deliverWebhook({ endpointId: endpoint.id }, payload, { env, ...options })

/** The one miss, as its body reads. */
const MISS = JSON.stringify(webhookMiss().toJSON())

async function expectMiss(res: Response) {
  expect(res.status).toBe(404)
  expect(await res.text()).toBe(MISS)
}

/** App mode through the service, with the operator's secret in the config. */
const appEnv = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
function serviceEnv(over: Partial<ReceiveWebhookEnv> = {}): ReceiveWebhookEnv {
  const platform = testPlatform(appEnv)
  return {
    db: db as never,
    cfg: { ...testHost.config(appEnv), ZOOMY_WEBHOOK_SECRET: ZOOMY_SECRET } as never,
    host: testHost,
    limiter: platform.rateLimiter ?? null,
    jobs: platform.jobs,
    logger: { info: () => {}, warn: () => {} },
    ...over,
  }
}
async function appDeliver(
  payload: unknown,
  options: { secret?: string; timestamp?: Date; deliveryId?: string; integrationId?: string } = {},
  over: Partial<ReceiveWebhookEnv> = {}
) {
  const body = JSON.stringify(payload)
  const headers = await signStandardWebhook(options.secret ?? ZOOMY_SECRET, {
    id: options.deliveryId ?? `msg_${crypto.randomUUID()}`,
    body,
    timestamp: options.timestamp,
  })
  const request = new Request(
    `https://app.example.com/api/hooks/integrations/a/${options.integrationId ?? 'zoomy'}`,
    { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }
  )
  return receiveWebhook(
    serviceEnv(over),
    { mode: 'app', id: options.integrationId ?? 'zoomy' },
    { request, ip: '198.51.100.7' }
  )
}
/** The service's answer, or the API error it threw (as the route would send it). */
async function outcome(run: () => Promise<unknown>) {
  try {
    return { answer: await run() }
  } catch (err) {
    return { error: err as { statusCode: number; toJSON(): unknown } }
  }
}

// ---- the tests ------------------------------------------------------------------------------------

describe('receiving webhooks', () => {
  beforeAll(async () => {
    // Built over the fixture units before the first request.
    await createTestUser(db)
  })

  it('R1: a declaration with only its mode and events is verified, stored once and enqueued by the kit', async () => {
    const endpoint = await endpointFor('hooky')
    const res = await deliver(endpoint, { id: 'evt-1' }, { secret: endpoint.secret })
    expect(res.status).toBe(202)
    const rows = await inboxOf(endpoint.tenantId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      integrationId: 'hooky',
      endpointId: endpoint.id,
      connectionId: endpoint.connectionId,
      status: 'received',
      payload: { id: 'evt-1' },
    })
    // Ids only: the payload stays in the row.
    expect(inboxJobs()).toContainEqual({
      type: 'integrations.inbox',
      payload: { tenantId: endpoint.tenantId, inboxId: rows[0]?.id },
      id: expect.any(String),
      enqueuedAt: expect.any(String),
    })
  })

  it('R6: both routing modes receive: a delivery per endpoint, and a Zoom-style one per app routed by its account', async () => {
    const endpoint = await endpointFor('hooky')
    expect((await deliver(endpoint, { n: 1 }, { secret: endpoint.secret })).status).toBe(202)
    const tenant = await createTestTenant(db)
    await install(tenant.id, 'zoomy', 'acct-r6')
    const answer = await appDeliver({ account_id: 'acct-r6', event: 'meeting.started' })
    expect(answer).toEqual({ status: 202, contentType: null, body: null })
    const rows = await inboxOf(tenant.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ integrationId: 'zoomy', endpointId: null, connectionId: null })
  })

  describe('1. the rate limit', () => {
    it('answers 429 past the limit for one endpoint and IP, and never for another IP or endpoint', async () => {
      const endpoint = await endpointFor('hooky')
      const other = await endpointFor('hooky')
      const from = (ip: string) => ({ secret: 'whsec_AAAA', headers: { 'cf-connecting-ip': ip } })
      for (let i = 0; i < INTEGRATION_WEBHOOK_RATE_LIMIT.max; i++) {
        expect((await deliver(endpoint, {}, from('203.0.113.9'))).status).toBe(404)
      }
      const over = await deliver(endpoint, {}, from('203.0.113.9'))
      expect(over.status).toBe(429)
      expect(over.headers.get('Retry-After')).toBeTruthy()
      // Refused before the body is read: a good delivery from that address is refused too.
      const good = await deliver(
        endpoint,
        { ok: 1 },
        {
          secret: endpoint.secret,
          headers: { 'cf-connecting-ip': '203.0.113.9' },
        }
      )
      expect(good.status).toBe(429)
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(0)
      expect((await deliver(endpoint, {}, from('203.0.113.10'))).status).toBe(404)
      expect((await deliver(other, {}, from('203.0.113.9'))).status).toBe(404)
    })
  })

  describe('2. the body cap', () => {
    it('answers 413 over the cap, storing and enqueuing nothing', async () => {
      const endpoint = await endpointFor('hooky')
      const before = inboxJobs().length
      const rawBody = JSON.stringify({ pad: 'x'.repeat(INTEGRATION_WEBHOOK_MAX_BODY_BYTES) })
      const res = await deliver(endpoint, null, { secret: endpoint.secret, rawBody })
      expect(res.status).toBe(413)
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(0)
      expect(inboxJobs()).toHaveLength(before)
    })

    it('takes a body at the cap', async () => {
      const endpoint = await endpointFor('hooky')
      const fill = INTEGRATION_WEBHOOK_MAX_BODY_BYTES - JSON.stringify({ pad: '' }).length
      const rawBody = JSON.stringify({ pad: 'x'.repeat(fill) })
      expect(rawBody.length).toBe(INTEGRATION_WEBHOOK_MAX_BODY_BYTES)
      const res = await deliver(endpoint, null, { secret: endpoint.secret, rawBody })
      expect(res.status).toBe(202)
    })
  })

  describe('3. the handshake', () => {
    it("answers an endpoint's validation itself, before verifying, and stores nothing", async () => {
      const endpoint = await endpointFor('graphy')
      const before = inboxJobs().length
      const res = await deliver(endpoint, null, {
        sign: false,
        rawBody: '',
        query: { validationToken: 'Validation: token 123' },
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/plain')
      expect(await res.text()).toBe('Validation: token 123')
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(0)
      expect(inboxJobs()).toHaveLength(before)
    })

    it('is a miss for an unknown endpoint, and for an installation turned off', async () => {
      const query = { validationToken: 'abc' }
      await expectMiss(
        await deliver({ id: crypto.randomUUID() }, null, { sign: false, rawBody: '', query })
      )
      const endpoint = await endpointFor('graphy')
      await db
        .update(integrationInstallations)
        .set({ enabled: false })
        .where(
          and(
            eq(integrationInstallations.tenantId, endpoint.tenantId),
            eq(integrationInstallations.id, endpoint.installationId)
          )
        )
      await expectMiss(await deliver(endpoint, null, { sign: false, rawBody: '', query }))
    })

    it("answers an app's URL validation with the operator's secret, with no organisation", async () => {
      const answer = await appDeliver({
        event: 'endpoint.url_validation',
        payload: { plainToken: 'plain-123' },
      })
      expect(answer).toMatchObject({ status: 200, contentType: 'application/json' })
      const body = JSON.parse((answer as { body: string }).body) as Record<string, string>
      expect(body.plainToken).toBe('plain-123')
      expect(body.encryptedToken).toMatch(/^[0-9a-f]{64}$/)
    })
  })

  describe('4. verify', () => {
    it('refuses a bad signature, a missing one and a wrong secret: nothing inserted, nothing enqueued', async () => {
      const endpoint = await endpointFor('hooky')
      const before = inboxJobs().length
      await expectMiss(await deliver(endpoint, { a: 1 }, { secret: newStandardWebhookSecret() }))
      await expectMiss(await deliver(endpoint, { a: 1 }, { sign: false }))
      const forged = await deliver(
        endpoint,
        { a: 3 },
        {
          sign: async () => signStandardWebhook(endpoint.secret, { id: 'msg_f', body: '{"a":4}' }),
        }
      )
      // Signed over one body, sent with another.
      await expectMiss(forged)
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(0)
      expect(inboxJobs()).toHaveLength(before)
    })

    it('refuses a stale timestamp, either way of now', async () => {
      const endpoint = await endpointFor('hooky')
      const before = inboxJobs().length
      const minutes = (n: number) => new Date(Date.now() + n * 60_000)
      await expectMiss(
        await deliver(endpoint, {}, { secret: endpoint.secret, timestamp: minutes(-6) })
      )
      await expectMiss(
        await deliver(endpoint, {}, { secret: endpoint.secret, timestamp: minutes(6) })
      )
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(0)
      expect(inboxJobs()).toHaveLength(before)
      const recent = await deliver(
        endpoint,
        {},
        { secret: endpoint.secret, timestamp: minutes(-4) }
      )
      expect(recent.status).toBe(202)
    })

    it('verifies with both secrets while a rotation overlaps, and only the new one after cut-over', async () => {
      const endpoint = await endpointFor('hooky')
      const next = newStandardWebhookSecret()
      await rotate(endpoint, next, new Date(Date.now() + 60 * 60_000))
      expect((await deliver(endpoint, { s: 'old' }, { secret: endpoint.secret })).status).toBe(202)
      expect((await deliver(endpoint, { s: 'new' }, { secret: next })).status).toBe(202)
      await rotate(endpoint, next, new Date(Date.now() - 1000))
      await expectMiss(await deliver(endpoint, { s: 'old-after' }, { secret: endpoint.secret }))
      expect((await deliver(endpoint, { s: 'new-after' }, { secret: next })).status).toBe(202)
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(3)
    })

    it("uses a provider's own check in place of Standard Webhooks", async () => {
      const endpoint = await endpointFor('graphy')
      const ok = await deliver(
        endpoint,
        { id: 'n-1', clientState: endpoint.secret },
        { sign: false }
      )
      expect(ok.status).toBe(202)
      await expectMiss(
        await deliver(endpoint, { id: 'n-2', clientState: 'guess' }, { sign: false })
      )
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(1)
    })

    it("app mode verifies with the operator's secret before reading any organisation", async () => {
      const tenant = await createTestTenant(db)
      await install(tenant.id, 'zoomy', 'acct-verify')
      const { error } = await outcome(() =>
        appDeliver({ account_id: 'acct-verify' }, { secret: newStandardWebhookSecret() })
      )
      expect(error?.toJSON()).toEqual(webhookMiss().toJSON())
      expect(await inboxOf(tenant.id)).toHaveLength(0)
    })
  })

  describe('5. the organisation', () => {
    it('app mode routes each account to its own organisation', async () => {
      const a = await createTestTenant(db)
      const b = await createTestTenant(db)
      await install(a.id, 'zoomy', 'acct-a')
      await install(b.id, 'zoomy', 'acct-b')
      await appDeliver({ account_id: 'acct-a', n: 1 })
      await appDeliver({ account_id: 'acct-b', n: 2 })
      expect((await inboxOf(a.id)).map(r => r.payload)).toEqual([{ account_id: 'acct-a', n: 1 }])
      expect((await inboxOf(b.id)).map(r => r.payload)).toEqual([{ account_id: 'acct-b', n: 2 }])
    })

    it('app mode answers an unknown account, and none, with the same 404', async () => {
      const before = inboxJobs(appEnv).length
      for (const payload of [{ account_id: 'acct-nobody' }, { event: 'x' }]) {
        const { error } = await outcome(() => appDeliver(payload))
        expect(error?.statusCode).toBe(404)
        expect(error?.toJSON()).toEqual(webhookMiss().toJSON())
      }
      expect(inboxJobs(appEnv)).toHaveLength(before)
    })

    it("app mode: the account is matched within the integration, never another integration's binding", async () => {
      // B binds the vendor account id to another integration first, and has this one installed too.
      const b = await createTestTenant(db)
      await install(b.id, 'hooky', 'acct-shared-id')
      await install(b.id, 'zoomy', 'acct-b-own')
      const a = await createTestTenant(db)
      await install(a.id, 'zoomy', 'acct-shared-id')
      await appDeliver({ account_id: 'acct-shared-id' })
      expect(await inboxOf(a.id)).toHaveLength(1)
      expect(await inboxOf(b.id)).toHaveLength(0)
    })

    it("isolation: an endpoint's delivery lands only in its own organisation; another's secret is a miss", async () => {
      const a = await endpointFor('hooky')
      const b = await endpointFor('hooky')
      expect((await deliver(a, { to: 'a' }, { secret: a.secret })).status).toBe(202)
      // B's secret on A's endpoint, and A's on B's: refused.
      await expectMiss(await deliver(a, { to: 'a?' }, { secret: b.secret }))
      await expectMiss(await deliver(b, { to: 'b?' }, { secret: a.secret }))
      expect((await inboxOf(a.tenantId)).map(r => r.payload)).toEqual([{ to: 'a' }])
      expect(await inboxOf(b.tenantId)).toHaveLength(0)
    })

    it("is a miss when the organisation's flag is off, though the signature holds", async () => {
      const endpoint = await endpointFor('hooky')
      const user = await createTestUser(db)
      await setTenantOverride(
        db as never,
        testHost.contracts,
        'integrations' as never,
        endpoint.tenantId,
        false,
        user.id
      )
      await expectMiss(await deliver(endpoint, {}, { secret: endpoint.secret }))
      expect(await inboxOf(endpoint.tenantId)).toHaveLength(0)
    })
  })

  describe('6. the delivery id and the inbox', () => {
    it('a replayed delivery id answers 200 and does nothing', async () => {
      const endpoint = await endpointFor('hooky')
      const before = inboxJobs().length
      const opts = { secret: endpoint.secret, deliveryId: 'msg_replayed' }
      expect((await deliver(endpoint, { n: 1 }, opts)).status).toBe(202)
      const again = await deliver(endpoint, { n: 1 }, opts)
      expect(again.status).toBe(200)
      const rows = await inboxOf(endpoint.tenantId)
      expect(rows.map(r => r.deliveryId)).toEqual(['msg_replayed'])
      expect(inboxJobs()).toHaveLength(before + 1)
    })

    it("uses the declared id, else the body's SHA-256", async () => {
      const endpoint = await endpointFor('graphy')
      const withId = { id: 'graph-77', clientState: endpoint.secret }
      const withoutId = { clientState: endpoint.secret, change: 'x' }
      await deliver(endpoint, withId, { sign: false })
      await deliver(endpoint, withoutId, { sign: false })
      expect((await deliver(endpoint, withoutId, { sign: false })).status).toBe(200)
      const ids = (await inboxOf(endpoint.tenantId)).map(r => r.deliveryId).sort()
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(withoutId)))
      )
      const hex = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
      expect(ids).toEqual(['graph-77', `sha256:${hex}`].sort())
    })

    it('app mode deduplicates per integration', async () => {
      const tenant = await createTestTenant(db)
      await install(tenant.id, 'zoomy', 'acct-dedupe')
      const first = await appDeliver({ account_id: 'acct-dedupe' }, { deliveryId: 'zm-1' })
      const second = await appDeliver({ account_id: 'acct-dedupe' }, { deliveryId: 'zm-1' })
      expect([first, second].map(a => (a as { status: number }).status)).toEqual([202, 200])
      expect(await inboxOf(tenant.id)).toHaveLength(1)
    })

    it('deletes the row again when the job cannot be enqueued, so the retry starts afresh', async () => {
      const tenant = await createTestTenant(db)
      await install(tenant.id, 'zoomy', 'acct-noqueue')
      const broken = {
        send: async () => {
          throw new Error('queue down')
        },
        sendBatch: async () => {
          throw new Error('queue down')
        },
      } as never
      const { error } = await outcome(() =>
        appDeliver({ account_id: 'acct-noqueue' }, { deliveryId: 'zm-q' }, { jobs: broken })
      )
      expect(error).toBeInstanceOf(Error)
      expect(await inboxOf(tenant.id)).toHaveLength(0)
      expect(
        await appDeliver({ account_id: 'acct-noqueue' }, { deliveryId: 'zm-q' })
      ).toMatchObject({ status: 202 })
    })
  })

  describe('the same 404 for every miss', () => {
    it('answers an unknown endpoint, a malformed id, a bad signature, a disabled installation, a disconnected connection, an unknown app and the flag off identically', async () => {
      const endpoint = await endpointFor('hooky')
      const off = await endpointFor('hooky')
      await db
        .update(integrationInstallations)
        .set({ enabled: false })
        .where(
          and(
            eq(integrationInstallations.tenantId, off.tenantId),
            eq(integrationInstallations.id, off.installationId)
          )
        )
      const gone = await endpointFor('hooky')
      await db
        .update(integrationConnections)
        .set({ state: 'disconnected' })
        .where(
          and(
            eq(integrationConnections.tenantId, gone.tenantId),
            eq(integrationConnections.id, gone.connectionId)
          )
        )
      const dark = createTestEnv({ OAUTH_ENCRYPTION_KEY: KEY, FEATURES_DISABLED: 'integrations' })
      const misses = [
        await deliver({ id: crypto.randomUUID() }, {}, { secret: endpoint.secret }),
        await deliver({ id: 'not-a-uuid' }, {}, { secret: endpoint.secret }),
        await deliver(endpoint, {}, { secret: newStandardWebhookSecret() }),
        await deliver(off, {}, { secret: off.secret }),
        await deliver(gone, {}, { secret: gone.secret }),
        // An app-mode integration whose operator secret is not configured, and one not declared.
        await deliverWebhook({ integrationId: 'zoomy' }, {}, { env, secret: ZOOMY_SECRET }),
        await deliverWebhook({ integrationId: 'nobody' }, {}, { env, secret: ZOOMY_SECRET }),
        // An endpoint-mode integration's id on the app route.
        await deliverWebhook({ integrationId: 'hooky' }, {}, { env, secret: endpoint.secret }),
        // The deployment does not ship integrations at all.
        await deliverWebhook(
          { endpointId: endpoint.id },
          {},
          { env: dark, secret: endpoint.secret }
        ),
      ]
      for (const res of misses) await expectMiss(res)
      for (const t of [endpoint, off, gone]) expect(await inboxOf(t.tenantId)).toHaveLength(0)
    })
  })
})
