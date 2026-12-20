/**
 * Who a job runs as: the stamp its producer leaves on the envelope, and what the consumer makes of
 * it (`services/job-actor.ts`, `api/queues/jobs.ts`). One test per case. What an UNSTAMPED
 * envelope does is pinned separately, in `job-actor-pins.test.ts`, against the kit before stamps.
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents, auditEvents, pluginEvents, tenantUsers, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { recordAudit } from '@rocketflare/kit-agents/governance/audit'
import { runActor } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/registry/agents'
import type { CoreJobType, JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  type TestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { receiveEmail, runCron } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeActivity } from '../../src/activity/internal/activity-writer'
import type { JobContext } from '../../src/jobs/internal/consumer'
import { processJobsBatch } from '../../src/jobs/internal/consumer'
import {
  jobsActingAs,
  LOST_ACCESS_POLICY,
  platformActingAs,
  platformReplacingStampAs,
} from '../../src/jobs/internal/job-actor'
import { buildJobEnvelope } from '../../src/jobs/internal/producer'
import type { ScheduledTask } from '../../src/jobs/internal/scheduled'
import type { Logger } from '../../src/observability/logger'
import { PUBLIC_ACTOR, personActor } from '../../src/permissions/internal'
import { systemActor } from '../../src/permissions/internal/system-actor'
import type { Platform } from '../../src/platform/types'
import { type CoreUnit, KIT_UNIT_IDS } from '../../src/units/units'

const db = setupTestDatabase()

afterEach(() => {
  vi.restoreAllMocks()
})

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

/** What a spy handler saw: the job, its context's actor, and the context itself. */
interface Seen {
  job: JobEnvelope
  ctx: JobContext
}

/**
 * Consume `envelope` with a kit-kind spy handling `type` (a later unit's handler wins a collision,
 * ownership stays the kit's). Answers what the spy saw, the message and the drop hook's calls.
 */
async function consume(
  envelope: unknown,
  type: CoreJobType,
  options: {
    env?: TestEnv
    lostAccess?: 'refuse' | 'run-as-system'
    onSeen?: (s: Seen) => Promise<void>
  } = {}
) {
  const seen: Seen[] = []
  const dropped = vi.fn(async () => {})
  const spy: CoreUnit = {
    id: 'actor-spy',
    kind: 'kit',
    jobHandlers: {
      [type]: async (job: JobEnvelope, ctx: JobContext) => {
        seen.push({ job, ctx })
        await options.onSeen?.({ job, ctx })
      },
    },
  } as never
  // The drop hook is the owning unit's (the first that handles the type): watch it, keeping its own.
  const owner = kit.units.find(u => u.jobHandlers && type in u.jobHandlers)
  const original = owner?.onJobDropped
  const watched = owner && {
    ...owner,
    onJobDropped: async (...args: Parameters<NonNullable<CoreUnit['onJobDropped']>>) => {
      dropped()
      await original?.(...args)
    },
  }
  const units = [...kit.units.map(u => (u === owner ? watched : u)), spy] as CoreUnit[]
  const env = options.env ?? createTestEnv()
  const logger = fakeLogger()
  const message = fakeMessage(envelope)
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages: [message], ackAll: vi.fn(), retryAll: vi.fn() } as never,
    {
      env,
      config: loadConfig(env),
      logger,
      platform: testPlatform(env),
      units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
      ...(options.lostAccess && { lostAccess: options.lostAccess }),
    }
  )
  return { seen, message, dropped, logger, env }
}

/** A `chat.compact` envelope for `tenantId`, stamped with `stamp`. */
function compactJob(tenantId: string, stamp?: JobEnvelope['actor']): JobEnvelope {
  const job = buildJobEnvelope({
    type: 'chat.compact',
    payload: { tenantId, conversationId: crypto.randomUUID() },
  } as never)
  return (stamp ? { ...job, actor: stamp } : job) as JobEnvelope
}

const refusals = (tenantId: string) =>
  db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, 'job.refused')))

