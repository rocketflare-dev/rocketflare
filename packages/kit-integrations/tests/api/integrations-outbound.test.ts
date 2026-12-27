// @vitest-isolate
// Mocks the plugin barrels to install the fixture plugin (./integrations-outbound-fixture.ts, an
// event and two integrations that follow it), so this file needs its own module registry.
/**
 * Outbound webhooks (`src/outbound-job.ts`, `src/outbound.ts`) end to end through the whole app and
 * the real queue consumer: an event is emitted, the integrations unit's subscribers enqueue one job
 * per connection, the job runs the integration's handler against a fake vendor, and the admin's
 * routes switch, list, log and replay.
 *
 * The developer declares each webhook; an admin only turns it on or off (R6). Every try runs as the
 * integration's unit and says so on its span, and the delivery row keeps the event id (R3, R4).
 */
import { loadConfig } from '@kit-app/config'
import {
  auditEvents,
  integrationConnections,
  integrationDeliveries,
  integrationInstallations,
  integrationOutboundState,
  notifications,
  pluginEvents,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { emitEvent } from '@rocketflare/kit-core/events/internal/emit'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { runCron } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { deliverEvents, runQueuedJobs } from '@rocketflare/kit-testkit/integration'
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { announcedTo } from '@rocketflare/kit-testkit/internal/notification-listener'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { oauth2Auth } from '../../src/define'
import { mayDeliver, OUTBOUND_MAX_TRIES, processOutbound } from '../../src/outbound-job'
import type { IntegrationUnit } from '../../src/registry'
import { registeredIntegration } from '../../src/registry'
import { KEY } from './integrations-fixture'
import {
  CUSTOMER_ADDRESS,
  OUTFIX_EVENT,
  OUTFIX_HOST,
  OUTFIX_ID,
  OUTHOOK_HOST,
  OUTHOOK_ID,
  SECRET_IN_ERROR,
  SECRET_IN_EVENT,
  seen,
} from './integrations-outbound-fixture'
import { recordingTracer } from './integrations-vendor'

vi.mock('@kit-app/shared/plugins', async importOriginal =>
  (await import('./integrations-outbound-fixture')).withOutfixShared(await importOriginal())
)
vi.mock('@kit-app/plugins/server', async importOriginal =>
  (await import('./integrations-outbound-fixture')).withOutfixServer(await importOriginal())
)

const db = setupTestDatabase()
const MAX_FAILURES = 3
const env = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: KEY,
  INTEGRATIONS_OUTBOUND_MAX_FAILURES: String(MAX_FAILURES),
})
const cfg = { ...loadConfig(env), OAUTH_ENCRYPTION_KEY: KEY }
const platform = () => testPlatform(env)

/** How the target answers, by path; steered per test. */
const answers: { [path: string]: (n: number) => Response } = {}
const hits: Record<string, number> = {}

beforeEach(() => {
  seen.length = 0
  for (const k of Object.keys(hits)) delete hits[k]
  for (const k of Object.keys(answers)) delete answers[k]
  answering.reset()
  answering.install()
  stubs(env).queue.clear()
})

// The vendor answers each path from `answers` (default 200), counting the calls to it.
const answering = fakeVendor({
  hosts: [OUTFIX_HOST, OUTHOOK_HOST, 'hooks.customer.example.com'],
  routes: {
    '/hooks': () => reply('/hooks'),
    '/incoming': () => reply('/incoming'),
  },
})
function reply(path: string): Response {
  hits[path] = (hits[path] ?? 0) + 1
  return (answers[path] ?? (() => new Response('{}', { status: 200 })))(hits[path] ?? 0)
}

// ---- helpers --------------------------------------------------------------------------------------

type Cookie = Record<string, string>
const call = (cookie: Cookie, method: string, path: string, body?: unknown) =>
  request(`/api/integrations${path}`, { method, headers: cookie }, { env, json: body })

interface Page {
  items: Record<string, unknown>[]
  pagination: { total: number }
}
const page = async (res: Response) => (await res.json()) as Page

async function personIn(tenantId: string, role: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  return { user, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)) }
}

