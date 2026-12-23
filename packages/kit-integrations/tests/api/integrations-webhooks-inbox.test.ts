// @vitest-isolate
// Mocks the plugin barrels to install the fixture plugin (./integrations-hooks-fixture.ts, an
// integration whose events an agent is triggered by), so this file needs its own module registry.
/**
 * The inbox job (`src/inbox-job.ts`) and what reads its thread (`src/webhook-deliveries.ts`), end to
 * end through the whole app and the real queue consumer: a signed delivery to the public route, the
 * `integrations.inbox` job, `toEvents`, the events it emits, the agent run an `eventTrigger` starts
 * from one, and the admin's list, detail and Replay.
 *
 * - a delivery is ONE event and ONE run however often the job runs or the vendor resends;
 * - `toEvents` that throws, an event its contract refuses and one nobody declared mark the row
 *   `failed` in plain words and leak no payload to a log; nothing is emitted for a refused delivery;
 * - the thread (inbox → events → runs) reads through the detail service; every event names its
 *   delivery, connection and integration;
 * - the job, its span and its client run as the integration's unit, never a person (R3);
 * - Replay emits afresh (and so starts the run again), writes its audit row, once at a time; a member
 *   may not replay or see a delivery; another organisation's deliveries are invisible.
 */
import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import {
  activityEvents,
  agentRuns,
  integrationConnections,
  integrationInbox,
  integrationInstallations,
  integrationWebhookEndpoints,
  pluginEvents,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { deliverWebhook } from '@rocketflare/kit-testkit/integrations'
import { and, eq, inArray } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationsScope } from '../../src/connections'
import { processInboxDelivery } from '../../src/inbox-job'
import { webhookSecretAad } from '../../src/internal/credentials'
import { newStandardWebhookSecret } from '../../src/standard-webhooks'
import {
  deliveryThread,
  getDeliveryAs,
  listDeliveriesAs,
  replayDeliveryAs,
} from '../../src/webhook-deliveries'
import { authFor, KEY, twoOrganisations } from './integrations-fixture'
import {
  counter,
  HOOKFIX_AGENT,
  HOOKFIX_EVENT,
  HOOKFIX_ID,
  SECRET_IN_ERROR,
  SECRET_IN_PAYLOAD,
  seen,
} from './integrations-hooks-fixture'
import { fakeVendor, recordingTracer } from './integrations-vendor'

vi.mock('@kit-app/shared/plugins', async importOriginal =>
  (await import('./integrations-hooks-fixture')).withHookfixShared(await importOriginal())
)
vi.mock('@kit-app/plugins/server', async importOriginal =>
  (await import('./integrations-hooks-fixture')).withHookfixServer(await importOriginal())
)

const db = setupTestDatabase()
const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
const cfg = { ...loadConfig(env), OAUTH_ENCRYPTION_KEY: KEY }

beforeEach(() => {
  seen.length = 0
  counter.toEvents = 0
})

// ---- helpers --------------------------------------------------------------------------------------

function silentLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

interface FakeMessage {
  id: string
  body: unknown
  attempts: number
  ack: ReturnType<typeof vi.fn>
  retry: ReturnType<typeof vi.fn>
}

const typeOf = (m: { body: unknown }) => (m.body as { type: string }).type

/** The queue's messages of `type` (all when absent), as consumer messages; those are taken off the queue. */
function drain(on: TestEnv, type?: string): FakeMessage[] {
  const queue = stubs(on).queue
  const all = queue.messages.map(m => ({
    id: crypto.randomUUID(),
    body: m.body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }))
  queue.clear()
  const taken = type ? all.filter(m => typeOf(m) === type) : all
  // What was not taken goes back, in order, for a later drain.
  for (const kept of all.filter(m => !taken.includes(m))) {
    void (on.JOBS_QUEUE as unknown as { send(body: unknown): Promise<void> }).send(kept.body)
  }
  return taken
}