async function removeMember(tenantId: string, userId: string) {
  await db
    .delete(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
}

describe('the lost-access policy', () => {
  it('is refuse', () => {
    expect(LOST_ACCESS_POLICY).toBe('refuse')
  })
})

describe('the consumer reads the stamp', () => {
  it('a person stamp runs as that person, re-derived now: their current role, not the stamp’s', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'admin')
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: member.id,
      via: 'session',
      tenantId: tenant.id,
    })
    // Demoted between enqueue and run: the job sees who they are now.
    await db
      .update(tenantUsers)
      .set({ role: 'member' })
      .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, member.id)))
    const { seen, message } = await consume(job, 'chat.compact')
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.ctx.actor).toMatchObject({
      kind: 'person',
      via: 'session',
      userId: member.id,
      tenantId: tenant.id,
      role: 'member',
    })
  })

  it('a person who lost access: refused, acked, dropped, and a job.refused row written', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: member.id,
      via: 'apiKey',
      tenantId: tenant.id,
    })
    await removeMember(tenant.id, member.id)
    const { seen, message, dropped } = await consume(job, 'chat.compact')
    expect(seen).toEqual([])
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(message.retry).not.toHaveBeenCalled()
    expect(dropped).toHaveBeenCalledTimes(1)
    const rows = await refusals(tenant.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      userId: member.id,
      subjectType: 'Job',
      subjectId: job.id,
      actorKind: 'system',
      actorUnit: KIT_UNIT_IDS.core,
      actorVia: null,
      metadata: {
        jobType: 'chat.compact',
        reason: 'enqueuer_lost_access',
        enqueuedBy: member.id,
        via: 'apiKey',
      },
    })
  })

  it('a blocked person is refused', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, user.id))
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: user.id,
      via: 'session',
      tenantId: tenant.id,
    })
    const { seen } = await consume(job, 'chat.compact')
    expect(seen).toEqual([])
    expect(await refusals(tenant.id)).toHaveLength(1)
  })

  it('a deleted person is refused, the row naming them in its metadata only', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const gone = await createTestUser(db)
    await linkUserToTenant(db, gone.id, tenant.id, 'member')
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: gone.id,
      via: 'session',
      tenantId: tenant.id,
    })
    await db.delete(users).where(eq(users.id, gone.id))
    const { seen } = await consume(job, 'chat.compact')
    expect(seen).toEqual([])
    const [row] = await refusals(tenant.id)
    expect(row).toMatchObject({ userId: null, metadata: { enqueuedBy: gone.id } })
  })

  it('a stamp from tenant A does not carry into a job addressed to tenant B', async () => {
    const { tenant: a, user } = await createTestTenantWithUser(db, 'owner')
    const { tenant: b } = await createTestTenantWithUser(db, 'owner')
    // A member of A only; the stamp says A, the payload says B.
    const job = compactJob(b.id, {
      kind: 'person',
      userId: user.id,
      via: 'session',
      tenantId: a.id,
    })
    const { seen } = await consume(job, 'chat.compact')
    expect(seen).toEqual([])
    expect(await refusals(b.id)).toHaveLength(1)
    expect(await refusals(a.id)).toEqual([])
  })

  it('a global admin is accepted in a tenant they are not a member of', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const admin = await createTestUser(db, { isGlobalAdmin: true })
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: admin.id,
      via: 'session',
      tenantId: null,
    })
    const { seen } = await consume(job, 'chat.compact')
    expect(seen[0]?.ctx.actor).toMatchObject({ kind: 'person', userId: admin.id, role: null })
  })

  it('the alternative policy runs it as its unit, on the person’s behalf, with no refusal row', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: member.id,
      via: 'session',
      tenantId: tenant.id,
    })
    await removeMember(tenant.id, member.id)
    const { seen, dropped } = await consume(job, 'chat.compact', { lostAccess: 'run-as-system' })
    expect(seen[0]?.ctx.actor).toEqual({
      // `chat.compact` is the chat unit's job, so it runs as that unit.
      kind: 'system',
      unit: KIT_UNIT_IDS.chat,
      onBehalfOf: member.id,
    })
    expect(dropped).not.toHaveBeenCalled()
    expect(await refusals(tenant.id)).toEqual([])
  })

  it('no stamp runs as the system actor of the unit that handles the type: a job always has one', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { seen, message } = await consume(compactJob(tenant.id), 'chat.compact')
    const owner = kit.units.find(u => u.jobHandlers && 'chat.compact' in u.jobHandlers)
    expect(owner?.id).toBeTruthy()
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(seen[0]?.ctx.actor).toEqual({ kind: 'system', unit: owner?.id })
  })

  it('a system stamp runs as that unit’s system actor and reads no membership', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const job = compactJob(tenant.id, { kind: 'system', unit: 'kit:ai' })
    const { seen } = await consume(job, 'chat.compact')
    expect(seen[0]?.ctx.actor).toEqual({ kind: 'system', unit: 'kit:ai' })
    expect(seen[0]?.ctx.actor).not.toHaveProperty('userId')
  })

  for (const type of ['tenant.purge', 'event.deliver'] as const) {
    it(`${type}: a person stamp never gates it; it runs as its unit on their behalf`, async () => {
      const { tenant } = await createTestTenantWithUser(db, 'owner')
      const member = await createTestUser(db)
      await linkUserToTenant(db, member.id, tenant.id, 'member')
      const payloads = {
        'tenant.purge': { tenantId: tenant.id, tenantSlug: 'x' },
        'event.deliver': { tenantId: tenant.id, eventId: crypto.randomUUID(), subscriber: 'x' },
      }
      const job = {
        ...buildJobEnvelope({ type, payload: payloads[type] } as never),
        actor: { kind: 'person', userId: member.id, via: 'session', tenantId: tenant.id },
      }
      await removeMember(tenant.id, member.id)
      const { seen } = await consume(job, type)
      expect(seen).toHaveLength(1)
      expect(seen[0]?.ctx.actor).toEqual({
        kind: 'system',
        unit: KIT_UNIT_IDS.core,
        onBehalfOf: member.id,
      })
      expect(await refusals(tenant.id)).toEqual([])
    })
  }

  it('a malformed stamp fails the envelope like any malformed field', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const job = { ...compactJob(tenant.id), actor: { kind: 'person', userId: 'nobody' } }
    const { seen, message } = await consume(job, 'chat.compact')
    expect(seen).toEqual([])
    expect(message.ack).toHaveBeenCalledTimes(1)
  })
})

