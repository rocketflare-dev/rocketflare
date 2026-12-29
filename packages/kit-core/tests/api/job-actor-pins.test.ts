/**
 * Pins for the actor on background work: what the job consumer, the producer and the two record
 * readers do TODAY for an envelope that carries no actor stamp (every job already in a deployed
 * queue at upgrade time, and every job a published plugin builds by hand), and for work whose
 * enqueuer still has access. Written against the kit before jobs carried an actor; they must pass
 * unchanged after it.
 *
 * "As today" for an unstamped envelope means: the job reaches its handler once, with its payload,
 * whoever enqueued it and whether or not that person is still a member — membership is never read —
 * and the handler's context carries the members it always did, plus `actor`: since 1.0 a job with
 * no stamp runs as the system actor of the unit that handles its type, so every job has one. One
 * test per kit job type.
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents, tenantUsers } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { exportAudit, recordAudit } from '@rocketflare/kit-agents/governance/audit'
import type { CoreJobType } from '@rocketflare/kit-contracts/registry/jobs'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { runCron } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { processJobsBatch } from '../../src/jobs/internal/consumer'
import { buildJobEnvelope } from '../../src/jobs/internal/producer'
import type { Logger } from '../../src/observability/logger'
import type { CoreUnit } from '../../src/units/units'

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

function fakeMessage(body: unknown) {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }
}

function batchOf(messages: ReturnType<typeof fakeMessage>[]) {
  return { queue: 'rocketflare-jobs', messages, ackAll: vi.fn(), retryAll: vi.fn() } as never
}

/** The members a job handler's context has always carried, and `actor`, which every job now has. */
const JOB_CONTEXT_KEYS = [
  'actor',
  'config',
  'contracts',
  'db',
  'env',
  'logger',
  'platform',
  'tracer',
  'units',
]

/** A valid payload for each kit job type, naming `tenantId` wherever the type carries one. */
const PAYLOADS: Record<CoreJobType, (tenantId: string) => unknown> = {
  'email.send': tenantId => ({ emailId: crypto.randomUUID(), tenantId }),
  'document.index': tenantId => ({ tenantId, documentId: crypto.randomUUID() }),
  'document.convert': tenantId => ({ tenantId, documentId: crypto.randomUUID() }),
  'document.reembed': tenantId => ({ tenantId, model: '@cf/baai/bge-m3' }),
  'chat.compact': tenantId => ({ tenantId, conversationId: crypto.randomUUID() }),
  'tenant.purge': tenantId => ({ tenantId, tenantSlug: 'pin' }),
  'event.deliver': tenantId => ({
    tenantId,
    eventId: crypto.randomUUID(),
    subscriber: 'app:pin',
  }),
  'knowledge.extract': tenantId => ({ tenantId, documentId: crypto.randomUUID() }),
  'knowledge.backfill': tenantId => ({ tenantId }),
  'document.contextualize': tenantId => ({ tenantId, documentId: crypto.randomUUID() }),
  'integrations.inbox': tenantId => ({ tenantId, inboxId: crypto.randomUUID() }),
  'integrations.list-tools': tenantId => ({
    tenantId,
    integrationId: 'pin',
    connectionId: crypto.randomUUID(),
  }),
  'integrations.outbound': tenantId => ({
    tenantId,
    integrationId: 'pin',
    key: 'pin',
    eventId: crypto.randomUUID(),
    connectionId: crypto.randomUUID(),
  }),
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('an unstamped envelope is dispatched as it always was', () => {
  for (const type of Object.keys(PAYLOADS) as CoreJobType[]) {
    it(`${type}: reaches its handler once, acked, with the old context, after its enqueuer left`, async () => {
      // The person who "enqueued" it is removed before the job runs: an unstamped envelope never
      // reads membership, so the job runs whatever happened to them.
      const { tenant, user } = await createTestTenantWithUser(db, 'owner')
      const member = await createTestUser(db)
      await linkUserToTenant(db, member.id, tenant.id, 'admin')
      const payload = PAYLOADS[type](tenant.id) as object
      const envelope = buildJobEnvelope({ type, payload } as never)
      await db
        .delete(tenantUsers)
        .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, member.id)))
      expect(user.id).toBeTruthy()

      const seen: { job: unknown; keys: string[]; actor: unknown }[] = []
      // A later unit's handler wins a collision (`jobDispatchOf`); a kit-kind spy keeps ownership.
      const spy: CoreUnit = {
        id: 'pin-spy',
        kind: 'kit',
        jobHandlers: {
          [type]: async (job: unknown, ctx: object) => {
            seen.push({
              job,
              keys: Object.keys(ctx).sort(),
              actor: (ctx as { actor?: unknown }).actor,
            })
          },
        },
      } as never
      const env = createTestEnv()
      const message = fakeMessage(envelope)
      await processJobsBatch(batchOf([message]), {
        env,
        config: loadConfig(env),
        logger: fakeLogger(),
        platform: testPlatform(env),
        units: [...kit.units, spy],
        contracts: kit.contracts,
        createDb: () => ({ db, close: async () => {} }),
      })
      expect(message.ack).toHaveBeenCalledTimes(1)
      expect(message.retry).not.toHaveBeenCalled()
      expect(seen).toHaveLength(1)
      expect(seen[0]?.job).toMatchObject({ type, payload })
      expect(seen[0]?.job).toMatchObject({ type, payload: { tenantId: tenant.id } })
      expect(seen[0]?.keys).toEqual(JOB_CONTEXT_KEYS)
      // The unit that owns the type, on nobody's behalf: the stamp named nobody.
      expect(seen[0]?.actor).toMatchObject({ kind: 'system' })
      expect(seen[0]?.actor).not.toHaveProperty('onBehalfOf')
    })
  }
})