async function consume(on: TestEnv, messages: FakeMessage[], logger = silentLogger()) {
  const batch = {
    queue: 'rocketflare-jobs',
    messages,
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } as unknown as MessageBatch<unknown>
  await processJobsBatch(batch, {
    env: on,
    config: loadConfig(on),
    platform: testPlatform(on),
    logger,
    units: kit.units,
    contracts: kit.contracts,
    createDb: () => ({ db, close: async () => {} }),
  })
  return logger
}

/** One organisation with its installation, connection and endpoint of `hookfix`, and its people. */
async function setup() {
  const { a, b } = await twoOrganisations(db)
  const make = async (org: typeof a) => {
    const tenantId = org.tenant.id
    const [installation] = await db
      .insert(integrationInstallations)
      .values({
        tenantId,
        integrationId: HOOKFIX_ID,
        enabled: true,
        policy: { allowUserConnections: false, extraScopes: [] },
      })
      .returning()
    const [connection] = await db
      .insert(integrationConnections)
      .values({
        tenantId,
        installationId: installation?.id ?? '',
        integrationId: HOOKFIX_ID,
        ownerType: 'org',
        label: 'Hookfix (test)',
      })
      .returning()
    const id = crypto.randomUUID()
    const secret = newStandardWebhookSecret()
    await db.insert(integrationWebhookEndpoints).values({
      id,
      tenantId,
      integrationId: HOOKFIX_ID,
      connectionId: connection?.id ?? '',
      secretEnc: await sealSecret(cfg as never, secret, { aad: webhookSecretAad(id) }),
    })
    return { ...org, endpointId: id, secret, connectionId: connection?.id ?? '' }
  }
  return { a: await make(a), b: await make(b) }
}
type Org = Awaited<ReturnType<typeof setup>>['a']

/** The vendor sends `payload` to the org's endpoint. */
const send = (org: Org, payload: unknown, deliveryId?: string) =>
  deliverWebhook({ endpointId: org.endpointId }, payload, {
    env,
    secret: org.secret,
    deliveryId,
  })

const inboxOf = (org: Org) =>
  db.select().from(integrationInbox).where(eq(integrationInbox.tenantId, org.tenant.id))

const eventsOf = (org: Org) =>
  db
    .select()
    .from(pluginEvents)
    .where(and(eq(pluginEvents.tenantId, org.tenant.id), eq(pluginEvents.source, HOOKFIX_ID)))

const runsOf = (org: Org) =>
  db.select().from(agentRuns).where(eq(agentRuns.tenantId, org.tenant.id))

/** The job, then the deliveries of what it emitted (the triggers start the runs). */
async function settle(on: TestEnv = env, logger = silentLogger()) {
  await consume(on, drain(on, 'integrations.inbox'), logger)
  await consume(on, drain(on, 'event.deliver'), logger)
  return logger
}

const scopeOf = (org: Org, who: 'admin' | 'member' | 'owner' = 'admin'): IntegrationsScope => ({
  db: db as never,
  cfg: cfg as never,
  units: kit.units as never,
  auth: authFor(org.people[who], org.tenant, who),
  defer: fn => void fn(),
  jobs: testPlatform(env).jobs,
})

// ---- the tests ------------------------------------------------------------------------------------

