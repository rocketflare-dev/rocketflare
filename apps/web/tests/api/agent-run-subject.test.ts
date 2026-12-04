// @vitest-fixture-agents
/**
 * A run's SUBJECT — the record it is about — and `ctx.nudge`:
 *
 * - the contract refuses a type outside the `<unit id>:<name>` rule and an over-long id;
 * - `POST /api/agents/runs` stores it, every run read returns it, and `?subjectType=&subjectId=`
 *   lists by it THROUGH the run visibility rule — a member who cannot see a run does not learn it
 *   exists by filtering on its subject;
 * - each state change of a run with a subject sends ONE `entity.changed { entity: type, id }` to
 *   the run's audience (its admins and its requester while they may see it), never the tenant: the
 *   enqueue, the claim, each exit of `execute`, the finish, a cancel (queued, parked, requested,
 *   forced) and a park expired on read; a run without one sends none;
 * - a subject narrows nothing by itself: `concurrencyKey: type:id` is how to get one active run per
 *   record;
 * - a child run has its parent's subject;
 * - `ctx.nudge` sends the agent's own unit's entities, tenant-wide, and refuses another unit's.
 */

import type { AgentContext, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import {
  enqueueRun,
  expireParkedRun,
  getRun,
  parkRun,
  requestCancel,
} from '@rocketflare/kit-agents/runs/internal/runs'
import { claimStep, executeRun } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { overrideResolveChatForTests } from '@rocketflare/kit-ai/models/internal/resolve'
import { paginatedResponse } from '@rocketflare/kit-contracts/pagination'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import { collectingRealtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import {
  agentRunSchema,
  createAgentRunRequestSchema,
  parseRunSubject,
  type RunSubject,
} from '@rocketflare/shared/ai/agents'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRuns, domainSettings } from '@/db/schema'
import { kit } from '@/kit'
import { requestInterrupt } from '../../../../packages/kit-agents/src/interrupts/interrupts'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

// The agents below call no model: resolve answers a client that is never asked.
overrideResolveChatForTests(async () => ({
  client: new FakeChatClient([], 'anthropic_compatible'),
  provider: 'anthropic_compatible',
  model: 'fake-model',
  source: 'tenant',
  billedToPlatform: false,
  maxOutputTokens: 1024,
}))

const db = setupTestDatabase()
const runList = paginatedResponse(agentRunSchema)
const LEAD: RunSubject = { type: 'fixture:leads', id: 'lead-42' }

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const original = AGENTS[FIXTURE_AGENT]
function installAgent(run: (ctx: AgentContext) => Promise<unknown>): void {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...original.meta, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as AnyAgentDefinition
}
beforeEach(() => installAgent(async () => ({ ok: true })))
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
})

/** An organisation: an owner, an admin, the requesting member and a member who asked nothing. */
async function org() {
  const tenantId = (await createTestTenant(db)).id
  const person = async (role: 'owner' | 'admin' | 'member') => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
    return { userId: user.id, cookie }
  }
  const owner = await person('owner')
  const admin = await person('admin')
  const requester = await person('member')
  const other = await person('member')
  return { tenantId, owner, admin, requester, other }
}

/** The subject nudges the env's hub was asked to send: who to, about what. */
function subjectNudges(env: TestEnv, tenantId: string) {
  return stubs(env)
    .hub.broadcasts.filter(b => b.tenantId === tenantId)
    .map(b => ({ method: b.args[0], args: b.args.slice(1) }))
    .filter(b => {
      const event = b.args.at(-1) as { payload?: { entity?: string } }
      return event.payload?.entity !== 'agent-run' && event.payload?.entity !== 'agent-interrupt'
    })
}

async function enqueue(
  env: TestEnv,
  tenantId: string,
  userId: string | null,
  extra: { subject?: RunSubject; concurrencyKey?: string } = {}
) {
  const realtime = collectingRealtime(testPlatform(env).realtime)
  const result = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey: FIXTURE_AGENT,
    input: { text: 'x' },
    userId,
    realtime,
    ...extra,
  })
  await realtime.flush()
  return result
}