describe('the producer stamps', () => {
  it('a job enqueued by a request carries its person, the session as how', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const admin = await createTestUser(db)
    await linkUserToTenant(db, admin.id, tenant.id, 'admin')
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id, tenant.id))
    const env = createTestEnv({ RESEND_API_KEY: '' })
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { json: { email: `a1_${uniqueId().toLowerCase()}@example.test`, role: 'member' }, env }
    )
    expect(res.status).toBe(201)
    const [queued] = stubs(env).queue.messages
    expect((queued?.body as JobEnvelope | undefined)?.actor).toEqual({
      kind: 'person',
      userId: admin.id,
      via: 'session',
      tenantId: tenant.id,
    })
  })

  it('a job enqueued on an API key carries its person, the key as how', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const { key } = await createTestApiKey(db, tenant.id, user.id)
    const env = createTestEnv({ RESEND_API_KEY: '' })
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: { Authorization: `Bearer ${key}` } },
      { json: { email: `a1_${uniqueId().toLowerCase()}@example.test`, role: 'member' }, env }
    )
    expect(res.status).toBe(201)
    const [queued] = stubs(env).queue.messages
    expect((queued?.body as JobEnvelope | undefined)?.actor).toMatchObject({
      kind: 'person',
      userId: user.id,
      via: 'apiKey',
    })
  })

  it('a job a job enqueues carries its unit’s system stamp, whoever the first one ran as', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const job = compactJob(tenant.id, {
      kind: 'person',
      userId: user.id,
      via: 'session',
      tenantId: tenant.id,
    })
    await consume(job, 'chat.compact', {
      env,
      onSeen: async ({ ctx }) => {
        await ctx.platform.jobs?.send(
          buildJobEnvelope({
            type: 'tenant.purge',
            payload: { tenantId: tenant.id, tenantSlug: 'x' },
          } as never)
        )
      },
    })
    const sent = stubs(env).queue.messages.map(m => (m.body as JobEnvelope).actor)
    expect(sent).toEqual([{ kind: 'system', unit: KIT_UNIT_IDS.chat }])
  })

  it('a cron task runs as the unit that registered it, and stamps what it enqueues', async () => {
    const seen: unknown[] = []
    const task: ScheduledTask = {
      name: 'actor-probe',
      allTenants: true,
      run: async ctx => {
        seen.push(ctx.actor)
        await ctx.platform.jobs?.send(
          buildJobEnvelope({
            type: 'tenant.purge',
            payload: { tenantId: crypto.randomUUID(), tenantSlug: 'x' },
          } as never)
        )
      },
    }
    const env = createTestEnv()
    const ctx = createExecutionContext()
    // Registered under the agents unit: its system actor runs it.
    const agentsUnit = kit.units.find(u => u.id === KIT_UNIT_IDS.agents) as CoreUnit
    const units = kit.units.map(u =>
      u === agentsUnit ? { ...u, scheduledTasks: { ...u.scheduledTasks, '7 7 * * *': [task] } } : u
    )
    const { dispatchScheduled } = await import('../../src/jobs/internal/scheduled')
    const { testHost } = await import('@rocketflare/kit-testkit/fixtures/entry-points')
    const { invocationOf } = await import(
      '@rocketflare/kit-platform-cloudflare/internal/invocation'
    )
    const host = { ...testHost, units, contracts: testHost.contracts }
    const reports = await dispatchScheduled(host, invocationOf(host, env, ctx), '7 7 * * *')
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => r.status)).toEqual(['ok'])
    expect(seen).toEqual([{ kind: 'system', unit: KIT_UNIT_IDS.agents }])
    expect(stubs(env).queue.messages.map(m => (m.body as JobEnvelope).actor)).toEqual([
      { kind: 'system', unit: KIT_UNIT_IDS.agents },
    ])
  })

  it('a task in a registry no unit holds runs as kit-core', async () => {
    const seen: unknown[] = []
    const ctx = createExecutionContext()
    await runCron('9 9 * * *', createTestEnv(), ctx, {
      registry: {
        '9 9 * * *': [{ name: 'loose', allTenants: true, run: async c => void seen.push(c.actor) }],
      },
    })
    await waitOnExecutionContext(ctx)
    expect(seen).toEqual([{ kind: 'system', unit: KIT_UNIT_IDS.core }])
  })

  it('an inbound email runs as the system actor of its handler’s unit', async () => {
    const seen: unknown[] = []
    const message = {
      to: 'probe@example.com',
      from: 'sender@example.com',
      headers: new Headers(),
      raw: new Response('x').body,
      rawSize: 1,
      setReject: vi.fn(),
      forward: vi.fn(),
      reply: vi.fn(),
    }
    const ctx = createExecutionContext()
    await receiveEmail(message as never, createTestEnv(), ctx, [
      { localPart: 'probe', name: 'probe', handle: async (_m, c) => void seen.push(c.actor) },
    ])
    await waitOnExecutionContext(ctx)
    expect(seen).toEqual([{ kind: 'system', unit: KIT_UNIT_IDS.core }])
  })

  it('an envelope never takes a stamp from its input', () => {
    const forged = {
      type: 'tenant.purge',
      payload: { tenantId: crypto.randomUUID(), tenantSlug: 'x' },
      actor: { kind: 'system', unit: 'kit:core' },
    }
    expect(buildJobEnvelope(forged as never)).not.toHaveProperty('actor')
  })

  it('a stamping producer overwrites any stamp the body carries', async () => {
    const sent: JobEnvelope[] = []
    const jobs = {
      contracts: kit.contracts,
      send: async (body: JobEnvelope) => void sent.push(body),
      sendBatch: async () => {},
    } as never
    const userId = crypto.randomUUID()
    const person = personActor('session', { userId, tenantId: null, role: null, groupIds: [] })
    await jobsActingAs(jobs, person).send({
      ...buildJobEnvelope({
        type: 'tenant.purge',
        payload: { tenantId: userId, tenantSlug: 'x' },
      } as never),
      actor: { kind: 'system', unit: 'kit:core' },
    })
    expect(sent[0]?.actor).toEqual({ kind: 'person', userId, via: 'session', tenantId: null })
  })

  /** A recording producer, and what `make` laid over it sends for one job. */
  async function stampSent(make: (jobs: never) => { send(body: JobEnvelope): Promise<unknown> }) {
    const sent: JobEnvelope[] = []
    const jobs = {
      contracts: kit.contracts,
      send: async (body: JobEnvelope) => void sent.push(body),
      sendBatch: async () => {},
    } as never
    await make(jobs).send(
      buildJobEnvelope({
        type: 'tenant.purge',
        payload: { tenantId: crypto.randomUUID(), tenantSlug: 'x' },
      } as never)
    )
    return sent.map(body => body.actor)
  }
  const userId = '11111111-1111-4111-8111-111111111111'
  const requester = () =>
    personActor('session', { userId, tenantId: null, role: null, groupIds: [] })
  const requesterStamp = { kind: 'person', userId, via: 'session', tenantId: null }

  it('a stamping producer laid over another sends the inner, older stamp', async () => {
    const sent = await stampSent(jobs =>
      jobsActingAs(jobsActingAs(jobs, requester()), systemActor('a-domain'))
    )
    expect(sent).toEqual([requesterStamp])
    const wrapped = await stampSent(
      jobs =>
        platformActingAs(
          platformActingAs({ jobs } as unknown as Platform, requester()),
          systemActor('a-domain')
        ).jobs as never
    )
    expect(wrapped).toEqual([requesterStamp])
  })

  it('platformReplacingStampAs stamps the unit over a request’s person, however deep', async () => {
    const once = await stampSent(jobs => {
      const request = platformActingAs({ jobs } as unknown as Platform, requester())
      return platformReplacingStampAs(request, systemActor('a-domain')).jobs as never
    })
    expect(once).toEqual([{ kind: 'system', unit: 'a-domain' }])
    const twice = await stampSent(jobs => {
      const job = platformActingAs({ jobs } as unknown as Platform, systemActor('kit:core'))
      const request = platformActingAs(job, requester())
      return platformReplacingStampAs(request, systemActor('a-domain')).jobs as never
    })
    expect(twice).toEqual([{ kind: 'system', unit: 'a-domain' }])
    const plain = await stampSent(
      jobs =>
        platformReplacingStampAs({ jobs } as unknown as Platform, systemActor('a-domain'))
          .jobs as never
    )
    expect(plain).toEqual([{ kind: 'system', unit: 'a-domain' }])
  })

  it('an event subscriber’s follow-on job carries the subscriber unit’s stamp, not kit-core’s', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const env = createTestEnv()
    const probe = {
      id: 'stamp-probe',
      kind: 'plugin',
      shared: { id: 'stamp-probe', label: 'Stamp probe' },
      eventHandlers: [
        {
          event: KIT_RUN_SETTLED_EVENT,
          name: 'follow-on',
          handle: async (_event: unknown, ctx: JobContext) =>
            void (await ctx.platform.jobs?.send(compactJob(tenant.id))),
        },
      ],
    } as unknown as CoreUnit
    const [row] = await db
      .insert(pluginEvents)
      .values({
        tenantId: tenant.id,
        name: KIT_RUN_SETTLED_EVENT,
        source: 'kit:agents',
        payload: {
          runId: crypto.randomUUID(),
          agentKey: 'x',
          domain: 'core',
          status: 'succeeded',
          requestedByUserId: null,
          subject: null,
          parentRunId: null,
          trigger: null,
          depth: 0,
        },
      })
      .returning()
    const deliver = buildJobEnvelope({
      type: 'event.deliver',
      payload: {
        tenantId: tenant.id,
        eventId: row?.id,
        subscriber: 'handler:stamp-probe:follow-on',
      },
    } as never)
    await processJobsBatch(
      {
        queue: 'rocketflare-jobs',
        messages: [fakeMessage(deliver)],
        ackAll: vi.fn(),
        retryAll: vi.fn(),
      } as never,
      {
        env,
        config: loadConfig(env),
        logger: fakeLogger(),
        platform: testPlatform(env),
        units: [...kit.units, probe],
        contracts: kit.contracts,
        createDb: () => ({ db, close: async () => {} }),
      }
    )
    const sent = stubs(env).queue.messages.map(m => (m.body as JobEnvelope).actor)
    expect(sent).toEqual([{ kind: 'system', unit: 'stamp-probe' }])
  })

  it('the public stamps nothing: its platform is the platform it was given', () => {
    const platform = { jobs: {} } as unknown as Platform
    expect(platformActingAs(platform, PUBLIC_ACTOR)).toBe(platform)
  })
})