describe('the inbox job: one delivery, one event, one run', () => {
  it('R4: a delivery becomes one event and one run, however many times the job runs or the vendor resends', async () => {
    const { a } = await setup()
    expect((await send(a, { thingId: 't-1' }, 'msg-same')).status).toBe(202)
    const [message] = drain(env, 'integrations.inbox')
    expect(message).toBeDefined()
    // The job runs three times (a redelivered queue message), and the vendor resends the delivery.
    await consume(env, [message as FakeMessage])
    await consume(env, [{ ...(message as FakeMessage), id: crypto.randomUUID() }])
    await consume(env, [{ ...(message as FakeMessage), id: crypto.randomUUID() }])
    expect((await send(a, { thingId: 't-1' }, 'msg-same')).status).toBe(200)
    expect(drain(env, 'integrations.inbox')).toHaveLength(0)
    await consume(env, drain(env, 'event.deliver'))

    const [row] = await inboxOf(a)
    const events = await eventsOf(a)
    const runs = await runsOf(a)
    expect(events).toHaveLength(1)
    expect(runs).toHaveLength(1)
    expect(counter.toEvents).toBe(1)
    expect(row).toMatchObject({
      status: 'processed',
      failureReason: null,
      eventIds: [events[0]?.id],
    })
    // The thread: the run points at the event, the event at the delivery.
    expect(runs[0]).toMatchObject({ agentKey: HOOKFIX_AGENT, triggerEventId: events[0]?.id })
    expect(events[0]).toMatchObject({
      name: HOOKFIX_EVENT,
      source: HOOKFIX_ID,
      idempotencyKey: `${row?.id}:0`,
      payload: {
        thingId: 't-1',
        text: 'Look at it.',
        inboxId: row?.id,
        connectionId: a.connectionId,
        integrationId: HOOKFIX_ID,
      },
    })
  })

  it('R4: the thread from the delivery to the event to the run reads through the detail service', async () => {
    const { a } = await setup()
    await send(a, { mode: 'two', text: 'Two events, one of them for the agent.' })
    await settle()
    const [row] = await inboxOf(a)
    const events = await eventsOf(a)
    const runs = await runsOf(a)
    expect(events.map(e => e.name).sort()).toEqual(['hookfix.changed', 'hookfix.other'])
    expect(runs).toHaveLength(1)

    const thread = await deliveryThread(scopeOf(a), row?.id ?? '')
    // The events read back in no particular order: compare them as a set.
    expect([...(thread?.eventIds ?? [])].sort()).toEqual(events.map(e => e.id).sort())
    expect(thread?.runIds).toEqual([runs[0]?.id])
    const detail = await getDeliveryAs(scopeOf(a), row?.id ?? '')
    expect(detail).toMatchObject({
      id: row?.id,
      status: 'processed',
      eventCount: 2,
      eventIds: thread?.eventIds,
      runIds: [runs[0]?.id],
      connectionId: a.connectionId,
    })
    // No payload, no secret in what the admin reads.
    expect(JSON.stringify(detail)).not.toContain('Two events')
    expect(Object.keys(detail)).not.toContain('payload')
  })

  it('R1: a toEvents that throws marks the row failed in plain words and leaks neither payload nor error to the logs', async () => {
    const { a } = await setup()
    await send(a, { mode: 'throw', note: SECRET_IN_PAYLOAD })
    const logger = await settle()
    const [row] = await inboxOf(a)
    expect(row).toMatchObject({ status: 'failed', eventIds: [] })
    expect(row?.failureReason).toBe(
      'Hookfix could not read this delivery. Fix the cause, then replay it.'
    )
    expect(await eventsOf(a)).toHaveLength(0)
    expect(await runsOf(a)).toHaveLength(0)
    const logged = JSON.stringify([
      logger.info.mock.calls,
      logger.warn.mock.calls,
      logger.error.mock.calls,
    ])
    expect(logged).not.toContain(SECRET_IN_PAYLOAD)
    expect(logged).not.toContain(SECRET_IN_ERROR)
    expect(row?.failureReason).not.toContain(SECRET_IN_ERROR)
    expect(logged).toContain('toEvents failed')
  })

  it('R1: an event that does not match its contract is refused, naming the path and never the value, and nothing is emitted', async () => {
    const { a } = await setup()
    await send(a, { mode: 'bad' })
    await send(a, { mode: 'extra' })
    await send(a, { mode: 'undeclared' })
    const logger = await settle()
    const rows = (await inboxOf(a)).sort((x, y) =>
      (x.failureReason ?? '').localeCompare(y.failureReason ?? '')
    )
    expect(rows).toHaveLength(3)
    expect(rows.every(r => r.status === 'failed' && r.eventIds.length === 0)).toBe(true)
    const reasons = rows.map(r => r.failureReason ?? '')
    expect(reasons.some(r => /"changed" did not match its contract \(thingId: /.test(r))).toBe(true)
    expect(reasons.some(r => /"changed" did not match its contract \(\(payload\): /.test(r))).toBe(
      true
    )
    expect(reasons.some(r => /"nope", which it does not declare as an event/.test(r))).toBe(true)
    expect(reasons.join()).not.toContain(SECRET_IN_PAYLOAD)
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(SECRET_IN_PAYLOAD)
    expect(await eventsOf(a)).toHaveLength(0)
  })

  it('R1: a job that names another organisation’s delivery finds nothing: no event, the row untouched', async () => {
    const { a, b } = await setup()
    await send(a, { thingId: 't-foreign' })
    const [message] = drain(env, 'integrations.inbox')
    const [row] = await inboxOf(a)
    const outcome = await processInboxDelivery(
      {
        db: db as never,
        cfg: cfg as never,
        units: kit.units as never,
        jobs: testPlatform(env).jobs,
        logger: silentLogger(),
        actor: systemActor('kit:integrations'),
      },
      { tenantId: b.tenant.id, inboxId: row?.id ?? '' }
    )
    expect(outcome).toEqual({ status: 'skipped', why: 'missing' })
    expect(await eventsOf(a)).toHaveLength(0)
    expect(await eventsOf(b)).toHaveLength(0)
    expect((await inboxOf(a))[0]?.status).toBe('received')
    expect(message).toBeDefined()
  })

  it('R1: a delivery with a contract mistake in its second event emits none of them', async () => {
    const { a } = await setup()
    await send(a, { mode: 'two' })
    const [message] = drain(env, 'integrations.inbox')
    const [row] = await inboxOf(a)
    // Same job, but the integration's second event is the wrong shape: swap the stored payload.
    await db
      .update(integrationInbox)
      .set({ payload: { mode: 'bad' } })
      .where(eq(integrationInbox.id, row?.id ?? ''))
    await consume(env, [message as FakeMessage])
    expect(await eventsOf(a)).toHaveLength(0)
    expect((await inboxOf(a))[0]?.status).toBe('failed')
  })
})

describe('who the job ran as, and its span', () => {
  it('R3: the span names the integration, the connection, the delivery and the unit it acted as, never a person, and the log line does too', async () => {
    const { a } = await setup()
    await send(a, { mode: 'fetch' }, 'msg-span')
    const [row] = await inboxOf(a)
    const { tracer, spans } = recordingTracer()
    const logger = silentLogger()
    const vendor = fakeVendor(() => new Response('a change', { status: 200 }))
    const outcome = await processInboxDelivery(
      {
        db: db as never,
        cfg: cfg as never,
        units: kit.units as never,
        jobs: testPlatform(env).jobs,
        tracer,
        logger,
        actor: systemActor('kit:integrations'),
        client: { fetch: vendor.fetch },
      },
      { tenantId: a.tenant.id, inboxId: row?.id ?? '' }
    )
    expect(outcome.status).toBe('processed')
    const job = spans.find(s => s.name === `integrations.inbox ${HOOKFIX_ID}`)
    expect(job?.attributes).toMatchObject({
      'rocketflare.tenant_id': a.tenant.id,
      'rocketflare.integration.id': HOOKFIX_ID,
      'rocketflare.integration.connection_id': a.connectionId,
      'rocketflare.integration.connection_owner': 'org',
      'rocketflare.integration.acting_as': 'system:hookfix',
      'rocketflare.integration.inbox_id': row?.id,
      'rocketflare.integration.delivery_id': 'msg-span',
      'rocketflare.integration.event_ids': expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
    // No person anywhere on it, and the vendor call inside `toEvents` nests under it as the same party.
    expect(job?.attributes['user.id']).toBeUndefined()
    const call = spans.find(s => s.name === `integration.fetch ${HOOKFIX_ID}`)
    expect(call?.attributes).toMatchObject({
      'rocketflare.integration.acting_as': 'system:hookfix',
    })
    expect(vendor.calls).toHaveLength(1)
    expect(job?.ended).toBe(true)
    const line = logger.info.mock.calls.find(c => String(c[1]).includes('delivery processed'))
    expect(line?.[0]).toMatchObject({ actingAs: 'system:hookfix', inboxId: row?.id })
  })

  it('R3: a delivery from the queue gets the client and the connection toEvents asked for', async () => {
    const { a } = await setup()
    await send(a, { thingId: 't-ctx' })
    await settle()
    expect(seen).toEqual([
      { deliveryId: expect.any(String), hasClient: true, connectionId: a.connectionId },
    ])
  })
})

describe('Replay', () => {
  it('R4: Replay emits afresh and re-triggers the run, writes its audit row, and a second press while it runs is a 409', async () => {
    const { a } = await setup()
    await send(a, { thingId: 't-replay' })
    await settle()
    const [row] = await inboxOf(a)
    expect(await runsOf(a)).toHaveLength(1)

    const answer = await replayDeliveryAs(scopeOf(a, 'admin'), row?.id ?? '')
    expect(answer).toMatchObject({ id: row?.id, status: 'received', failureReason: null })
    // In flight: another press is refused, and queues nothing more.
    await expect(replayDeliveryAs(scopeOf(a, 'admin'), row?.id ?? '')).rejects.toMatchObject({
      statusCode: 409,
      code: 'delivery_in_flight',
    })
    const jobs = drain(env, 'integrations.inbox')
    expect(jobs).toHaveLength(1)
    expect(
      (jobs[0]?.body as { payload: { replayId?: string } } | undefined)?.payload.replayId
    ).toMatch(/^[0-9a-f-]{36}$/)
    await consume(env, jobs)
    // A retry of that same replay message changes nothing.
    await consume(env, [{ ...(jobs[0] as FakeMessage), id: crypto.randomUUID() }])
    await consume(env, drain(env, 'event.deliver'))

    const events = await eventsOf(a)
    const runs = await runsOf(a)
    expect(events).toHaveLength(2)
    expect(runs).toHaveLength(2)
    expect(new Set(runs.map(r => r.triggerEventId))).toEqual(new Set(events.map(e => e.id)))
    const [after] = await inboxOf(a)
    expect(after?.status).toBe('processed')
    expect(after?.eventIds).toHaveLength(2)
    const detail = await getDeliveryAs(scopeOf(a), row?.id ?? '')
    expect(detail).toMatchObject({ eventCount: 2 })
    expect(detail.runIds).toHaveLength(2)

    const audit = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, a.tenant.id),
          eq(activityEvents.type, 'integration.webhook_replayed')
        )
      )
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      userId: a.people.admin.id,
      actorKind: 'person',
      subjectType: 'Integration',
      subjectId: HOOKFIX_ID,
      metadata: {
        inboxId: row?.id,
        integrationId: HOOKFIX_ID,
        connectionId: a.connectionId,
        deliveryId: row?.deliveryId,
        previousStatus: 'processed',
      },
    })
  })

  it('R1: Replay re-runs a failed delivery from what was stored and it settles processed', async () => {
    const { a } = await setup()
    await send(a, { mode: 'bad' })
    await settle()
    const [row] = await inboxOf(a)
    expect(row?.status).toBe('failed')
    // The integration was fixed: what is stored now reads well.
    await db
      .update(integrationInbox)
      .set({ payload: { thingId: 'fixed' } })
      .where(eq(integrationInbox.id, row?.id ?? ''))
    await replayDeliveryAs(scopeOf(a, 'owner'), row?.id ?? '')
    await settle()
    const [after] = await inboxOf(a)
    expect(after).toMatchObject({ status: 'processed', failureReason: null })
    expect(await eventsOf(a)).toHaveLength(1)
    expect(await runsOf(a)).toHaveLength(1)
  })

  it('R1: a member may not replay, and a member sees no delivery: the row and the queue are untouched', async () => {
    const { a } = await setup()
    await send(a, { thingId: 't-member' })
    await settle()
    const [row] = await inboxOf(a)
    const member = scopeOf(a, 'member')
    await expect(replayDeliveryAs(member, row?.id ?? '')).rejects.toMatchObject({ statusCode: 403 })
    await expect(getDeliveryAs(member, row?.id ?? '')).rejects.toMatchObject({ statusCode: 404 })
    const list = await listDeliveriesAs(member, {
      integrationId: HOOKFIX_ID,
      page: 1,
      pageSize: 25,
    })
    expect(list.items).toEqual([])
    expect(list.pagination.total).toBe(0)
    expect(drain(env)).toHaveLength(0)
    expect((await inboxOf(a))[0]).toMatchObject({ status: 'processed' })
    const audit = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, a.tenant.id),
          eq(activityEvents.type, 'integration.webhook_replayed')
        )
      )
    expect(audit).toEqual([])
  })
})