/** One organisation: both integrations installed and connected, an owner, an admin and a member. */
async function organisation() {
  const tenant = await createTestTenant(db)
  const tenantId = tenant.id
  const connections: Record<string, string> = {}
  for (const id of [OUTFIX_ID, OUTHOOK_ID, 'outperson']) {
    const [installation] = await db
      .insert(integrationInstallations)
      .values({
        tenantId,
        integrationId: id,
        enabled: true,
        policy: { allowUserConnections: id === 'outperson', extraScopes: [] },
        ...(id === OUTHOOK_ID ? { baseUrl: CUSTOMER_ADDRESS } : {}),
      })
      .returning()
    const [connection] = await db
      .insert(integrationConnections)
      .values({
        tenantId,
        installationId: installation?.id ?? '',
        integrationId: id,
        ownerType: 'org',
        label: `${id} (test)`,
      })
      .returning()
    connections[id] = connection?.id ?? ''
  }
  const owner = await personIn(tenantId, 'owner')
  const admin = await personIn(tenantId, 'admin')
  const member = await personIn(tenantId, 'member')
  return { tenantId, connections, owner, admin, member }
}
type Org = Awaited<ReturnType<typeof organisation>>

const switchOn = (org: Org, id = OUTFIX_ID, enabled = true) =>
  call(org.admin.cookie, 'PUT', `/outbound/${id}/thing`, { enabled })

const emit = (org: Org, payload: { text: string; mode?: string }, idempotencyKey?: string) =>
  emitEvent(db as never, platform().jobs, kit.units as never, {
    name: OUTFIX_EVENT,
    tenantId: org.tenantId,
    payload,
    ...(idempotencyKey && { idempotencyKey }),
  })

/** The event's deliveries to its subscribers, then the outbound jobs they enqueued, retries included. */
async function settle(rounds = OUTBOUND_MAX_TRIES + 1) {
  await deliverEvents(env, db)
  const outcomes: ('ack' | 'retry')[] = []
  for (let round = 0; round < rounds; round++) {
    const ran = await runQueuedJobs(env, db, 'integrations.outbound')
    if (ran.length === 0) break
    for (const job of ran) {
      outcomes.push(job.outcome)
      // The queue would deliver a retried message again.
      if (job.outcome === 'retry') {
        await enqueueJob(platform().jobs, {
          type: 'integrations.outbound',
          payload: job.payload as never,
        })
      }
    }
  }
  return outcomes
}

const deliveriesOf = (org: Org) =>
  db.select().from(integrationDeliveries).where(eq(integrationDeliveries.tenantId, org.tenantId))
const stateOf = async (org: Org, id = OUTFIX_ID) =>
  (
    await db
      .select()
      .from(integrationOutboundState)
      .where(
        and(
          eq(integrationOutboundState.tenantId, org.tenantId),
          eq(integrationOutboundState.integrationId, id)
        )
      )
  )[0]
const vendorCalls = (path: string) => answering.calls.filter(c => c.url.pathname === path)

// ---- the tests ------------------------------------------------------------------------------------

