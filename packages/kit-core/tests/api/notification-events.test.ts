/**
 * `kit.notification.created` (`events/internal/notification-events.ts`), from `notify` and
 * `notifyMany` to the subscriber:
 *
 * - one event per person, ids and type only, delivered to `eventHandlers` through the real consumer;
 * - after the commit: a rollback, a savepoint's included, drops the nudge and the event, and a
 *   transaction run again announces its last run only (`acceptInvitation` may run its own twice);
 * - best effort: a queue that fails, or none, is a log line, and the notification stands;
 * - nobody subscribes, no row and no statement; many people, one insert and one batch;
 * - never an agent's trigger or an outbound webhook, and never another organisation's rows;
 * - the kit-core producers: an accepted invitation and a decided access request, through the routes.
 */
import { createApp } from '@kit-app/api/index'
import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { notifications, pluginEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import {
  createTestEnv,
  stubs,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenant,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue, testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { statementRecorder } from '@rocketflare/kit-testkit/fixtures/statements'
import {
  announcedTo,
  NOTIFICATION_LISTENER_SUBSCRIBER,
  notificationListener,
} from '@rocketflare/kit-testkit/internal/notification-listener'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { KitDatabase } from '../../src/db/client'
import { tenantDatabase } from '../../src/db/client'
import { handleEventDeliver } from '../../src/events/event-deliver'
import { notificationAnnouncer } from '../../src/events/internal/notification-events'
import type { DeliveredEvent } from '../../src/events/internal/types'
import { ensureAccessRequest } from '../../src/identity/admission'
import { notify, notifyMany } from '../../src/notifications/notifications'
import { acceptInvitation, createInvitation } from '../../src/org/invitations'
import { roleMatrixOf } from '../../src/permissions/internal/abilities'
import type { RealtimeHub } from '../../src/platform/types'
import { collectingRealtime } from '../../src/realtime/internal/realtime'
import type { CoreUnit } from '../../src/units/units'

vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const LISTENING: readonly CoreUnit[] = [...kit.units, notificationListener()]
const TEXT = { title: 'secret title', body: 'secret body', data: { runId: 'secret-run' } }

/** A handle over the test's queue, its hub recorded as `<user ids>:<event type>`. */
function handleFor(
  env: TestEnv,
  over: { units?: readonly CoreUnit[]; jobs?: unknown; db?: KitDatabase } = {}
) {
  const nudged: string[] = []
  const hub = {
    toTenant: async () => {},
    toUser: async (_t: string, userId: string, e: { type: string }) =>
      void nudged.push(`${userId}:${e.type}`),
    toUsers: async (_t: string, userIds: string[], e: { type: string }) =>
      void nudged.push(`${userIds.join('+')}:${e.type}`),
    closeSockets: async () => {},
  } as unknown as RealtimeHub
  const error = vi.fn()
  const jobs = 'jobs' in over ? over.jobs : testPlatform(env).jobs
  const realtime = collectingRealtime(
    hub,
    notificationAnnouncer(() => ({
      db: over.db ?? db,
      platform: { jobs: jobs as never },
      units: over.units ?? LISTENING,
      logger: { error },
    }))
  )
  return { realtime, nudged, error }
}

const inboxOf = (tenantId: string) =>
  db.select().from(notifications).where(eq(notifications.tenantId, tenantId))

const queued = (env: TestEnv) =>
  stubs(env).queue.messages.map(m => m.body as { type: string; payload: Record<string, string> })

describe('what a subscriber is told', () => {
  it('is the notification, the person and the type, and nothing the notification says', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { realtime, nudged } = handleFor(env)
    await notify(
      db,
      { tenantId: tenant.id, userId: user.id, type: 'thing.done', ...TEXT },
      realtime
    )
    await realtime.flush()

    const [row] = await inboxOf(tenant.id)
    const [event, ...more] = await announcedTo(db, tenant.id)
    expect(more).toEqual([])
    expect(event?.payload).toEqual({ notificationId: row?.id, userId: user.id, type: 'thing.done' })
    expect(event).toMatchObject({ source: 'kit:core', dispatchedAt: expect.any(Date) })
    expect(queued(env)).toMatchObject([
      {
        type: 'event.deliver',
        payload: {
          tenantId: tenant.id,
          eventId: event?.id,
          subscriber: NOTIFICATION_LISTENER_SUBSCRIBER,
        },
      },
    ])
    expect(JSON.stringify([event, queued(env)])).not.toContain('secret')
    expect(nudged).toEqual([`${user.id}:notification.created`])

    // Delivered as the queue's consumer delivers it.
    const heard: DeliveredEvent[] = []
    const units = [...kit.units, notificationListener(e => void heard.push(e))]
    const job = queued(env)[0] as never
    await handleEventDeliver(job, { ...makeJobCtx({ db, env }), units } as never)
    expect(heard).toMatchObject([{ tenantId: tenant.id, payload: event?.payload }])
  })

  it('keeps two organisations apart: each event is in its own, whatever the handle is scoped to', async () => {
    const env = createTestEnv()
    const one = await createTestTenantWithUser(db, 'member')
    const two = await createTestTenantWithUser(db, 'member')
    // As under row-level security: a handle that only sees the first organisation.
    const { realtime, error } = handleFor(env, { db: tenantDatabase(db, one.tenant.id, 'enforce') })
    for (const { tenant, user } of [one, two]) {
      await notify(db, { tenantId: tenant.id, userId: user.id, type: 't', title: 't' }, realtime)
    }
    await realtime.flush()
    expect(error).not.toHaveBeenCalled()
    for (const { tenant, user } of [one, two]) {
      const events = await announcedTo(db, tenant.id)
      expect(events.map(e => (e.payload as { userId: string }).userId)).toEqual([user.id])
      const mine = queued(env).filter(m => m.payload.eventId === events[0]?.id)
      expect(mine.map(m => m.payload.tenantId)).toEqual([tenant.id])
    }
  })

  it('never goes to an agent trigger or a webhook, whose work may notify again', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const derived = {
      id: 'derived',
      kind: 'kit',
      eventSubscribers: () =>
        ['trigger:some-agent:0', 'outbound:some-vendor:thing'].map(id => ({
          id,
          event: 'kit.notification.created',
          deliver: async () => {},
        })),
    } as unknown as CoreUnit
    const { realtime } = handleFor(env, { units: [...kit.units, derived] })
    await notify(db, { tenantId: tenant.id, userId: user.id, type: 't', title: 't' }, realtime)
    await realtime.flush()
    expect(await announcedTo(db, tenant.id)).toEqual([])
    expect(queued(env)).toEqual([])
  })
})

