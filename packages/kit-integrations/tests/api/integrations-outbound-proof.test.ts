// @vitest-isolate
// Mocks the plugin barrels to install the outbound-vendor fixture, so this file needs its own module registry.
/**
 * The proof of outbound webhooks, end to end with a fixture integration
 * (`@rocketflare/kit-testkit/fixtures/outbound-vendor`) that is not a plugin's or an example's: the
 * kit's own event is emitted, its delivery fires, the `integrations.outbound` job runs, and the
 * request reaches the address the admin entered, signed with Standard Webhooks.
 *
 * - R1: foundational capabilities that make building integrations fast, secure, simple to maintain
 *   and operate: one declaration, a signed request to the entered address, a delivery row that says
 *   what happened, and a body that holds nothing the event did not.
 * - R4: it flows through to the same place, so integration events interweave with the broader
 *   workflow context: the request, the delivery row and the other subscribers of the event are all
 *   the one event.
 */
import {
  integrationConnections,
  integrationDeliveries,
  integrationInstallations,
  integrationOutboundState,
  pluginEvents,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { emitKitEvent } from '@rocketflare/kit-core/events/internal/emit'
import { verifyStandardWebhook } from '@rocketflare/kit-core/identity/idp/internal/standard-webhooks'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  OUTBOUND_VENDOR_EVENT,
  OUTBOUND_VENDOR_ID,
  OUTBOUND_VENDOR_KEY,
  OUTBOUND_VENDOR_SECRET,
} from '@rocketflare/kit-testkit/fixtures/outbound-vendor'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { deliverEvents, runQueuedJobs } from '@rocketflare/kit-testkit/integration'
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KEY } from './integrations-fixture'

vi.mock('@kit-app/shared/plugins', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/outbound-vendor')).withOutboundVendorShared(
    await importOriginal()
  )
)
vi.mock('@kit-app/plugins/server', async importOriginal =>
  (await import('@rocketflare/kit-testkit/fixtures/outbound-vendor')).withOutboundVendorServer(
    await importOriginal()
  )
)

const db = setupTestDatabase()
const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
const platform = () => testPlatform(env)

const HOST = 'hooks.customer.example.com'
const PATH = '/in/abc123'
const QUERY = '?token=query-token-7f3a'
const ADDRESS = `https://${HOST}${PATH}${QUERY}`

const vendor = fakeVendor({ hosts: [HOST], routes: { [PATH]: { ok: true } } })

beforeEach(() => {
  vendor.reset()
  vendor.install()
  stubs(env).queue.clear()
})

/** An organisation that entered `ADDRESS`, connected the vendor and turned the webhook on. */
async function organisation() {
  const tenant = await createTestTenant(db)
  const [installation] = await db
    .insert(integrationInstallations)
    .values({
      tenantId: tenant.id,
      integrationId: OUTBOUND_VENDOR_ID,
      enabled: true,
      baseUrl: ADDRESS,
      policy: { allowUserConnections: false, extraScopes: [] },
    })
    .returning()
  await db.insert(integrationConnections).values({
    tenantId: tenant.id,
    installationId: installation?.id ?? '',
    integrationId: OUTBOUND_VENDOR_ID,
    ownerType: 'org',
    label: 'outbound vendor (test)',
  })
  await db.insert(integrationOutboundState).values({
    tenantId: tenant.id,
    integrationId: OUTBOUND_VENDOR_ID,
    key: OUTBOUND_VENDOR_KEY,
    enabled: true,
  })
  return tenant
}

/** The kit's own event: only the kit emits it, so the test does what the run's settle does. */
const settleRun = (tenantId: string, runId: string) =>
  emitKitEvent(
    db as never,
    platform().jobs,
    kit.units as never,
    {
      name: OUTBOUND_VENDOR_EVENT,
      tenantId,
      payload: {
        runId,
        agentKey: 'core.fixture',
        domain: 'core',
        status: 'succeeded',
        requestedByUserId: null,
        subject: null,
        parentRunId: null,
        trigger: null,
        depth: 0,
      },
      idempotencyKey: `run:${runId}`,
    },
    () => true
  )