describe('who is sent what: the gates', () => {
  it('R6: an event sends one delivery to each organisation that turned the webhook on, and none where it is off', async () => {
    const a = await organisation()
    const b = await organisation()
    expect((await switchOn(a)).status).toBe(200)
    // B never turned it on: a webhook is off until an admin chooses.
    await emit(a, { text: 'for a' })
    await emit(b, { text: 'for b' })
    const jobs = await settle()
    expect(jobs).toEqual(['ack'])
    expect(await deliveriesOf(b)).toHaveLength(0)
    const rows = await deliveriesOf(a)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      status: 'sent',
      key: 'thing',
      integrationId: OUTFIX_ID,
      connectionId: a.connections[OUTFIX_ID],
      lastStatusCode: 200,
      attempts: 1,
    })
    expect(vendorCalls('/hooks')).toHaveLength(1)
    expect(seen.map(s => s.text)).toEqual(['for a'])
  })

  it('R6: an installation that is turned off sends nothing, even with the webhook on', async () => {
    const a = await organisation()
    await switchOn(a)
    await db
      .update(integrationInstallations)
      .set({ enabled: false })
      .where(
        and(
          eq(integrationInstallations.tenantId, a.tenantId),
          eq(integrationInstallations.integrationId, OUTFIX_ID)
        )
      )
    await emit(a, { text: 'nobody home' })
    expect(await settle()).toEqual([])
    expect(await deliveriesOf(a)).toHaveLength(0)
    expect(vendorCalls('/hooks')).toHaveLength(0)
  })

  it('R6: an app the operator never set up sends only for an organisation that saved its own', async () => {
    const a = await organisation()
    const b = await organisation()
    await switchOn(a)
    await switchOn(b)
    const found = registeredIntegration(kit.units as readonly IntegrationUnit[], OUTFIX_ID)
    if (!found) throw new Error('the fixture is not registered')
    const operatorApp = { clientIdKey: 'OUTFIX_CLIENT_ID', clientSecretKey: 'OUTFIX_CLIENT_SECRET' }
    const signIn = oauth2Auth({
      authorizeUrl: `https://${OUTFIX_HOST}/authorize`,
      tokenUrl: `https://${OUTFIX_HOST}/token`,
      scopes: [],
      pkce: true,
      flows: ['auth_code'],
      operatorApp,
    })
    const entry = { ...found, definition: { ...found.definition, auth: [signIn] } }
    const gates = { db, cfg, features: async () => ['integrations'] } as unknown as Parameters<
      typeof mayDeliver
    >[0]
    const key = Object.keys(found.definition.outbound ?? {})[0] as string
    await db
      .update(integrationInstallations)
      .set({ appMode: 'own_app', ownAppClientId: 'org-app', ownAppSecretEnc: 'sealed' })
      .where(eq(integrationInstallations.tenantId, a.tenantId))
    expect(await mayDeliver(gates, entry, key, a.tenantId)).toBe(true)
    expect(await mayDeliver(gates, entry, key, b.tenantId)).toBe(false)
  })

  it('R6: an integration of people’s own accounts sends nothing, and an organisation’s connections only are sent to', async () => {
    const a = await organisation()
    await switchOn(a, 'outperson')
    await switchOn(a)
    await emit(a, { text: 'org only' })
    await settle()
    const rows = await deliveriesOf(a)
    expect(rows.map(r => r.integrationId)).toEqual([OUTFIX_ID])
    // A second, person-owned connection of outfix is never used for an event.
    const person = await personIn(a.tenantId, 'member')
    const [installation] = await db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, a.tenantId),
          eq(integrationInstallations.integrationId, OUTFIX_ID)
        )
      )
    await db.insert(integrationConnections).values({
      tenantId: a.tenantId,
      installationId: installation?.id ?? '',
      integrationId: OUTFIX_ID,
      ownerType: 'user',
      ownerUserId: person.user.id,
      label: 'theirs',
    })
    await emit(a, { text: 'still org only' })
    await settle()
    const after = await deliveriesOf(a)
    expect(after.filter(r => r.integrationId === OUTFIX_ID)).toHaveLength(2)
    expect(new Set(after.map(r => r.connectionId))).toEqual(new Set([a.connections[OUTFIX_ID]]))
  })

  it('R1: an event delivered twice sends once', async () => {
    const a = await organisation()
    await switchOn(a)
    const first = await emit(a, { text: 'once' }, 'thing:1')
    const again = await emit(a, { text: 'once' }, 'thing:1')
    expect(again.eventId).toBe(first.eventId)
    await deliverEvents(env, db)
    // The queue delivers the same job message three times over.
    const [message] = await runQueuedJobs(env, db, 'integrations.outbound')
    expect(message?.payload).toBeDefined()
    for (let i = 0; i < 2; i++) {
      await enqueueJob(platform().jobs, {
        type: 'integrations.outbound',
        payload: message?.payload as never,
      })
    }
    // …and the event itself is delivered to its subscribers a second time.
    await db.update(pluginEvents).set({ dispatchedAt: null })
    await emit(a, { text: 'once' }, 'thing:1')
    await settle()
    expect(await deliveriesOf(a)).toHaveLength(1)
    expect(vendorCalls('/hooks')).toHaveLength(1)
  })
})