describe('after the commit', () => {
  it('a transaction holds the nudge and the event until it has committed', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { realtime, nudged } = handleFor(env)
    const input = { tenantId: tenant.id, userId: user.id, type: 't', title: 't' }
    await db.transaction(async tx => {
      await notify(tx, input, realtime)
      await notifyMany(tx, [user.id], input, realtime)
      await realtime.flush()
      expect(nudged).toEqual([])
      expect(queued(env)).toEqual([])
    })
    await realtime.flush()
    expect(nudged).toHaveLength(2)
    expect(await announcedTo(db, tenant.id)).toHaveLength(2)
  })

  it('a rollback sends nothing, and running it again sends the last run once', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { realtime, nudged } = handleFor(env)
    const input = { tenantId: tenant.id, userId: user.id, type: 't', title: 't' }
    const work = (fail: boolean) =>
      db.transaction(async tx => {
        await notify(tx, input, realtime)
        await notifyMany(tx, [user.id], input, realtime)
        if (fail) throw new Error('rolled back')
      })
    await expect(work(true)).rejects.toThrow('rolled back')
    await realtime.flush()
    expect(nudged).toEqual([])
    expect(queued(env)).toEqual([])
    expect(await announcedTo(db, tenant.id)).toEqual([])

    await work(false)
    await realtime.flush()
    const rows = await inboxOf(tenant.id)
    const events = await announcedTo(db, tenant.id)
    expect(rows).toHaveLength(2)
    expect(
      events.map(e => (e.payload as { notificationId: string }).notificationId).sort()
    ).toEqual(rows.map(r => r.id).sort())
  })

  it('a savepoint waits for the transaction around it, and drops its own when it rolls back', async () => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { realtime } = handleFor(env)
    const tell = (tx: KitDatabase, type: string) =>
      notify(tx, { tenantId: tenant.id, userId: user.id, type, title: 't' }, realtime)
    await db.transaction(async tx => {
      await tx.transaction(async inner => tell(inner, 'kept'))
      await tx
        .transaction(async inner => {
          await tell(inner, 'dropped')
          throw new Error('savepoint')
        })
        .catch(() => {})
      await realtime.flush()
      expect(queued(env)).toEqual([])
    })
    await realtime.flush()
    const events = await announcedTo(db, tenant.id)
    expect(events.map(e => (e.payload as { type: string }).type)).toEqual(['kept'])
  })
})