async function drive(env: TestEnv, runId: string, tenantId: string) {
  const { step, names } = createFakeWorkflowStep()
  const workflow = new AgentRunWorkflow(createExecutionContext(), env)
  const outcome = await workflow.run(
    { payload: { runId, tenantId }, timestamp: new Date(), instanceId: runId, workflowName: 'w' },
    step as unknown as Parameters<AgentRunWorkflow['run']>[1]
  )
  return { outcome, names }
}

describe('the subject contract', () => {
  it('takes <unit id>:<name> and an opaque id, and refuses the rest', () => {
    const parse = (subject: unknown) =>
      createAgentRunRequestSchema.safeParse({ agentKey: FIXTURE_AGENT, input: {}, subject }).success
    expect(parse(LEAD)).toBe(true)
    expect(parse({ type: 'fixture:leads', id: 'a/b:c 1' })).toBe(true)
    expect(parse({ type: 'leads', id: '1' })).toBe(false)
    expect(parse({ type: 'Fixture:Leads', id: '1' })).toBe(false)
    expect(parse({ type: 'fixture:leads:extra', id: '1' })).toBe(false)
    expect(parse({ type: 'fixture:leads', id: '' })).toBe(false)
    expect(parse({ type: 'fixture:leads', id: 'x'.repeat(201) })).toBe(false)
    expect(parseRunSubject('fixture:leads:a:b')).toEqual({ type: 'fixture:leads', id: 'a:b' })
    expect(parseRunSubject('fixture:leads')).toBeNull()
  })
})

describe('starting and listing by subject', () => {
  it('stores and returns it, and lists by it only through the visibility rule', async () => {
    const o = await org()
    const env = createTestEnv()
    const start = (cookie: Record<string, string>, subject?: RunSubject) =>
      request(
        '/api/agents/runs',
        { method: 'POST', headers: cookie },
        { env, json: { agentKey: FIXTURE_AGENT, input: { text: 'x' }, subject } }
      )
    const res = await start(o.requester.cookie, LEAD)
    expect(res.status).toBe(202)
    const created = agentRunSchema.parse(await json(res))
    expect(created.subject).toEqual(LEAD)
    expect((await getRun(db, o.tenantId, created.id))?.subjectId).toBe(LEAD.id)
    const detail = agentRunSchema.parse(
      await json(
        await request(`/api/agents/runs/${created.id}?events=0`, { headers: o.requester.cookie })
      )
    )
    expect(detail.subject).toEqual(LEAD)
    const timeline = await json<{ run: { subject: unknown } }>(
      await request(`/api/agents/runs/${created.id}/timeline`, { headers: o.requester.cookie })
    )
    expect(timeline.run.subject).toEqual(LEAD)
    // Refused at the contract, before any row.
    expect((await start(o.requester.cookie, { type: 'leads', id: '1' } as RunSubject)).status).toBe(
      400
    )

    const listed = async (cookie: Record<string, string>, query: string) =>
      runList
        .parse(await json(await request(`/api/agents/runs?${query}`, { headers: cookie })))
        .items.map(r => r.id)
    const byRecord = `subjectType=${LEAD.type}&subjectId=${LEAD.id}`
    expect(await listed(o.requester.cookie, byRecord)).toEqual([created.id])
    expect(await listed(o.admin.cookie, byRecord)).toEqual([created.id])
    expect(await listed(o.owner.cookie, `subjectType=${LEAD.type}`)).toEqual([created.id])
    // The member who did not ask cannot see the run, so the subject tells them nothing.
    expect(await listed(o.other.cookie, byRecord)).toEqual([])
    expect(await listed(o.other.cookie, `subjectType=${LEAD.type}`)).toEqual([])
    // Another record's filter is not this one.
    expect(await listed(o.admin.cookie, `subjectType=${LEAD.type}&subjectId=lead-43`)).toEqual([])
  })
})