describe('where it is sent: host pinning', () => {
  it('R1: a webhook that sends to the declared hosts cannot reach any other host, and the failure is final', async () => {
    const a = await organisation()
    await switchOn(a)
    await emit(a, { text: 'leave', mode: 'escape' })
    const outcomes = await settle()
    // host_not_allowed: a second try cannot change it, so no retry.
    expect(outcomes).toEqual(['ack'])
    const [row] = await deliveriesOf(a)
    expect(row).toMatchObject({ status: 'failed', attempts: 1 })
    expect(row?.lastError).toBe('Could not send it to Outfix (host_not_allowed).')
    expect(answering.calls.map(c => c.url.hostname)).not.toContain('api.elsewhere.example.com')
  })

  it('R1: a webhook that sends to the admin’s address goes there and nowhere else, not even to a declared host', async () => {
    const a = await organisation()
    await switchOn(a, OUTHOOK_ID)
    await emit(a, { text: 'to the customer' })
    await settle()
    const sent = vendorCalls('/incoming')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url.origin).toBe(CUSTOMER_ADDRESS)
    expect(sent[0]?.method).toBe('POST')
    // Signed with Standard Webhooks, the delivery id its message id on every retry.
    const [row] = await deliveriesOf(a)
    expect(sent[0]?.headers.get('webhook-id')).toBe(row?.id)
    expect(sent[0]?.headers.get('webhook-signature')).toMatch(/^v1,/)
    expect(row?.digest).toMatch(/^[0-9a-f]{64}$/)

    await emit(a, { text: 'try the declared host', mode: 'declared-host' })
    await settle()
    const failed = (await deliveriesOf(a)).find(r => r.status === 'failed')
    expect(failed?.lastError).toBe('Could not send it to Outhook (host_not_allowed).')
    expect(answering.calls.map(c => c.url.hostname)).not.toContain(OUTHOOK_HOST)
  })

  it('R6: a webhook for the admin’s address cannot be turned on before there is an address', async () => {
    const a = await organisation()
    await db
      .update(integrationInstallations)
      .set({ baseUrl: null })
      .where(
        and(
          eq(integrationInstallations.tenantId, a.tenantId),
          eq(integrationInstallations.integrationId, OUTHOOK_ID)
        )
      )
    const res = await switchOn(a, OUTHOOK_ID)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'address_missing' })
    expect(await stateOf(a, OUTHOOK_ID)).toBeUndefined()
  })
})