describe('an event leaves the app as a signed request', () => {
  it('R1: reaches the address the admin entered, path and query kept, with valid Standard Webhooks headers', async () => {
    const tenant = await organisation()
    const emitted = await settleRun(tenant.id, crypto.randomUUID())
    expect(emitted).not.toBeNull()
    await deliverEvents(env, db)
    const ran = await runQueuedJobs(env, db, 'integrations.outbound')
    expect(ran.map(r => r.outcome)).toEqual(['ack'])

    expect(vendor.calls).toHaveLength(1)
    const [call] = vendor.calls
    expect(call?.method).toBe('POST')
    expect(call?.url.host).toBe(HOST)
    expect(call?.url.pathname).toBe(PATH)
    expect(call?.url.search).toBe(QUERY)

    const body = String(call?.body ?? '')
    const verified = await verifyStandardWebhook(
      OUTBOUND_VENDOR_SECRET,
      {
        id: call?.headers.get('webhook-id') ?? '',
        timestamp: call?.headers.get('webhook-timestamp') ?? '',
        signature: call?.headers.get('webhook-signature') ?? '',
      },
      body
    )
    expect(verified).toBe(true)
    // A tampered body does not verify: the signature is over exactly what was sent.
    expect(
      await verifyStandardWebhook(
        OUTBOUND_VENDOR_SECRET,
        {
          id: call?.headers.get('webhook-id') ?? '',
          timestamp: call?.headers.get('webhook-timestamp') ?? '',
          signature: call?.headers.get('webhook-signature') ?? '',
        },
        `${body} `
      )
    ).toBe(false)

    const rows = await db
      .select()
      .from(integrationDeliveries)
      .where(eq(integrationDeliveries.tenantId, tenant.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      status: 'sent',
      integrationId: OUTBOUND_VENDOR_ID,
      key: OUTBOUND_VENDOR_KEY,
      lastStatusCode: 200,
      attempts: 1,
    })
    // The message id is the delivery's, the same on every retry.
    expect(call?.headers.get('webhook-id')).toBe(rows[0]?.id)
    // The row says it went and what answered, and never the address's token or the body.
    expect(JSON.stringify(rows[0])).not.toContain('query-token-7f3a')
    expect(JSON.stringify(rows[0])).not.toContain('"depth"')
  })

  it('R4: the request, the delivery row and the event log are the one event, with the other subscribers’ context', async () => {
    const tenant = await organisation()
    const runId = crypto.randomUUID()
    const emitted = await settleRun(tenant.id, runId)
    await deliverEvents(env, db)
    await runQueuedJobs(env, db, 'integrations.outbound')

    const [event] = await db
      .select()
      .from(pluginEvents)
      .where(
        and(eq(pluginEvents.tenantId, tenant.id), eq(pluginEvents.name, OUTBOUND_VENDOR_EVENT))
      )
    expect(event?.id).toBe(emitted?.eventId)
    const [row] = await db
      .select()
      .from(integrationDeliveries)
      .where(eq(integrationDeliveries.tenantId, tenant.id))
    // The delivery row follows the event's id, so the log of the event and of what left the app join.
    expect(row?.eventId).toBe(event?.id)
    const sent = JSON.parse(String(vendor.calls[0]?.body)) as {
      id: string
      type: string
      data: { runId: string }
    }
    expect(sent).toMatchObject({ id: event?.id, type: OUTBOUND_VENDOR_EVENT })
    expect(sent.data.runId).toBe(runId)

    // The same event again (the queue delivers twice) sends nothing more.
    await settleRun(tenant.id, runId)
    await deliverEvents(env, db)
    await runQueuedJobs(env, db, 'integrations.outbound')
    expect(vendor.calls).toHaveLength(1)
  })
})