describe('an agent run’s actor', () => {
  it('is the requester while they hold access', () => {
    const person = personActor('runRequester', {
      userId: crypto.randomUUID(),
      tenantId: crypto.randomUUID(),
      role: 'member',
      groupIds: [],
    })
    expect(runActor({ domain: 'core', requestedByUserId: person.userId }, person)).toBe(person)
  })

  it('is the agents unit on their behalf once they lost it, for a kit agent', () => {
    const userId = crypto.randomUUID()
    expect(runActor({ domain: 'core', requestedByUserId: userId }, undefined)).toEqual({
      kind: 'system',
      unit: KIT_UNIT_IDS.agents,
      onBehalfOf: userId,
    })
  })

  it('is its domain’s system actor for a run nobody requested', () => {
    expect(runActor({ domain: 'example-hr', requestedByUserId: null }, undefined)).toEqual({
      kind: 'system',
      unit: 'example-hr',
    })
  })
})

describe('the writers record the actor columns', () => {
  it('an audit row carries a person’s kind and credential', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    await recordAudit(db as never, {
      tenantId: tenant.id,
      type: 'run.settled',
      actorUserId: user.id,
      actor: personActor('mcp', {
        userId: user.id,
        tenantId: tenant.id,
        role: 'owner',
        groupIds: [],
      }),
    })
    const [row] = await db.select().from(auditEvents).where(eq(auditEvents.tenantId, tenant.id))
    expect(row).toMatchObject({ actorKind: 'person', actorUnit: null, actorVia: 'mcp' })
  })

  it('an audit row carries a system actor’s unit', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    await recordAudit(db as never, {
      tenantId: tenant.id,
      type: 'run.settled',
      actor: systemActor('kit:agents'),
    })
    const [row] = await db.select().from(auditEvents).where(eq(auditEvents.tenantId, tenant.id))
    expect(row).toMatchObject({ actorKind: 'system', actorUnit: 'kit:agents', actorVia: null })
  })

  it('an audit row with no actor leaves the three columns null', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    await recordAudit(db as never, { tenantId: tenant.id, type: 'run.settled', actor: null })
    const [row] = await db.select().from(auditEvents).where(eq(auditEvents.tenantId, tenant.id))
    expect(row).toMatchObject({ actorKind: null, actorUnit: null, actorVia: null })
  })

  it('an activity row carries the public kind', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    await writeActivity(
      db,
      { tenantId: tenant.id, userId: null, type: 'x.happened', subjectType: 'X' },
      PUBLIC_ACTOR
    )
    const [row] = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, tenant.id))
    expect(row).toMatchObject({ actorKind: 'public', actorUnit: null, actorVia: null })
  })
})