describe('failures: retry, give up, switch off', () => {
  it('R1: a failure is retried with the queue’s backoff, then succeeds', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = n => new Response('busy', { status: n === 1 ? 503 : 200 })
    await emit(a, { text: 'flaky' })
    const outcomes = await settle()
    expect(outcomes).toEqual(['retry', 'ack'])
    const [row] = await deliveriesOf(a)
    expect(row).toMatchObject({
      status: 'sent',
      attempts: 2,
      lastStatusCode: 200,
      lastError: null,
      nextRetryAt: null,
    })
    expect(vendorCalls('/hooks')).toHaveLength(2)
    // The same message id on both tries, so the target can deduplicate.
    const ids = vendorCalls('/hooks').map(c => c.headers.get('webhook-id'))
    expect(new Set(ids).size).toBe(1)
    expect((await stateOf(a))?.consecutiveFailures).toBe(0)
  })

  it('R1: a refusal a retry cannot fix fails at once, and a failure that never clears gives up after the last try', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = () => new Response('no', { status: 404 })
    await emit(a, { text: 'refused' })
    expect(await settle()).toEqual(['ack'])
    answers['/hooks'] = () => new Response('down', { status: 502 })
    await emit(a, { text: 'down' })
    expect(await settle()).toEqual(['retry', 'retry', 'retry', 'ack'])
    const rows = (await deliveriesOf(a)).sort((x, y) => x.attempts - y.attempts)
    expect(rows.map(r => [r.status, r.attempts, r.lastStatusCode])).toEqual([
      ['failed', 1, 404],
      ['failed', OUTBOUND_MAX_TRIES, 502],
    ])
    expect(rows[0]?.lastError).toBe('Outfix refused it (status 404).')
  })

  it('R1: the handler’s own words never reach the row or the log', async () => {
    const a = await organisation()
    await switchOn(a)
    await emit(a, { text: SECRET_IN_EVENT, mode: 'throw' })
    await settle()
    const [row] = await deliveriesOf(a)
    expect(row?.status).toBe('failed')
    expect(JSON.stringify(row)).not.toContain(SECRET_IN_ERROR)
    expect(JSON.stringify(row)).not.toContain(SECRET_IN_EVENT)
  })

  it('R6: N deliveries failing in a row turn the webhook off with a reason and tell the admins once', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = () => new Response('no', { status: 400 })
    for (let i = 0; i < MAX_FAILURES; i++) await emit(a, { text: `bad ${i}` })
    await settle()
    const state = await stateOf(a)
    expect(state).toMatchObject({ enabled: false, consecutiveFailures: MAX_FAILURES })
    expect(state?.disabledReason).toBe(
      `Outfix did not accept ${MAX_FAILURES} updates in a row, so this was turned off. Turn it on again once it's fixed.`
    )
    expect(state?.disabledAt).toBeInstanceOf(Date)

    const told = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.tenantId, a.tenantId),
          eq(notifications.type, 'integration_outbound_off')
        )
      )
    const admins = new Set([a.owner.user.id, a.admin.user.id])
    expect(new Set(told.map(n => n.userId))).toEqual(admins)
    expect(told).toHaveLength(admins.size)
    expect(told[0]?.body).toBe(
      `Outfix stopped accepting updates from ${cfg.APP_NAME}: When a thing happens is turned off. Turn it on again once it's fixed.`
    )
    // Each is announced to the units that hear of notifications, before the job ends.
    const announced = await announcedTo(db, a.tenantId)
    expect(new Set(announced.map(e => e.payload))).toEqual(
      new Set(
        told.map(n => ({
          notificationId: n.id,
          userId: n.userId,
          type: 'integration_outbound_off',
        }))
      )
    )
    await deliverEvents(env, db)
    // Off: the next event sends nothing, and tells nobody again.
    const calls = vendorCalls('/hooks').length
    await emit(a, { text: 'after' })
    expect(await settle()).toEqual([])
    expect(vendorCalls('/hooks')).toHaveLength(calls)
    expect(
      await db
        .select()
        .from(notifications)
        .where(eq(notifications.type, 'integration_outbound_off'))
    ).toHaveLength(admins.size)
    // The record says the kit did it.
    const [row] = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, a.tenantId),
          eq(auditEvents.type, 'integration.outbound_toggled')
        )
      )
      .orderBy(auditEvents.at)
    expect(row).toBeDefined()
    const last = (
      await db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.tenantId, a.tenantId),
            eq(auditEvents.type, 'integration.outbound_toggled'),
            eq(auditEvents.actorKind, 'system')
          )
        )
    )[0]
    expect(last).toMatchObject({
      actorUserId: null,
      actorUnit: OUTFIX_ID,
      data: { integrationId: OUTFIX_ID, key: 'thing', enabled: false, previousEnabled: true },
    })
  })

  it('R6: a delivery that goes through clears the count, so only failures in a row switch it off', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = () => new Response('no', { status: 400 })
    for (let i = 0; i < MAX_FAILURES - 1; i++) await emit(a, { text: `bad ${i}` })
    await settle()
    expect((await stateOf(a))?.consecutiveFailures).toBe(MAX_FAILURES - 1)
    answers['/hooks'] = () => new Response('{}', { status: 200 })
    await emit(a, { text: 'good' })
    await settle()
    expect(await stateOf(a)).toMatchObject({ enabled: true, consecutiveFailures: 0 })
  })

  it('R6: turning it on again resets the count and the reason', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = () => new Response('no', { status: 400 })
    for (let i = 0; i < MAX_FAILURES; i++) await emit(a, { text: `bad ${i}` })
    await settle()
    expect((await stateOf(a))?.enabled).toBe(false)
    const listed = await page(await call(a.admin.cookie, 'GET', '/outbound'))
    expect(listed.items.find(i => i.integrationId === OUTFIX_ID)).toMatchObject({
      enabled: false,
      consecutiveFailures: MAX_FAILURES,
      disabledReason: expect.stringContaining('turned off'),
      lastError: 'Outfix refused it (status 400).',
    })

    expect((await switchOn(a)).status).toBe(200)
    expect(await stateOf(a)).toMatchObject({
      enabled: true,
      consecutiveFailures: 0,
      disabledReason: null,
      disabledAt: null,
      updatedByUserId: a.admin.user.id,
    })
    // And it takes MAX_FAILURES more to switch it off again.
    for (let i = 0; i < MAX_FAILURES - 1; i++) await emit(a, { text: `again ${i}` })
    await settle()
    expect((await stateOf(a))?.enabled).toBe(true)
  })
})

