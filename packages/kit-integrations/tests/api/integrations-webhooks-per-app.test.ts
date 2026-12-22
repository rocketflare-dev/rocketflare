// @vitest-isolate
// Mocks the plugin barrels to install the per-app vendor fixture, so this file needs its own module registry.
/**
 * Inbound webhooks in `app` mode, through the real public route `/api/hooks/integrations/a/:id`,
 * with a generic per-app vendor (`@rocketflare/kit-testkit/fixtures/per-app-vendor`): one URL for the
 * whole integration, one operator secret, a URL-validation handshake, a signed-timestamp header, the
 * account id in the payload.
 *
 * - the handshake answers before any organisation is known, and stores nothing;
 * - a signed delivery for account X lands in the organisation whose installation has
 *   `external_tenant_id = X`, and becomes one event and one run there, in no other organisation;
 * - an unknown account and a bad signature are the same 404 as every other miss;
 * - a replayed delivery does nothing.
 */
import { loadConfig } from '@kit-app/config'
import {
  agentRuns,
  integrationInbox,
  integrationInstallations,
  pluginEvents,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  PERAPP_AGENT,
  PERAPP_EVENT,
  PERAPP_ID,
  PERAPP_SECRET_KEY,
  perAppValidationAnswer,
  signPerAppDelivery,
} from '@rocketflare/kit-testkit/fixtures/per-app-vendor'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { deliverWebhook } from '@rocketflare/kit-testkit/integrations'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { webhookMiss } from '../../src/webhooks-receive'
import { KEY } from './integrations-fixture'

vi.mock('@kit-app/shared/plugins', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/per-app-vendor')).withPerAppShared(
    await importOriginal()
  )
)
vi.mock('@kit-app/plugins/server', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/per-app-vendor')).withPerAppServer(
    await importOriginal()
  )
)

const db = setupTestDatabase()
const APP_SECRET = 'perapp-operator-secret-0123456789abcdef'
const env = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: KEY,
  [PERAPP_SECRET_KEY]: APP_SECRET,
})

// ---- helpers --------------------------------------------------------------------------------------

/** An organisation whose installation of the vendor is bound to the vendor's account `account`. */
async function organisationOf(account: string) {
  const tenant = await createTestTenant(db)
  await db.insert(integrationInstallations).values({
    tenantId: tenant.id,
    integrationId: PERAPP_ID,
    enabled: true,
    externalTenantId: account,
    policy: { allowUserConnections: false, extraScopes: [] },
  })
  return tenant
}

/** The vendor's event for `account`, signed as the vendor signs it unless told otherwise. */
function send(
  payload: Record<string, unknown>,
  options: { secret?: string; timestamp?: Date; sign?: boolean } = {}
) {
  return deliverWebhook({ integrationId: PERAPP_ID }, payload, {
    env,
    sign:
      options.sign === false
        ? false
        : rawBody => signPerAppDelivery(options.secret ?? APP_SECRET, rawBody, options.timestamp),
  })
}

const changed = (account: string, id: string, thing = 'thing-1') => ({
  event: 'thing.changed',
  event_id: id,
  account_id: account,
  payload: { object: { id: thing } },
})

const inboxOf = (tenantId: string) =>
  db.select().from(integrationInbox).where(eq(integrationInbox.tenantId, tenantId))
const eventsOf = (tenantId: string) =>
  db
    .select()
    .from(pluginEvents)
    .where(and(eq(pluginEvents.tenantId, tenantId), eq(pluginEvents.source, PERAPP_ID)))
const runsOf = (tenantId: string) =>
  db.select().from(agentRuns).where(eq(agentRuns.tenantId, tenantId))

const typeOf = (m: { body: unknown }) => (m.body as { type: string }).type

/** The queue's messages of `type`, as consumer messages; they are taken off the queue. */
function drain(on: TestEnv, type: string) {
  const queue = stubs(on).queue
  const all = queue.messages.map(m => ({
    id: crypto.randomUUID(),
    body: m.body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }))
  queue.clear()
  for (const kept of all.filter(m => typeOf(m) !== type)) {
    void (on.JOBS_QUEUE as unknown as { send(body: unknown): Promise<void> }).send(kept.body)
  }
  return all.filter(m => typeOf(m) === type)
}