describe('the admin list, detail and tenancy', () => {
  it('R1: the list is paged and filtered, newest first, and carries no payload', async () => {
    const { a } = await setup()
    for (let i = 0; i < 3; i++) await send(a, { thingId: `t-${i}` })
    await send(a, { mode: 'bad' })
    await settle()
    const admin = scopeOf(a, 'admin')
    const page = await listDeliveriesAs(admin, { integrationId: HOOKFIX_ID, page: 1, pageSize: 2 })
    expect(page.items).toHaveLength(2)
    expect(page.pagination).toMatchObject({ page: 1, pageSize: 2, total: 4, totalPages: 2 })
    expect(page.items.every(i => !('payload' in i))).toBe(true)
    const failed = await listDeliveriesAs(admin, {
      connectionId: a.connectionId,
      status: 'failed',
      page: 1,
      pageSize: 25,
    })
    expect(failed.items).toHaveLength(1)
    expect(failed.items[0]).toMatchObject({ status: 'failed', eventCount: 0 })
    const all = await listDeliveriesAs(admin, { integrationId: HOOKFIX_ID, page: 1, pageSize: 25 })
    const times = all.items.map(i => i.receivedAt.getTime())
    expect(times).toEqual([...times].sort((x, y) => y - x))
  })

  it('R1: another organisation’s deliveries are invisible: not listed, not read, not replayed, not threaded', async () => {
    const { a, b } = await setup()
    await send(a, { thingId: 't-a' })
    await send(b, { thingId: 't-b' })
    await settle()
    const [rowA] = await inboxOf(a)
    const [rowB] = await inboxOf(b)
    const adminB = scopeOf(b, 'admin')
    const listB = await listDeliveriesAs(adminB, {
      integrationId: HOOKFIX_ID,
      page: 1,
      pageSize: 25,
    })
    expect(listB.items.map(i => i.id)).toEqual([rowB?.id])
    // a's connection id is not b's to filter by.
    const byForeignConnection = await listDeliveriesAs(adminB, {
      connectionId: a.connectionId,
      page: 1,
      pageSize: 25,
    })
    expect(byForeignConnection.items).toEqual([])
    await expect(getDeliveryAs(adminB, rowA?.id ?? '')).rejects.toMatchObject({ statusCode: 404 })
    await expect(replayDeliveryAs(adminB, rowA?.id ?? '')).rejects.toMatchObject({
      statusCode: 404,
    })
    expect(await deliveryThread(adminB, rowA?.id ?? '')).toBeNull()
    expect(drain(env)).toHaveLength(0)
    // Each organisation's event and run are its own.
    const thread = await deliveryThread(adminB, rowB?.id ?? '')
    const eventsB = await eventsOf(b)
    expect(thread?.eventIds).toEqual(eventsB.map(e => e.id))
    const runsB = await db
      .select()
      .from(agentRuns)
      .where(inArray(agentRuns.id, thread?.runIds ?? []))
    expect(runsB.every(r => r.tenantId === b.tenant.id)).toBe(true)
  })
})

// The agent registry reads the mocked barrel once; naming it keeps the fixture agent loaded.
void agentDirectory