describe('Replay', () => {
  it('R1: Replay sends again once, however often it is pressed, and a delivery in flight is refused', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = () => new Response('no', { status: 400 })
    await emit(a, { text: 'replay me' })
    await settle()
    const [failed] = await deliveriesOf(a)
    expect(failed?.status).toBe('failed')
    expect(vendorCalls('/hooks')).toHaveLength(1)

    answers['/hooks'] = () => new Response('{}', { status: 200 })
    const first = await call(a.admin.cookie, 'POST', `/outbound/deliveries/${failed?.id}/replay`)
    const second = await call(a.admin.cookie, 'POST', `/outbound/deliveries/${failed?.id}/replay`)
    expect(first.status).toBe(202)
    expect(await first.json()).toMatchObject({ id: failed?.id, status: 'pending', attempts: 0 })
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ code: 'delivery_in_flight' })

    await settle()
    const rows = await deliveriesOf(a)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: failed?.id, status: 'sent', attempts: 1, lastError: null })
    expect(vendorCalls('/hooks')).toHaveLength(2)
    // A sent delivery may be sent again too.
    expect(
      (await call(a.admin.cookie, 'POST', `/outbound/deliveries/${failed?.id}/replay`)).status
    ).toBe(202)
  })

  it('R6: Replay still honours the switch: a webhook that is off sends nothing', async () => {
    const a = await organisation()
    await switchOn(a)
    await emit(a, { text: 'sent first' })
    await settle()
    const [row] = await deliveriesOf(a)
    await switchOn(a, OUTFIX_ID, false)
    await call(a.admin.cookie, 'POST', `/outbound/deliveries/${row?.id}/replay`)
    await settle()
    expect(vendorCalls('/hooks')).toHaveLength(1)
    const [after] = await deliveriesOf(a)
    expect(after).toMatchObject({
      status: 'failed',
      lastError: 'It was turned off before it was sent. Turn it on, then replay it.',
    })
  })
})