describe('best effort', () => {
  const failing = {
    contracts: {},
    send: async () => {
      throw new Error('queue down')
    },
    sendBatch: async () => {
      throw new Error('queue down')
    },
  }
  it.each([
    ['fails', failing],
    ['is missing', null],
  ])('a queue that %s is a log line: the notification stands and is nudged', async (_, jobs) => {
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { realtime, nudged, error } = handleFor(env, { jobs })
    await notify(db, { tenantId: tenant.id, userId: user.id, type: 't', ...TEXT }, realtime)
    await realtime.flush()
    expect(await inboxOf(tenant.id)).toHaveLength(1)
    expect(nudged).toHaveLength(1)
    expect(error).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret')
  })

  it('the request that notified answers as it would have', async () => {
    const env = createTestEnv()
    const { accept, tenant } = await invited(env)
    stubs(env).queue.sendBatch = async () => {
      throw new Error('queue down')
    }
    expect((await accept()).status).toBe(200)
    expect(await inboxOf(tenant.id)).toHaveLength(1)
  })
})

describe('what it costs', () => {
  async function statementsOf(units: readonly CoreUnit[], people: number) {
    const env = createTestEnv()
    const tenant = await createTestTenant(db)
    const users = await Promise.all(Array.from({ length: people }, () => createTestUser(db)))
    const { instrument, statements } = statementRecorder()
    const handle = cloudflareDatabase(env, loadConfig(env), registeredSchema, { instrument })
    try {
      const { realtime } = handleFor(env, { units, db: handle.db })
      await notifyMany(
        handle.db,
        users.map(u => u.id),
        { tenantId: tenant.id, type: 't', title: 't' },
        realtime
      )
      await realtime.flush()
    } finally {
      await handle.close()
    }
    return { env, tenant, statements: statements.map(s => s.split(' ').slice(0, 3).join(' ')) }
  }

  it('nobody subscribes: the insert alone, no event row and no delivery', async () => {
    const { env, tenant, statements } = await statementsOf(kit.units, 12)
    expect(statements).toEqual(['insert into "notifications"'])
    expect(await announcedTo(db, tenant.id)).toEqual([])
    expect(queued(env)).toEqual([])
  })

  it('one subscriber: two more statements and one batch, for one person or for many', async () => {
    const { env, tenant, statements } = await statementsOf(LISTENING, 12)
    const cost = [
      'insert into "notifications"',
      'insert into "plugin_events"',
      'update "plugin_events" set',
    ]
    expect(statements.filter(s => !/set_config/.test(s))).toEqual(cost)
    const events = await announcedTo(db, tenant.id)
    expect(events).toHaveLength(12)
    expect(events.every(e => e.dispatchedAt !== null)).toBe(true)
    expect(new Set(queued(env).map(m => m.payload.eventId))).toEqual(new Set(events.map(e => e.id)))
    expect((await statementsOf(LISTENING, 1)).statements).toEqual(cost)
  })
})

/** An invitation in a new organisation, and its accept through an app that listens. */
async function invited(env: TestEnv) {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const email = `inv_${uniqueId().toLowerCase()}@example.test`
  const cfg = loadConfig(env)
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const { token } = await createInvitation(db, cfg, logger, new RecordingJobsQueue(), {
    tenantId: tenant.id,
    email,
    role: 'member',
    inviter: owner,
    actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
  })
  const invitee = await createTestUser(db, { email })
  const accept = async () =>
    request(
      `/api/invite/${token}/accept`,
      {
        method: 'POST',
        headers: sessionCookieHeader(await createTestSession(db, invitee.id)),
      },
      { env, app: listeningApp }
    )
  return { owner, tenant, token, invitee, accept, cfg }
}
const listeningApp = createApp(LISTENING as never)

describe('the producers in kit-core', () => {
  it('an accepted invitation: whoever invited, and each other admin', async () => {
    const env = createTestEnv()
    const { owner, tenant, accept } = await invited(env)
    const admin = await createTestUser(db)
    await linkUserToTenant(db, admin.id, tenant.id, 'admin')
    expect((await accept()).status).toBe(200)
    const events = await announcedTo(db, tenant.id)
    expect(
      events
        .map(e => e.payload as Record<string, string>)
        .map(p => `${p.type}:${p.userId}`)
        .sort()
    ).toEqual([`invitation_accepted:${owner.id}`, `member_joined:${admin.id}`].sort())
    expect(queued(env).filter(m => m.type === 'event.deliver')).toHaveLength(2)
  })

  it('an approved access request: the person who asked, from the console', async () => {
    const env = createTestEnv()
    const admin = await createTestGlobalAdmin(db)
    const requester = await createTestUser(db)
    const tenant = await createTestTenant(db)
    const asked = await ensureAccessRequest(db, { email: requester.email, userId: requester.id })
    const res = await request(
      `/api/admin/access-requests/${asked.id}/decide`,
      { method: 'POST', headers: sessionCookieHeader(await createTestSession(db, admin.id)) },
      {
        env,
        app: listeningApp,
        json: {
          decision: 'approve',
          approve: { mode: 'join', tenantId: tenant.id, role: 'member' },
        },
      }
    )
    expect(res.status).toBe(200)
    expect((await announcedTo(db, tenant.id)).map(e => e.payload)).toEqual([
      expect.objectContaining({ type: 'access_request_decided', userId: requester.id }),
    ])
  })
})

