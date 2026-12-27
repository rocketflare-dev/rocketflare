// @vitest-isolate
// Installs a fixture integration on the host's units (`withServerPlugins`) so the receiving route's
// registry sees it, which needs a module registry of its own.
/**
 * An endpoint's life with the vendor (`src/webhook-subscriptions.ts`) and the admin's care of it
 * (`src/webhook-endpoints.ts`), against `fakeVendor`:
 *
 * - the endpoint is made when a connection connects, and `subscribe` is given the URL and the secret;
 * - a failed subscribe leaves the connection connected and `degraded`, with plain words, and Test
 *   retries it (a working probe does not clear it);
 * - the hourly task renews ahead of the expiry, a failed renewal is `degraded`, and renewal is
 *   single-flight per endpoint and never touches another organisation's;
 * - disconnect and remove unsubscribe first, with the credential still there, and a failure never
 *   blocks them;
 * - rotation: both secrets verify until the cut-over (T2's receive path), then only the new one; the
 *   audit row is written; the secret is shown once and only when a person must paste it; a member may
 *   not rotate; another organisation's endpoint is a 404.
 *
 * - R1: foundational capabilities that make building integrations fast, secure, simple to maintain.
 * - R2: they need to be manageable.
 */
import {
  activityEvents,
  integrationConnections,
  integrationWebhookEndpoints,
} from '@kit-app/db/schema'
import { openSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { connectApiKeyAs } from '../../src/connect'
import { disconnectConnectionAs, removeConnectionAs } from '../../src/connections'
import {
  apiKeyAuth,
  defineIntegration,
  defineWebhooks,
  type IntegrationClient,
} from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { webhookSecretAad } from '../../src/internal/credentials'
import { startConnectionAs, testConnectionAs } from '../../src/management'
import type { IntegrationUnit } from '../../src/registry'
import { signStandardWebhook } from '../../src/standard-webhooks'
import { listEndpointsAs, rotateEndpointSecretAs } from '../../src/webhook-endpoints'
import {
  ENDPOINT_CLAIM_MS,
  endpointOf,
  reconcileSubscription,
  renewalDue,
  renewDueSubscriptions,
  scheduledParty,
} from '../../src/webhook-subscriptions'
import { receiveWebhook } from '../../src/webhooks-receive'
import { KEY } from './integrations-fixture'
import { fakeVendor, json } from './integrations-vendor'
import { scopeIn, world } from './integrations-world'

const HOUR = 3_600_000
const DAY = 24 * HOUR

const events = { changed: z.object({ id: z.string() }) }

/** What the fixture vendor does next, and what it was asked. */
const vendorBehaviour = {
  subscribeFails: false,
  renewFails: false,
  unsubscribeFails: false,
  lifeMs: 3 * DAY,
  /** When set, `renew` waits for it (a slow vendor), so a second caller finds the claim held. */
  gate: null as Promise<void> | null,
  calls: [] as {
    op: 'subscribe' | 'renew' | 'unsubscribe'
    url?: string
    secret?: string
    subscriptionId?: string
    authorization: string | null
  }[],
  issued: 0,
}

async function viaVendor(
  client: IntegrationClient,
  op: 'subscribe' | 'renew' | 'unsubscribe',
  fields: { url?: string; secret?: string; subscriptionId?: string },
  fails: boolean
) {
  const res = await client.fetch(`https://api.subby.example.com/${op}`, { method: 'POST' })
  const authorization = lastAuthorization
  vendorBehaviour.calls.push({ op, ...fields, authorization })
  if (fails || !res.ok) throw new Error('the vendor refused sk-secret-vendor-text')
}

let lastAuthorization: string | null = null

const expiry = () => new Date(Date.now() + vendorBehaviour.lifeMs)

/** Endpoint mode, a vendor that subscribes by API and expires: the secret reaches it through `subscribe`. */
const subby = defineIntegration({
  id: 'subby',
  title: 'Subby',
  description: 'A vendor with expiring webhook subscriptions.',
  hosts: ['api.subby.example.com'],
  auth: [
    apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
  ],
  ownership: 'org',
  events,
  health: async () => ({ ok: true }),
  webhooks: defineWebhooks(events, {
    mode: 'endpoint',
    toEvents: () => [],
    subscribe: async ctx => {
      await viaVendor(
        ctx.client,
        'subscribe',
        { url: ctx.url, secret: ctx.secret },
        vendorBehaviour.subscribeFails
      )
      return { subscriptionId: `sub-${++vendorBehaviour.issued}`, expiresAt: expiry() }
    },
    renew: async ctx => {
      if (vendorBehaviour.gate) await vendorBehaviour.gate
      await viaVendor(
        ctx.client,
        'renew',
        { url: ctx.url, secret: ctx.secret, subscriptionId: ctx.subscriptionId },
        vendorBehaviour.renewFails
      )
      return { subscriptionId: ctx.subscriptionId, expiresAt: expiry() }
    },
    unsubscribe: async ctx => {
      await viaVendor(
        ctx.client,
        'unsubscribe',
        { subscriptionId: ctx.subscriptionId },
        vendorBehaviour.unsubscribeFails
      )
    },
  }),
})

/** Endpoint mode, no `subscribe`: a person pastes the URL and a secret into the vendor's console. */
const pasty = defineIntegration({
  id: 'pasty',
  title: 'Pasty',
  description: 'A vendor whose console takes a pasted secret.',
  hosts: ['api.pasty.example.com'],
  auth: [
    apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
  ],
  ownership: 'org',
  events,
  webhooks: defineWebhooks(events, { mode: 'endpoint', toEvents: () => [] }),
})

const units = [
  { id: 'fixture-subs', kind: 'plugin', integrations: [subby, pasty] },
] as unknown as readonly IntegrationUnit[]

const db = setupTestDatabase()
withServerPlugins([
  { shared: { id: 'webhook-subscriptions-fixture' }, integrations: [subby, pasty] },
])

const appEnv = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })

// ---- helpers --------------------------------------------------------------------------------------

/** The vendor `fetch`, which records the credential the last call carried. */
function vendor() {
  const fake = fakeVendor(() => json({ ok: true }))
  const wrapped = (async (input: string | URL | Request, init?: RequestInit) => {
    const res = await fake.fetch(input, init)
    lastAuthorization = fake.calls.at(-1)?.headers.get('authorization') ?? null
    return res
  }) as typeof fetch
  return { fetch: wrapped, calls: fake.calls }
}

async function connected(
  w: Awaited<ReturnType<typeof world>>,
  integrationId: 'subby' | 'pasty' = 'subby'
) {
  const pending: Promise<unknown>[] = []
  const scope = {
    ...scopeIn(w, 'admin', pending, { units }),
    client: { fetch: vendor().fetch },
  }
  await updateInstallationAs(scope, integrationId, { enabled: true, policy: {} })
  // As Settings, chat and the CLI do.
  const made = await startConnectionAs(scope, integrationId, {
    method: 'api_key',
    owner: 'org',
    fields: { token: 'k-1' },
  })
  if (made.kind !== 'connected') throw new Error(made.kind)
  await Promise.all(pending.splice(0))
  return { scope, pending, connection: made.connection }
}

const connectionRow = async (w: Awaited<ReturnType<typeof world>>, id: string) => {
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(and(eq(integrationConnections.tenantId, w.tenant.id), eq(integrationConnections.id, id)))
  if (!row) throw new Error('no connection')
  return row
}

const endpointRow = async (tenantId: string, connectionId: string) => {
  const [row] = await db
    .select()
    .from(integrationWebhookEndpoints)
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, tenantId),
        eq(integrationWebhookEndpoints.connectionId, connectionId)
      )
    )
  if (!row) throw new Error('no endpoint')
  return row
}

const cfgOf = (scope: { cfg: unknown }) => scope.cfg as never
const secretOf = async (scope: { cfg: unknown }, row: { id: string; secretEnc: string }) =>
  openSecret(cfgOf(scope), row.secretEnc, { aad: webhookSecretAad(row.id) })