async function consume(on: TestEnv, messages: ReturnType<typeof drain>) {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages, ackAll: vi.fn(), retryAll: vi.fn() } as never,
    {
      env: on,
      config: loadConfig(on),
      platform: testPlatform(on),
      logger: log as never,
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    }
  )
}

/** The inbox job, then the deliveries of what it emitted (the triggers start the runs). */
async function settle() {
  await consume(env, drain(env, 'integrations.inbox'))
  await consume(env, drain(env, 'event.deliver'))
}

const MISS = JSON.stringify(webhookMiss().toJSON())
async function expectMiss(res: Response) {
  expect(res.status).toBe(404)
  expect(await res.text()).toBe(MISS)
}

// ---- the tests ------------------------------------------------------------------------------------

describe('a per-app vendor: one URL for the integration, routed by account', () => {
  it('R6: the URL validation is answered with the operator secret before any organisation is known, and stores nothing', async () => {
    // No installation exists at all: the vendor validates the URL when the operator registers it.
    const body = { event: 'endpoint.url_validation', payload: { plainToken: 'tok-123' } }
    const res = await deliverWebhook({ integrationId: PERAPP_ID }, body, { env, sign: false })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toEqual(await perAppValidationAnswer(APP_SECRET, 'tok-123'))
    const rows = await db.select().from(integrationInbox)
    expect(rows.filter(r => r.integrationId === PERAPP_ID)).toHaveLength(0)
    expect(drain(env, 'integrations.inbox')).toHaveLength(0)
  })

  it('R6: a signed delivery for account X lands in the organisation bound to X, as one event and one run', async () => {
    const x = await organisationOf('acct-x')
    const y = await organisationOf('acct-y')
    const res = await send(changed('acct-x', 'evt-x-1', 'thing-42'))
    expect(res.status).toBe(202)
    await settle()

    const [row] = await inboxOf(x.id)
    const events = await eventsOf(x.id)
    const runs = await runsOf(x.id)
    expect(row).toMatchObject({
      integrationId: PERAPP_ID,
      endpointId: null,
      status: 'processed',
      eventIds: [events[0]?.id],
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      name: PERAPP_EVENT,
      payload: { accountId: 'acct-x', thingId: 'thing-42', inboxId: row?.id },
    })
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ agentKey: PERAPP_AGENT, triggerEventId: events[0]?.id })
    // The other account's organisation saw nothing.
    expect(await inboxOf(y.id)).toHaveLength(0)
    expect(await eventsOf(y.id)).toHaveLength(0)
    expect(await runsOf(y.id)).toHaveLength(0)
  })

  it('R6: an account no organisation is bound to is the same 404, and stores nothing', async () => {
    const org = await organisationOf('acct-known')
    await expectMiss(await send(changed('acct-nobody', 'evt-unknown')))
    expect(await inboxOf(org.id)).toHaveLength(0)
    expect(drain(env, 'integrations.inbox')).toHaveLength(0)
  })

  it('R6: a bad signature, a wrong secret and a stale timestamp are the same 404, and store nothing', async () => {
    const org = await organisationOf('acct-sig')
    const payload = changed('acct-sig', 'evt-sig')
    await expectMiss(await send(payload, { sign: false }))
    await expectMiss(await send(payload, { secret: 'not-the-operator-secret' }))
    await expectMiss(await send(payload, { timestamp: new Date(Date.now() - 3_600_000) }))
    expect(await inboxOf(org.id)).toHaveLength(0)
    expect(drain(env, 'integrations.inbox')).toHaveLength(0)
  })

  it('R6: a replayed delivery answers 200 and does nothing more', async () => {
    const org = await organisationOf('acct-replay')
    const payload = changed('acct-replay', 'evt-replay')
    expect((await send(payload)).status).toBe(202)
    expect((await send(payload)).status).toBe(200)
    expect((await send(payload)).status).toBe(200)
    expect(await inboxOf(org.id)).toHaveLength(1)
    await settle()
    expect(await eventsOf(org.id)).toHaveLength(1)
    expect(await runsOf(org.id)).toHaveLength(1)
  })
})