describe('the subject nudge', () => {
  it('goes once per state change of a run that succeeds, to its admins and requester only', async () => {
    const o = await org()
    const env = createTestEnv()
    const { run } = await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })
    expect(subjectNudges(env, o.tenantId)).toHaveLength(1) // enqueue
    const { outcome } = await drive(env, run.id, o.tenantId)
    expect(outcome.status).toBe('succeeded')
    const nudges = subjectNudges(env, o.tenantId)
    // enqueue, claim, the exit of execute#0, finish
    expect(nudges).toHaveLength(4)
    for (const n of nudges) {
      expect(n.method).toBe('broadcastToUsers')
      const [userIds, event] = n.args as [string[], { type: string; payload: unknown }]
      expect([...userIds].sort()).toEqual(
        [o.owner.userId, o.admin.userId, o.requester.userId].sort()
      )
      expect(event).toMatchObject({
        type: 'entity.changed',
        payload: { entity: LEAD.type, id: LEAD.id },
      })
    }
  })

  it('sends nothing extra for a run without a subject', async () => {
    const o = await org()
    const env = createTestEnv()
    const { run } = await enqueue(env, o.tenantId, o.requester.userId)
    await drive(env, run.id, o.tenantId)
    expect(subjectNudges(env, o.tenantId)).toEqual([])
  })

  it('leaves out a requester who can no longer see a groups run', async () => {
    const o = await org()
    await db
      .insert(domainSettings)
      .values({ tenantId: o.tenantId, domain: 'fixture', access: 'groups' })
    const env = createTestEnv()
    await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })
    const [nudge] = subjectNudges(env, o.tenantId)
    const [userIds] = (nudge?.args ?? []) as [string[]]
    expect([...userIds].sort()).toEqual([o.owner.userId, o.admin.userId].sort())
  })

  it('goes once on each cancel: queued, parked, requested and forced', async () => {
    const o = await org()
    const env = createTestEnv()
    const runs = testRuns(env)
    const cancel = async (runId: string) => {
      const realtime = collectingRealtime(testPlatform(env).realtime)
      await requestCancel(db, o.tenantId, runId, realtime, runs, null, kitRoles)
      await realtime.flush()
    }
    const count = () => subjectNudges(env, o.tenantId).length

    const queued = (await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })).run
    let before = count()
    await cancel(queued.id)
    expect(count() - before).toBe(1)

    const parked = (await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })).run
    await claimStep(
      db,
      testPlatform(env),
      fakeLogger(),
      { runId: parked.id, tenantId: o.tenantId },
      { roles: kitRoles }
    )
    await parkRun(db, o.tenantId, parked.id)
    before = count()
    await cancel(parked.id)
    expect(count() - before).toBe(1)

    const running = (await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })).run
    await claimStep(
      db,
      testPlatform(env),
      fakeLogger(),
      {
        runId: running.id,
        tenantId: o.tenantId,
      },
      { roles: kitRoles }
    )
    before = count()
    await cancel(running.id) // requested
    expect(count() - before).toBe(1)
    await cancel(running.id) // forced
    expect(count() - before).toBe(2)
    expect((await getRun(db, o.tenantId, running.id))?.status).toBe('cancelled')
  })

  it('goes once when a park whose asks all expired is settled on read', async () => {
    const o = await org()
    const env = createTestEnv()
    const { run } = await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })
    await claimStep(
      db,
      testPlatform(env),
      fakeLogger(),
      { runId: run.id, tenantId: o.tenantId },
      { roles: kitRoles }
    )
    await requestInterrupt(db, {
      tenantId: o.tenantId,
      runId: run.id,
      key: 'ask',
      spec: { kind: 'approval', message: 'Go?' },
      toolCallId: null,
      expiresAt: new Date(Date.now() - 1000),
    })
    const parked = await parkRun(db, o.tenantId, run.id)
    const before = subjectNudges(env, o.tenantId).length
    const realtime = collectingRealtime(testPlatform(env).realtime)
    const settled = await expireParkedRun(db, parked ?? run, kitRoles, realtime)
    await realtime.flush()
    expect(settled.status).toBe('cancelled')
    expect(subjectNudges(env, o.tenantId).length - before).toBe(1)
  })
})