/** The scheduled environment of the hourly task: the unit's system actor, a clock. */
const taskEnv = (
  scope: { cfg: unknown },
  now: () => Date = () => new Date(),
  client?: { fetch: typeof fetch }
) => ({
  db: db as never,
  cfg: cfgOf(scope),
  units,
  actor: systemActor('fixture-subs'),
  now,
  ...(client && { client }),
})

async function deliver(endpointId: string, secret: string, now?: () => Date) {
  const body = JSON.stringify({ n: crypto.randomUUID() })
  const headers = await signStandardWebhook(secret, {
    id: `msg_${crypto.randomUUID()}`,
    body,
    timestamp: now?.(),
  })
  const request = new Request(`https://app.example.com/api/hooks/integrations/e/${endpointId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  })
  const platform = testPlatform(appEnv)
  try {
    const answer = await receiveWebhook(
      {
        db: db as never,
        cfg: testHost.config(appEnv) as never,
        host: testHost,
        limiter: null,
        jobs: platform.jobs,
        logger: { info: () => {}, warn: () => {} },
        ...(now && { now }),
      },
      { mode: 'endpoint', id: endpointId },
      { request, ip: '198.51.100.9' }
    )
    return answer.status
  } catch (error) {
    return (error as { statusCode: number }).statusCode
  }
}

const rotatedAudit = (tenantId: string) =>
  db
    .select()
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.tenantId, tenantId),
        eq(activityEvents.type, 'integration.webhook_secret_rotated')
      )
    )

beforeEach(() => {
  Object.assign(vendorBehaviour, {
    subscribeFails: false,
    renewFails: false,
    unsubscribeFails: false,
    lifeMs: 3 * DAY,
    gate: null,
    calls: [],
    issued: 0,
  })
})

// ---- the tests ------------------------------------------------------------------------------------

describe('an endpoint is made when a connection connects', () => {
  it('R1: a declaration of only subscribe, renew and unsubscribe gets its endpoint, sealed secret and subscription from the kit', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const row = await endpointRow(w.tenant.id, connection.id)
    expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    // Sealed: the column is not the secret, and it opens only with the row's own binding.
    const secret = await secretOf(scope, row)
    expect(secret).toMatch(/^whsec_/)
    expect(row.secretEnc).not.toContain(secret)
    await expect(
      openSecret(cfgOf(scope), row.secretEnc, { aad: webhookSecretAad(crypto.randomUUID()) })
    ).rejects.toThrow()
    // subscribe was handed the URL and the same secret, with the connection's credential.
    expect(vendorBehaviour.calls).toHaveLength(1)
    expect(vendorBehaviour.calls[0]).toMatchObject({
      op: 'subscribe',
      url: `${(scope.cfg as { APP_URL: string }).APP_URL.replace(/\/$/, '')}/api/hooks/integrations/e/${row.id}`,
      secret,
      authorization: 'Bearer k-1',
    })
    expect(row.subscriptionId).toBe('sub-1')
    expect(row.subscriptionExpiresAt).not.toBeNull()
    expect((await connectionRow(w, connection.id)).state).toBe('healthy')
  })

  it('an integration with no subscribe gets an endpoint and no vendor call', async () => {
    const w = await world(db)
    const { connection } = await connected(w, 'pasty')
    const row = await endpointRow(w.tenant.id, connection.id)
    expect(row.subscriptionId).toBeNull()
    expect(vendorBehaviour.calls).toHaveLength(0)
  })

  it('a connection never has two endpoints', async () => {
    const w = await world(db)
    const { connection } = await connected(w)
    const dupe = db.insert(integrationWebhookEndpoints).values({
      tenantId: w.tenant.id,
      integrationId: 'subby',
      connectionId: connection.id,
      secretEnc: 'v1.x',
    })
    await expect(dupe).rejects.toThrow()
  })

  it('a reconnect keeps the endpoint and does not subscribe twice', async () => {
    const w = await world(db)
    const { scope, pending, connection } = await connected(w)
    const before = await endpointRow(w.tenant.id, connection.id)
    await connectApiKeyAs(scope, {
      integrationId: 'subby',
      owner: 'org',
      fields: { token: 'k-2' },
      reconnectId: connection.id,
    })
    await Promise.all(pending.splice(0))
    const after = await endpointRow(w.tenant.id, connection.id)
    expect(after.id).toBe(before.id)
    expect(vendorBehaviour.calls.filter(c => c.op === 'subscribe')).toHaveLength(1)
  })
})

describe('a failed subscribe', () => {
  it('leaves the connection connected and degraded with plain words, and Test retries it', async () => {
    const w = await world(db)
    vendorBehaviour.subscribeFails = true
    const { scope, pending, connection } = await connected(w)
    const failed = await connectionRow(w, connection.id)
    expect(failed.state).toBe('degraded')
    expect(failed.lastProblem?.message).toBe(
      'Subby is not sending updates yet. Test the connection to try again.'
    )
    // Still has its credential and its endpoint: the connection stands.
    expect((await endpointRow(w.tenant.id, connection.id)).subscriptionId).toBeNull()

    // Test while the vendor still refuses: the probe is fine, the problem stays.
    const still = await testConnectionAs(scope, connection.id)
    expect(still.state).toBe('degraded')
    expect(still.problem?.message).toContain('not sending updates')

    vendorBehaviour.subscribeFails = false
    const fixed = await testConnectionAs(scope, connection.id)
    await Promise.all(pending.splice(0))
    expect(fixed.state).toBe('healthy')
    expect(fixed.problem).toBeNull()
    expect((await endpointRow(w.tenant.id, connection.id)).subscriptionId).toBe('sub-1')
  })

  it('never logs or stores what the vendor said', async () => {
    const w = await world(db)
    vendorBehaviour.subscribeFails = true
    const logged: string[] = []
    const pending: Promise<unknown>[] = []
    const scope = {
      ...scopeIn(w, 'admin', pending, { units }),
      client: { fetch: vendor().fetch },
      logger: { warn: (...args: unknown[]) => void logged.push(JSON.stringify(args)) },
    }
    await updateInstallationAs(scope, 'subby', { enabled: true, policy: {} })
    const made = await connectApiKeyAs(scope, {
      integrationId: 'subby',
      owner: 'org',
      fields: { token: 'k-1' },
    })
    await Promise.all(pending.splice(0))
    expect(logged.join()).toContain('did not take the webhook subscription')
    expect(logged.join()).not.toContain('sk-secret-vendor-text')
    expect(JSON.stringify((await connectionRow(w, made.id)).lastProblem)).not.toContain(
      'sk-secret-vendor-text'
    )
  })

  it('the hourly task tries a missing subscription again and clears the problem', async () => {
    const w = await world(db)
    vendorBehaviour.subscribeFails = true
    const { scope, connection } = await connected(w)
    vendorBehaviour.subscribeFails = false
    const report = await renewDueSubscriptions(
      taskEnv(scope, undefined, { fetch: vendor().fetch }),
      w.tenant.id
    )
    expect(report).toMatchObject({ checked: 1, renewed: 1, failed: 0 })
    expect((await connectionRow(w, connection.id)).state).toBe('healthy')
  })
})

describe('renewal', () => {
  it('is due inside the last quarter of the life or the last 24 hours, whichever comes first', () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const at = (ms: number) => new Date(start.getTime() + ms)
    // A 3-day life: the last day is the earlier of the two.
    const three = { subscriptionStartedAt: start, subscriptionExpiresAt: at(3 * DAY) }
    expect(renewalDue(three, at(1.9 * DAY))).toBe(false)
    expect(renewalDue(three, at(2.1 * DAY))).toBe(true)
    // A 30-day life: the last quarter (7.5 days) is the earlier.
    const month = { subscriptionStartedAt: start, subscriptionExpiresAt: at(30 * DAY) }
    expect(renewalDue(month, at(22 * DAY))).toBe(false)
    expect(renewalDue(month, at(23 * DAY))).toBe(true)
    expect(renewalDue({ subscriptionStartedAt: null, subscriptionExpiresAt: null }, at(0))).toBe(
      false
    )
  })

  it('renews before the expiry, not earlier, and stores the new expiry', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const before = await endpointRow(w.tenant.id, connection.id)
    const client = { fetch: vendor().fetch }

    const early = await renewDueSubscriptions(
      taskEnv(scope, () => new Date(Date.now() + 1 * DAY), client),
      w.tenant.id
    )
    expect(early.renewed).toBe(0)
    expect(vendorBehaviour.calls.filter(c => c.op === 'renew')).toHaveLength(0)

    vendorBehaviour.lifeMs = 3 * DAY
    const late = new Date(Date.now() + 2.5 * DAY)
    const report = await renewDueSubscriptions(
      taskEnv(scope, () => late, client),
      w.tenant.id
    )
    expect(report).toMatchObject({ checked: 1, renewed: 1, failed: 0 })
    const renew = vendorBehaviour.calls.filter(c => c.op === 'renew')
    expect(renew).toHaveLength(1)
    expect(renew[0]).toMatchObject({
      subscriptionId: 'sub-1',
      secret: await secretOf(scope, before),
    })
    const after = await endpointRow(w.tenant.id, connection.id)
    expect(after.subscriptionExpiresAt?.getTime()).toBeGreaterThan(
      before.subscriptionExpiresAt?.getTime() ?? 0
    )
    expect(after.claimedBy).toBeNull()
  })

  it('a failed renewal marks the connection degraded with plain words, and the next good one clears it', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const client = { fetch: vendor().fetch }
    const late = () => new Date(Date.now() + 2.5 * DAY)
    vendorBehaviour.renewFails = true
    const report = await renewDueSubscriptions(taskEnv(scope, late, client), w.tenant.id)
    expect(report).toMatchObject({ renewed: 0, failed: 1 })
    const row = await connectionRow(w, connection.id)
    expect(row.state).toBe('degraded')
    expect(row.lastProblem?.message).toBe(
      'Subby may stop sending updates soon. Test the connection to try again.'
    )
    vendorBehaviour.renewFails = false
    await renewDueSubscriptions(taskEnv(scope, late, client), w.tenant.id)
    expect((await connectionRow(w, connection.id)).state).toBe('healthy')
  })

  it('is single-flight per endpoint: a second caller finds the claim held and calls nothing', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const row = await connectionRow(w, connection.id)
    const env = taskEnv(scope, () => new Date(Date.now() + 2.5 * DAY), { fetch: vendor().fetch })
    const party = scheduledParty(env.actor, { unit: 'fixture-subs' } as never)
    let open!: () => void
    vendorBehaviour.gate = new Promise<void>(resolve => {
      open = resolve
    })
    const first = reconcileSubscription(env, row, party)
    // Wait until the first holds its claim.
    for (let i = 0; i < 100; i++) {
      if ((await endpointRow(w.tenant.id, connection.id)).claimedBy) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect((await endpointRow(w.tenant.id, connection.id)).claimedBy).not.toBeNull()
    expect(await reconcileSubscription(env, row, party)).toBe('busy')
    open()
    expect(await first).toBe('ok')
    expect(vendorBehaviour.calls.filter(c => c.op === 'renew')).toHaveLength(1)
    expect((await endpointRow(w.tenant.id, connection.id)).claimedBy).toBeNull()
  })

  it('takes over a claim whose holder died', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    await db
      .update(integrationWebhookEndpoints)
      .set({ claimedBy: 'dead-holder', claimExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(integrationWebhookEndpoints.connectionId, connection.id))
    const env = taskEnv(scope, () => new Date(Date.now() + 2.5 * DAY), { fetch: vendor().fetch })
    expect(
      await reconcileSubscription(
        env,
        await connectionRow(w, connection.id),
        scheduledParty(env.actor, { unit: 'x' } as never)
      )
    ).toBe('ok')
    expect(ENDPOINT_CLAIM_MS).toBeGreaterThan(0)
  })

  it("another organisation's endpoints are untouched", async () => {
    const a = await world(db)
    const b = await world(db)
    const ca = await connected(a)
    const cb = await connected(b)
    const bBefore = await endpointRow(b.tenant.id, cb.connection.id)
    const late = () => new Date(Date.now() + 2.5 * DAY)
    vendorBehaviour.calls.length = 0
    const report = await renewDueSubscriptions(
      taskEnv(ca.scope, late, { fetch: vendor().fetch }),
      a.tenant.id
    )
    expect(report.renewed).toBe(1)
    expect(vendorBehaviour.calls.filter(c => c.op === 'renew')).toHaveLength(1)
    const bAfter = await endpointRow(b.tenant.id, cb.connection.id)
    expect(bAfter.subscriptionExpiresAt?.getTime()).toBe(bBefore.subscriptionExpiresAt?.getTime())
    expect(bAfter.claimedBy).toBeNull()
  })
})

describe('unsubscribe on disconnect and remove', () => {
  it('disconnect unsubscribes first, with the credential still there', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    vendorBehaviour.calls.length = 0
    const done = await disconnectConnectionAs(scope, connection.id)
    expect(done.state).toBe('disconnected')
    expect(vendorBehaviour.calls).toEqual([
      { op: 'unsubscribe', subscriptionId: 'sub-1', authorization: 'Bearer k-1' },
    ])
    const row = await endpointRow(w.tenant.id, connection.id)
    expect(row.subscriptionId).toBeNull()
    expect(row.subscriptionExpiresAt).toBeNull()
  })

  it('remove unsubscribes, and the endpoint goes with the connection', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    vendorBehaviour.calls.length = 0
    await removeConnectionAs(scope, connection.id)
    expect(vendorBehaviour.calls.map(c => c.op)).toEqual(['unsubscribe'])
    expect(await endpointOf(db as never, { tenantId: w.tenant.id, id: connection.id })).toBeNull()
    const left = await db
      .select()
      .from(integrationWebhookEndpoints)
      .where(eq(integrationWebhookEndpoints.tenantId, w.tenant.id))
    expect(left).toHaveLength(0)
  })

  it('a vendor that refuses never blocks disconnect or remove', async () => {
    const w = await world(db)
    const one = await connected(w)
    vendorBehaviour.unsubscribeFails = true
    const done = await disconnectConnectionAs(one.scope, one.connection.id)
    expect(done.state).toBe('disconnected')
    expect((await endpointRow(w.tenant.id, one.connection.id)).subscriptionId).toBeNull()
    const other = await world(db)
    const two = await connected(other)
    await removeConnectionAs(two.scope, two.connection.id)
    const gone = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, other.tenant.id))
    expect(gone).toHaveLength(0)
    expect(vendorBehaviour.calls.filter(c => c.op === 'unsubscribe')).toHaveLength(2)
  })
})

describe('rotating an endpoint secret', () => {
  it('R2: an admin lists the endpoint without its secret, rotates it, and the audit row names them; a member may do neither', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const row = await endpointRow(w.tenant.id, connection.id)
    const listed = await listEndpointsAs(scope, { connectionId: connection.id })
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0]).toMatchObject({ id: row.id, subscriptionId: 'sub-1' })
    expect(JSON.stringify(listed)).not.toContain(await secretOf(scope, row))
    expect(JSON.stringify(listed)).not.toContain('secret_enc')

    const memberScope = { ...scopeIn(w, 'member', [], { units }), client: scope.client }
    expect((await listEndpointsAs(memberScope, { connectionId: connection.id })).items).toEqual([])
    await expect(
      rotateEndpointSecretAs(memberScope, row.id, { overlapMinutes: 60 })
    ).rejects.toMatchObject({
      statusCode: 403,
    })
    expect((await endpointRow(w.tenant.id, connection.id)).secretEnc).toBe(row.secretEnc)
    expect(await rotatedAudit(w.tenant.id)).toHaveLength(0)

    const answer = await rotateEndpointSecretAs(scope, row.id, { overlapMinutes: 60 })
    expect(answer.endpoint.rotatedAt).not.toBeNull()
    expect(answer.endpoint.previousSecretValidUntil).not.toBeNull()
    const audit = await rotatedAudit(w.tenant.id)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      userId: w.people.admin.id,
      subjectType: 'Integration',
      subjectId: 'subby',
    })
    expect(audit[0]?.metadata).toMatchObject({ endpointId: row.id, connectionId: connection.id })
    expect(JSON.stringify(audit[0]?.metadata)).not.toContain('whsec_')
  })

  it('both secrets verify until the cut-over, then only the new one', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const row = await endpointRow(w.tenant.id, connection.id)
    const oldSecret = await secretOf(scope, row)
    await rotateEndpointSecretAs(scope, row.id, { overlapMinutes: 60 })
    const rotated = await endpointRow(w.tenant.id, connection.id)
    const newSecret = await secretOf(scope, rotated)
    expect(newSecret).not.toBe(oldSecret)

    // The vendor was told the new secret.
    const told = vendorBehaviour.calls.filter(c => c.op === 'renew').at(-1)
    expect(told?.secret).toBe(newSecret)

    expect(await deliver(row.id, oldSecret)).toBe(202)
    expect(await deliver(row.id, newSecret)).toBe(202)
    const afterCutOver = () => new Date(Date.now() + 2 * HOUR)
    expect(await deliver(row.id, oldSecret, afterCutOver)).toBe(404)
    expect(await deliver(row.id, newSecret, afterCutOver)).toBe(202)
  })

  it('shows no secret for an integration that subscribes through the vendor', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const row = await endpointRow(w.tenant.id, connection.id)
    const answer = await rotateEndpointSecretAs(scope, row.id)
    expect(answer.secret).toBeNull()
    expect(JSON.stringify(answer)).not.toContain('whsec_')
  })

  it('shows the secret once for an integration a person must paste it into, with no overlap on the first', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w, 'pasty')
    const row = await endpointRow(w.tenant.id, connection.id)
    const first = await rotateEndpointSecretAs(scope, row.id, { overlapMinutes: 60 })
    expect(first.secret).toMatch(/^whsec_/)
    // Nobody ever saw the secret made at connect, so nothing overlaps.
    expect(first.endpoint.previousSecretValidUntil).toBeNull()
    expect(await deliver(row.id, await secretOf(scope, row))).toBe(404)
    expect(await deliver(row.id, first.secret as string)).toBe(202)
    // The list never repeats it.
    expect(
      JSON.stringify(await listEndpointsAs(scope, { connectionId: connection.id }))
    ).not.toContain(first.secret as string)
    // The second rotation overlaps: the first shown secret was in the vendor's hands.
    const second = await rotateEndpointSecretAs(scope, row.id, { overlapMinutes: 60 })
    expect(second.endpoint.previousSecretValidUntil).not.toBeNull()
    expect(await deliver(row.id, first.secret as string)).toBe(202)
    expect(vendorBehaviour.calls).toHaveLength(0)
  })

  it('undoes the rotation when the vendor will not take the new secret', async () => {
    const w = await world(db)
    const { scope, connection } = await connected(w)
    const row = await endpointRow(w.tenant.id, connection.id)
    vendorBehaviour.renewFails = true
    await expect(
      rotateEndpointSecretAs(scope, row.id, { overlapMinutes: 60 })
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'vendor_unavailable',
    })
    const after = await endpointRow(w.tenant.id, connection.id)
    expect(after.secretEnc).toBe(row.secretEnc)
    expect(after.previousSecretEnc).toBeNull()
    expect(after.claimedBy).toBeNull()
    expect(await rotatedAudit(w.tenant.id)).toHaveLength(0)
  })

  it("another organisation's endpoint is a 404 to rotate and invisible in a list", async () => {
    const a = await world(db)
    const b = await world(db)
    const ca = await connected(a)
    const cb = await connected(b)
    const rowA = await endpointRow(a.tenant.id, ca.connection.id)
    await expect(rotateEndpointSecretAs(cb.scope, rowA.id)).rejects.toMatchObject({
      statusCode: 404,
    })
    expect((await endpointRow(a.tenant.id, ca.connection.id)).secretEnc).toBe(rowA.secretEnc)
    expect(await rotatedAudit(a.tenant.id)).toHaveLength(0)
    expect(await rotatedAudit(b.tenant.id)).toHaveLength(0)
    const listed = await listEndpointsAs(cb.scope, { integrationId: 'subby' })
    expect(listed.items.map(i => i.id)).toEqual([
      (await endpointRow(b.tenant.id, cb.connection.id)).id,
    ])
  })
})