describe('acceptInvitation, whose transaction may run twice', () => {
  const acceptOn = (
    handle: KitDatabase,
    w: Awaited<ReturnType<typeof invited>>,
    realtime: ReturnType<typeof handleFor>['realtime']
  ) =>
    acceptInvitation(handle, {
      token: w.token,
      user: w.invitee as never,
      sessionId: null,
      actor: null,
      roles: roleMatrixOf(kit.units),
      emailDomains: w.cfg,
      realtime,
    })
  type Transaction = KitDatabase['transaction']
  /** `db`, whose first transaction is `first` and every later one its own. */
  function firstRun(first: (run: Transaction) => Transaction): KitDatabase {
    let runs = 0
    const own = db.transaction as unknown as Transaction
    return new Proxy(db as unknown as KitDatabase, {
      get: (target, prop) =>
        prop === 'transaction' && runs++ === 0 ? first(own) : Reflect.get(target, prop),
    })
  }

  /** The kit's own "somebody joined between our read and our write", as `acceptInvitation` throws it. */
  async function joinedMeanwhile(): Promise<unknown> {
    const env = createTestEnv()
    const w = await invited(env)
    await linkUserToTenant(db, w.invitee.id, w.tenant.id, 'member')
    let thrown: unknown
    const { realtime } = handleFor(env)
    const handle = firstRun(
      run =>
        ((fn: (tx: KitDatabase) => Promise<unknown>) =>
          run(async tx => {
            // The read misses the row that the insert then meets.
            vi.spyOn(tx.query.tenantUsers, 'findFirst').mockResolvedValue(undefined as never)
            return fn(tx).catch(err => {
              thrown = err
              throw err
            })
          })) as Transaction
    )
    const result = await acceptOn(handle, w, realtime)
    await realtime.flush()
    // The second run found them already in: nobody joined, so nobody is told.
    expect(result.joined).toBe(false)
    expect(await inboxOf(w.tenant.id)).toEqual([])
    expect(await announcedTo(db, w.tenant.id)).toEqual([])
    return thrown
  }

  it('somebody else’s write between the two runs announces nothing', async () => {
    expect(await joinedMeanwhile()).toBeInstanceOf(Error)
  })

  it('a first run that had notified and rolled back leaves one notification, one nudge, one event', async () => {
    const again = await joinedMeanwhile()
    const env = createTestEnv()
    const w = await invited(env)
    const { realtime, nudged } = handleFor(env)
    let firstNotified = 0
    const handle = firstRun(
      run =>
        ((fn: (tx: KitDatabase) => Promise<unknown>) =>
          run(async tx => {
            await fn(tx)
            const rows = await tx
              .select()
              .from(notifications)
              .where(eq(notifications.tenantId, w.tenant.id))
            firstNotified = rows.length
            throw again
          })) as Transaction
    )
    expect((await acceptOn(handle, w, realtime)).joined).toBe(true)
    await realtime.flush()
    expect(firstNotified).toBe(1)
    const [row, ...more] = await inboxOf(w.tenant.id)
    expect(more).toEqual([])
    expect(nudged).toEqual([`${w.owner.id}:notification.created`])
    expect((await announcedTo(db, w.tenant.id)).map(e => e.payload)).toEqual([
      { notificationId: row?.id, userId: w.owner.id, type: 'invitation_accepted' },
    ])
  })

  it('an accept that fails to commit announces nothing', async () => {
    const env = createTestEnv()
    const w = await invited(env)
    const { realtime, nudged } = handleFor(env)
    const handle = firstRun(
      run =>
        ((fn: (tx: KitDatabase) => Promise<unknown>) =>
          run(async tx => {
            await fn(tx)
            throw new Error('lost the connection')
          })) as Transaction
    )
    await expect(acceptOn(handle, w, realtime)).rejects.toThrow('lost the connection')
    await realtime.flush()
    expect(nudged).toEqual([])
    expect(
      await db
        .select()
        .from(pluginEvents)
        .where(and(eq(pluginEvents.tenantId, w.tenant.id)))
    ).toEqual([])
  })
})