describe('one run per subject', () => {
  it('comes from concurrencyKey, never from the subject alone', async () => {
    const o = await org()
    const env = createTestEnv()
    AGENTS[FIXTURE_AGENT] = {
      meta: { ...original.meta, inputSchema: z.any(), outputSchema: z.any(), exclusive: false },
      run: async () => ({}),
    } as AnyAgentDefinition
    const key = (s: RunSubject) => `${s.type}:${s.id}`
    const other: RunSubject = { type: LEAD.type, id: 'lead-43' }
    // The subject alone: two runs about one record, both active.
    const a = await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })
    const b = await enqueue(env, o.tenantId, o.requester.userId, { subject: LEAD })
    expect(b.deduplicated).toBe(false)
    expect(b.run.id).not.toBe(a.run.id)
    // With the key: the second start about the record answers the first.
    const c = await enqueue(env, o.tenantId, o.requester.userId, {
      subject: LEAD,
      concurrencyKey: key(LEAD),
    })
    const d = await enqueue(env, o.tenantId, o.requester.userId, {
      subject: LEAD,
      concurrencyKey: key(LEAD),
    })
    expect(d).toMatchObject({ deduplicated: true, run: { id: c.run.id } })
    const e = await enqueue(env, o.tenantId, o.requester.userId, {
      subject: other,
      concurrencyKey: key(other),
    })
    expect(e.deduplicated).toBe(false)
  })
})

describe('inside a run', () => {
  async function executed(env: TestEnv, tenantId: string, userId: string, subject?: RunSubject) {
    const { run } = await enqueue(env, tenantId, userId, subject ? { subject } : {})
    const params = { runId: run.id, tenantId }
    await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })
    const outcome = await executeRun(db, loadConfig(env), env, fakeLogger(), params, {
      units: testHost.units,
      contracts: testHost.contracts,
      agents: agentDirectory,
      platform: testPlatform(env),
    })
    return { run, outcome }
  }

  it('hands the agent its subject, and a child inherits it', async () => {
    const o = await org()
    const env = createTestEnv()
    let seen: RunSubject | null | undefined
    installAgent(async ctx => {
      seen = ctx.subject
      return ctx.spawn('child', FIXTURE_AGENT_B, { topic: 't' })
    })
    const { run, outcome } = await executed(env, o.tenantId, o.requester.userId, LEAD)
    expect(seen).toEqual(LEAD)
    expect(outcome.status).toBe('awaiting_input')
    const [child] = await db.select().from(agentRuns).where(eq(agentRuns.parentRunId, run.id))
    expect(child).toMatchObject({ subjectType: LEAD.type, subjectId: LEAD.id })
  })

  it('ctx.nudge sends its own unit’s entity to the tenant, and refuses another unit’s', async () => {
    const o = await org()
    const env = createTestEnv()
    installAgent(async ctx => {
      ctx.nudge('fixture:notes', 'n1')
      return { ok: true }
    })
    const ok = await executed(env, o.tenantId, o.requester.userId)
    expect(ok.outcome.status).toBe('succeeded')
    const sent = stubs(env)
      .hub.broadcasts.filter(b => b.tenantId === o.tenantId && b.args[0] === 'broadcast')
      .map(b => b.args[1] as { payload: { entity: string; id?: string } })
      .filter(e => e.payload.entity === 'fixture:notes')
    expect(sent.map(e => e.payload)).toEqual([{ entity: 'fixture:notes', id: 'n1' }])

    installAgent(async ctx => {
      ctx.nudge('example-sales:leads', 'n1')
      return { ok: true }
    })
    const refused = await executed(env, o.tenantId, o.requester.userId)
    expect(refused.outcome).toMatchObject({ status: 'failed' })
    expect(refused.outcome.error).toMatch(
      /ctx\.nudge: 'example-sales:leads' must start with 'fixture:'/
    )
  })
})