describe('the admin’s routes', () => {
  it('R6: the routes are admin only: a member sees nothing and can switch or replay nothing', async () => {
    const a = await organisation()
    await switchOn(a)
    await emit(a, { text: 'seen by admins' })
    await settle()
    const [row] = await deliveriesOf(a)

    const listed = await page(await call(a.admin.cookie, 'GET', '/outbound'))
    expect(listed.items.map(i => i.integrationId).sort()).toEqual([
      OUTFIX_ID,
      OUTHOOK_ID,
      'outperson',
    ])
    const log = await page(await call(a.admin.cookie, 'GET', '/outbound/deliveries'))
    expect(log.items).toHaveLength(1)
    expect(log.pagination.total).toBe(1)
    // Never what was sent.
    expect(JSON.stringify(log)).not.toContain('seen by admins')
    expect(Object.keys(log.items[0])).not.toContain('digest')

    expect(await page(await call(a.member.cookie, 'GET', '/outbound'))).toEqual({ items: [] })
    const memberLog = await page(await call(a.member.cookie, 'GET', '/outbound/deliveries'))
    expect(memberLog.items).toEqual([])
    expect(memberLog.pagination.total).toBe(0)
    const off = await call(a.member.cookie, 'PUT', `/outbound/${OUTFIX_ID}/thing`, {
      enabled: false,
    })
    expect(off.status).toBe(403)
    expect((await stateOf(a))?.enabled).toBe(true)
    const replay = await call(a.member.cookie, 'POST', `/outbound/deliveries/${row?.id}/replay`)
    expect(replay.status).toBe(403)
    expect(
      (await call(a.admin.cookie, 'PUT', `/outbound/${OUTFIX_ID}/nope`, { enabled: true })).status
    ).toBe(404)
    expect(
      (await call(a.admin.cookie, 'PUT', `/outbound/nobody/thing`, { enabled: true })).status
    ).toBe(404)
  })

  it('R6: the list says when each webhook last sent and what went wrong, and a switch is audited with who did it', async () => {
    const a = await organisation()
    await switchOn(a)
    answers['/hooks'] = () => new Response('no', { status: 400 })
    await emit(a, { text: 'bad' })
    await settle()
    let item = (
      await page(await call(a.admin.cookie, 'GET', `/outbound?integrationId=${OUTFIX_ID}`))
    ).items[0]
    expect(item).toMatchObject({
      key: 'thing',
      title: 'When a thing happens',
      event: OUTFIX_EVENT,
      target: 'hosts',
      enabled: true,
      lastSentAt: null,
      lastError: 'Outfix refused it (status 400).',
    })
    answers['/hooks'] = () => new Response('{}', { status: 200 })
    await emit(a, { text: 'good' })
    await settle()
    item = (await page(await call(a.admin.cookie, 'GET', `/outbound?integrationId=${OUTFIX_ID}`)))
      .items[0]
    expect(item.lastSentAt).not.toBeNull()
    expect(item.lastError).toBeNull()

    await switchOn(a, OUTFIX_ID, false)
    await switchOn(a, OUTFIX_ID, false)
    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.tenantId, a.tenantId),
          eq(auditEvents.type, 'integration.outbound_toggled')
        )
      )
      .orderBy(auditEvents.at)
    // On, then off; the second "off" changed nothing and wrote nothing.
    expect(audit.map(r => r.data)).toEqual([
      { integrationId: OUTFIX_ID, key: 'thing', enabled: true, previousEnabled: false },
      { integrationId: OUTFIX_ID, key: 'thing', enabled: false, previousEnabled: true },
    ])
    expect(audit.every(r => r.actorUserId === a.admin.user.id && r.actorKind === 'person')).toBe(
      true
    )
  })

  it('R1: another organisation’s deliveries, switches and Replay are out of reach', async () => {
    const a = await organisation()
    const b = await organisation()
    await switchOn(a)
    await switchOn(b)
    await emit(a, { text: 'only a' })
    await settle()
    const [mine] = await deliveriesOf(a)
    expect(await deliveriesOf(b)).toHaveLength(0)

    const theirLog = await page(await call(b.admin.cookie, 'GET', '/outbound/deliveries'))
    expect(theirLog.items).toEqual([])
    expect(
      (await call(b.admin.cookie, 'POST', `/outbound/deliveries/${mine?.id}/replay`)).status
    ).toBe(404)
    // The event of A is never read for B: a job naming A's event under B's organisation sends nothing.
    const res = await processOutbound(
      {
        db: db as never,
        cfg: cfg as never,
        units: kit.units as never,
        features: async () => ['integrations'],
        jobs: platform().jobs,
        roles: roleMatrixOf(kit.units),
        actor: systemActor(OUTFIX_ID),
        logger: { info: () => {}, warn: () => {} },
      },
      {
        tenantId: b.tenantId,
        integrationId: OUTFIX_ID,
        key: 'thing',
        eventId: (
          await db.select().from(pluginEvents).where(eq(pluginEvents.tenantId, a.tenantId))
        )[0]?.id as string,
        connectionId: b.connections[OUTFIX_ID] as string,
      }
    )
    expect(res).toEqual({ status: 'skipped', why: 'gone' })
    expect(await deliveriesOf(b)).toHaveLength(0)
    // B's switch is B's: A's stays on.
    await switchOn(b, OUTFIX_ID, false)
    expect((await stateOf(a))?.enabled).toBe(true)
    expect((await stateOf(b))?.enabled).toBe(false)
    expect(vendorCalls('/hooks')).toHaveLength(1)
  })
})