describe('work whose enqueuer still has access', () => {
  it('an invitation by an admin queues email.send, and consuming it sends the mail', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const admin = await createTestUser(db)
    await linkUserToTenant(db, admin.id, tenant.id, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id, tenant.id))
    const env = createTestEnv({ RESEND_API_KEY: '' })
    const email = `pin_${uniqueId().toLowerCase()}@example.test`
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { json: { email, role: 'member' }, env }
    )
    expect(res.status).toBe(201)
    const queued = stubs(env).queue.messages.filter(
      m => (m.body as { type?: string }).type === 'email.send'
    )
    expect(queued).toHaveLength(1)
    expect(queued[0]?.body).toMatchObject({
      type: 'email.send',
      payload: { emailId: expect.any(String), tenantId: tenant.id },
    })

    const logger = fakeLogger()
    const message = fakeMessage(queued[0]?.body)
    await processJobsBatch(batchOf([message]), {
      env,
      config: loadConfig(env),
      logger,
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    })
    expect(message.ack).toHaveBeenCalledTimes(1)
    const lines = logger.info.mock.calls.map(a => a.filter(x => typeof x === 'string').join(' '))
    expect(lines.join('\n')).toContain(`[email:dev] To: ${email}`)
  })
})

describe('what the record readers answer', () => {
  it('GET /api/activity answers each item with the same members', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    await db.insert(activityEvents).values({
      tenantId: tenant.id,
      userId: user.id,
      type: 'pin.read',
      subjectType: 'Pin',
      subjectId: 'p1',
      metadata: { a: 1 },
    })
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request('/api/activity?type=pin.read', { headers: cookie })
    expect(res.status).toBe(200)
    const body = await json<{ items: Record<string, unknown>[] }>(res)
    expect(body.items).toHaveLength(1)
    // The three actor members are the readers' one addition since these pins were written.
    expect(Object.keys(body.items[0] ?? {}).sort()).toEqual([
      'actor',
      'actorKind',
      'actorUnit',
      'actorVia',
      'createdAt',
      'id',
      'metadata',
      'subjectId',
      'subjectType',
      'tenantId',
      'type',
      'userId',
    ])
  })

  it('the audit export writes each event with the same members', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    await recordAudit(db as never, {
      tenantId: tenant.id,
      type: 'run.settled',
      actorUserId: user.id,
      actor: null,
      data: { status: 'succeeded' },
    })
    const events: Record<string, unknown>[] = []
    await exportAudit(db as never, tenant.id, {} as never, async e => {
      events.push(e as never)
    })
    expect(events).toHaveLength(1)
    // The three actor members are the export's one addition since these pins were written.
    expect(Object.keys(events[0] ?? {}).sort()).toEqual([
      'actorEmail',
      'actorKind',
      'actorUnit',
      'actorUserId',
      'actorVia',
      'agentKey',
      'at',
      'data',
      'domain',
      'id',
      'runId',
      'type',
    ])
  })
})

describe('cron ticks run every task as they always did', () => {
  // Every expression the kit's units schedule in this app (an app may move one: the agent sweep's
  // `sweepCron`), never a fixed list of the kit's defaults.
  const kitCrons = [
    ...new Set(
      kit.units
        .filter(unit => unit.kind === 'kit')
        .flatMap(unit => Object.keys(unit.scheduledTasks ?? {}))
    ),
  ]
  for (const cron of kitCrons) {
    it(`${cron}: every kit task reports ok`, async () => {
      const ctx = createExecutionContext()
      // The kit units' tasks: an installed plugin's task on the same expression is its own to test.
      const tasks = kit.units
        .filter(unit => unit.kind === 'kit')
        .flatMap(unit => (unit.scheduledTasks?.[cron] ?? []).map(task => task.name))
      const reports = await runCron(cron, createTestEnv(), ctx, { tasks })
      await waitOnExecutionContext(ctx)
      expect(reports.length).toBeGreaterThan(0)
      expect(reports.filter(r => r.status !== 'ok').map(r => r.task)).toEqual([])
    })
  }
})
