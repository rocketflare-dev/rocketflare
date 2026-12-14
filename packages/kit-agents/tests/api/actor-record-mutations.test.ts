// @vitest-fixture-agents
/**
 * What each record names as its actor where the obvious answer would be wrong — one test per way
 * the actor columns could lie:
 *
 * - a recorder handed no actor: the type refuses the call, it does not write nulls;
 * - a job's row: written as the job's own stamp — a person's job as that person, a unit's as the
 *   unit — never as whoever enqueued the work before it;
 * - an actor from another organisation (a global admin acting in one they do not belong to) is
 *   recorded as it is, not refused;
 * - a run's settle and an ask's answer are written as the person who did it, and as the run's unit
 *   (on its requester's behalf) when the run engine did;
 * - the audit export answers only its own organisation's rows, actor fields included.
 */

import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { activityEvents, auditEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { AuditEventType } from '@rocketflare/kit-contracts/ai/audit'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { type JobContext, processJobsBatch } from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { PersonActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { makeRequestCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { recordAudit } from '../../src/governance/audit'
import {
  expireInterrupts,
  requestInterrupt,
  resolveInterrupt,
} from '../../src/interrupts/internal/interrupts'
import { enqueueRun, failRun, getRun } from '../../src/runs/internal/runs'

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

const SESSION = { actorKind: 'person', actorUnit: null, actorVia: 'session' }

async function activityOf(tenantId: string, type: string) {
  return db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, type)))
}

async function auditOf(tenantId: string, type: AuditEventType) {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, type)))
}

/** The person a request in `tenantId` acts as, from the test kit's request context. */
async function personIn(tenantId: string, userId: string): Promise<PersonActor> {
  const ctx = makeRequestCtx({ db, tenantId, userId })
  return ctx.actor as PersonActor
}

async function consume(env: TestEnv, body: unknown, units: readonly CoreUnit[] = kit.units) {
  const message = {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages: [message], ackAll: vi.fn(), retryAll: vi.fn() } as never,
    {
      env,
      config: loadConfig(env),
      logger: fakeLogger(),
      platform: testPlatform(env),
      units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    }
  )
  return message
}

/**
 * The kit's units with `tenant.purge` (an ungated job) handled by a probe that writes one activity
 * row as the job's actor, so the row shows who the consumer made the job act as. A kit-kind probe
 * keeps the type's owning unit (`jobDispatchOf`).
 */
function recordingAs(userId: string, type: string): CoreUnit[] {
  const probe = {
    id: 'actor-probe',
    kind: 'kit',
    jobHandlers: {
      'tenant.purge': async (job: { payload: { tenantId: string } }, ctx: JobContext) => {
        await recordActivityAs(
          ctx.db,
          { tenantId: job.payload.tenantId, userId, type, subjectType: 'X' },
          ctx.actor
        )
      },
    },
  } as unknown as CoreUnit
  return [...kit.units, probe]
}

async function queuedRun(env: TestEnv, tenantId: string, userId: string | null) {
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey: FIXTURE_AGENT,
    input: { text: 'x' },
    userId,
  })
  return run
}

/** The unit a run engine's own record names for a run of `domain`. */
const engineUnit = (domain: string) => (domain === CORE_UNIT_ID ? KIT_UNIT_IDS.agents : domain)

describe('a recorder handed no actor', () => {
  it('is refused by the type, never written as nulls', () => {
    // Never called: the assertions are the two `@ts-expect-error` lines, which `pnpm typecheck`
    // fails if either call starts to compile.
    const calls = () => {
      // @ts-expect-error the actor argument is required: `null` must be written out at the call
      void recordActivityAs(db, { tenantId: 't', type: 'x.happened', subjectType: 'X' })
      // @ts-expect-error `AuditInput.actor` is required
      void recordAudit(db as never, { tenantId: 't', type: 'run.settled' })
    }
    expect(calls).toBeTypeOf('function')
  })
})

describe('a job’s row', () => {
  it('is written as its unit standing in for the person an ungated job was stamped with', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const message = await consume(
      createTestEnv(),
      {
        ...buildJobEnvelope({
          type: 'tenant.purge',
          payload: { tenantId: tenant.id, tenantSlug: tenant.slug },
        }),
        actor: { kind: 'person', userId: user.id, via: 'session', tenantId: tenant.id },
      },
      recordingAs(user.id, 'x.by_person')
    )
    expect(message.ack).toHaveBeenCalled()
    // `tenant.purge` is ungated: it runs as kit-core's system actor on the person's behalf, so the
    // row keeps the person in `userId` and records the unit, never a person it no longer checks.
    const [row] = await activityOf(tenant.id, 'x.by_person')
    expect(row).toMatchObject({
      userId: user.id,
      actorKind: 'system',
      actorUnit: KIT_UNIT_IDS.core,
      actorVia: null,
    })
  })

  it('is written as the unit a system job was stamped with, not the person it names', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    await consume(
      createTestEnv(),
      {
        ...buildJobEnvelope({
          type: 'tenant.purge',
          payload: { tenantId: tenant.id, tenantSlug: tenant.slug },
        }),
        actor: { kind: 'system', unit: KIT_UNIT_IDS.ai },
      },
      recordingAs(user.id, 'x.by_unit')
    )
    const [row] = await activityOf(tenant.id, 'x.by_unit')
    expect(row).toMatchObject({
      userId: user.id,
      actorKind: 'system',
      actorUnit: KIT_UNIT_IDS.ai,
      actorVia: null,
    })
  })
})