describe('the thread: who it ran as, and which event', () => {
  it('R3: the try runs as the integration’s unit: its span, its client and the handler all say so, and the row keeps the event id', async () => {
    const a = await organisation()
    await switchOn(a)
    const emitted = await emit(a, { text: 'thread' })
    await deliverEvents(env, db)
    const [message] = await runQueuedJobs(env, db, 'integrations.outbound')
    const tracer = recordingTracer()
    const unit = registeredIntegration(
      kit.units as unknown as readonly IntegrationUnit[],
      OUTFIX_ID
    )?.unit
    expect(unit).toBeDefined()
    // The job's own run: replay its payload against the row the real consumer left (already sent),
    // and a fresh event for a try the test watches.
    const second = await emit(a, { text: 'watched' })
    const outcome = await processOutbound(
      {
        db: db as never,
        cfg: cfg as never,
        units: kit.units as never,
        features: async () => ['integrations'],
        jobs: platform().jobs,
        roles: roleMatrixOf(kit.units),
        actor: systemActor(OUTFIX_ID),
        tracer: tracer.tracer,
        logger: { info: () => {}, warn: () => {} },
        client: { fetch: answering.fetchAs(`system:${unit}`) },
      },
      { ...(message?.payload as object), eventId: second.eventId } as never
    )
    expect(outcome).toMatchObject({ status: 'sent' })
    const span = tracer.spans.find(s => s.name === `integrations.outbound ${OUTFIX_ID}.thing`)
    expect(span?.attributes).toMatchObject({
      'rocketflare.integration.id': OUTFIX_ID,
      'rocketflare.integration.acting_as': `system:${unit}`,
      'rocketflare.integration.event_ids': second.eventId,
      'rocketflare.integration.outbound_key': 'thing',
      'rocketflare.integration.connection_id': a.connections[OUTFIX_ID],
    })
    expect(span?.ended).toBe(true)
    // The client's own call span says the same.
    expect(
      tracer.spans.some(s => s.attributes['rocketflare.integration.acting_as'] === `system:${unit}`)
    ).toBe(true)
    expect(answering.callsAs(`system:${unit}`)).toHaveLength(1)
    expect(seen.map(s => s.actingAs)).toEqual([`system:${unit}`, `system:${unit}`])
    // The delivery rows keep the event ids: each leads back to its event.
    const rows = await deliveriesOf(a)
    expect(rows.map(r => r.eventId).sort()).toEqual([emitted.eventId, second.eventId].sort())
    const original = rows.find(r => r.eventId === emitted.eventId)
    expect(seen[0]).toMatchObject({ eventId: emitted.eventId, deliveryId: original?.id })
  })

  it('R4: the queued job carries ids only, and the delivery leads to the event the agents and the activity see', async () => {
    const a = await organisation()
    await switchOn(a)
    const emitted = await emit(a, { text: SECRET_IN_EVENT })
    await deliverEvents(env, db)
    const queued = stubs(env).queue.messages.map(m => m.body as { type: string; payload: object })
    const outbound = queued.filter(m => m.type === 'integrations.outbound')
    expect(outbound).toHaveLength(1)
    expect(outbound[0]?.payload).toEqual({
      tenantId: a.tenantId,
      integrationId: OUTFIX_ID,
      key: 'thing',
      eventId: emitted.eventId,
      connectionId: a.connections[OUTFIX_ID],
    })
    expect(JSON.stringify(queued)).not.toContain(SECRET_IN_EVENT)
    await settle()
    const [row] = await deliveriesOf(a)
    const [event] = await db
      .select()
      .from(pluginEvents)
      .where(eq(pluginEvents.id, row?.eventId ?? ''))
    expect(event).toMatchObject({ name: OUTFIX_EVENT, tenantId: a.tenantId })
    // The log an admin reads names the event: the thread back to what happened.
    expect(
      JSON.stringify(await page(await call(a.admin.cookie, 'GET', '/outbound/deliveries')))
    ).toContain(emitted.eventId)
  })
})

describe('the hourly health task', () => {
  it('announces what it tells the managers: a credential about to expire', async () => {
    const a = await organisation()
    await db
      .update(integrationConnections)
      .set({ credentialExpiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000) })
      .where(eq(integrationConnections.id, a.connections[OUTFIX_ID] ?? ''))
    const ctx = createExecutionContext()
    const reports = await runCron('16 * * * *', env, ctx, {
      tasks: ['integrationsHealth'],
      tenants: [a.tenantId],
    })
    await waitOnExecutionContext(ctx)
    expect(reports).toMatchObject([{ task: 'integrationsHealth', status: 'ok' }])
    const told = await db.select().from(notifications).where(eq(notifications.tenantId, a.tenantId))
    expect(new Set(told.map(n => n.userId))).toEqual(new Set([a.owner.user.id, a.admin.user.id]))
    const announced = await announcedTo(db, a.tenantId)
    expect(new Set(announced.map(e => e.payload))).toEqual(
      new Set(told.map(n => ({ notificationId: n.id, userId: n.userId, type: n.type })))
    )
  })
})