describe('an actor from another organisation', () => {
  it('is recorded as it is: a global admin suspending one they do not belong to', async () => {
    const admin = await createTestGlobalAdmin(db)
    const home = await createTestTenantWithUser(db, 'owner')
    const other = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, admin.id, home.tenant.id))
    const res = await request(
      `/api/admin/tenants/${other.tenant.id}/suspend`,
      { method: 'POST', headers: cookie },
      { json: { suspended: true } }
    )
    expect(res.status).toBe(200)
    const [row] = await activityOf(other.tenant.id, 'tenant.suspended')
    expect(row).toMatchObject({ tenantId: other.tenant.id, userId: admin.id, ...SESSION })
  })
})

describe('run.settled', () => {
  it('is written as the person who cancelled the run', async () => {
    const env = createTestEnv()
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const run = await queuedRun(env, tenant.id, user.id)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request(
      `/api/agents/runs/${run.id}/cancel`,
      { method: 'POST', headers: cookie },
      { env }
    )
    expect(res.status).toBe(200)
    const [row] = await auditOf(tenant.id, 'run.settled')
    expect(row).toMatchObject({ actorUserId: user.id, ...SESSION })
  })

  it('is written as the run’s unit, on its requester’s behalf, when the engine settles it', async () => {
    const env = createTestEnv()
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const run = await queuedRun(env, tenant.id, user.id)
    await failRun(db, tenant.id, run.id, 'boom')
    const [row] = await auditOf(tenant.id, 'run.settled')
    expect(row).toMatchObject({
      actorUserId: user.id,
      actorKind: 'system',
      actorUnit: engineUnit(run.domain),
      actorVia: null,
    })
  })
})

describe('approval.settled', () => {
  const spec: AgentInterruptSpec = { kind: 'approval', message: 'Send it?' }

  it('is written as the person who answered', async () => {
    const env = createTestEnv()
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const run = await queuedRun(env, tenant.id, user.id)
    const ask = await requestInterrupt(db, { tenantId: tenant.id, runId: run.id, key: 'a', spec })
    await resolveInterrupt(db, {
      tenantId: tenant.id,
      runId: run.id,
      interruptId: ask.id,
      status: 'resolved',
      resolvedByUserId: user.id,
      resolvedBy: await personIn(tenant.id, user.id),
    })
    const [row] = await auditOf(tenant.id, 'approval.settled')
    expect(row).toMatchObject({ actorUserId: user.id, ...SESSION })
  })

  it('is written as the run’s unit when the ask expires', async () => {
    const env = createTestEnv()
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const run = await queuedRun(env, tenant.id, user.id)
    await requestInterrupt(db, { tenantId: tenant.id, runId: run.id, key: 'a', spec })
    await expireInterrupts(db, tenant.id, run.id)
    const settled = await getRun(db, tenant.id, run.id)
    const [row] = await auditOf(tenant.id, 'approval.settled')
    expect(row).toMatchObject({
      actorUserId: null,
      actorKind: 'system',
      actorUnit: engineUnit(settled?.domain ?? ''),
      actorVia: null,
    })
  })
})

describe('the audit export', () => {
  it('answers only its own organisation’s rows, actor fields included', async () => {
    const a = await createTestTenantWithUser(db, 'owner')
    const b = await createTestTenantWithUser(db, 'owner')
    const mark = crypto.randomUUID()
    await recordAudit(db as never, {
      tenantId: a.tenant.id,
      type: 'autonomy.changed',
      actorUserId: a.user.id,
      actor: await personIn(a.tenant.id, a.user.id),
      data: { mark, in: 'A' },
    })
    await recordAudit(db as never, {
      tenantId: b.tenant.id,
      type: 'autonomy.changed',
      actorUserId: b.user.id,
      actor: await personIn(b.tenant.id, b.user.id),
      data: { mark, in: 'B' },
    })
    const cookie = sessionCookieHeader(await createTestSession(db, a.user.id, a.tenant.id))
    const res = await request('/api/agents/audit/export', { headers: cookie })
    expect(res.status).toBe(200)
    const lines = (await res.text())
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as Record<string, unknown>)
    const events = lines.filter(line => 'type' in line)
    expect(events.map(e => (e.data as { in?: string }).in)).toEqual(['A'])
    expect(events[0]).toMatchObject({ actorUserId: a.user.id, ...SESSION })
    expect(JSON.stringify(lines)).not.toContain(b.user.id)
  })
})
