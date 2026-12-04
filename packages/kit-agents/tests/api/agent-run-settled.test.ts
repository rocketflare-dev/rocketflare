// @vitest-fixture-agents
/**
 * `kit.agent-run.settled` — a run's settle, announced through the event seam — and the follow-up
 * it can start (an agent trigger on it), on the fixture agents:
 *
 * - a settle is announced ONCE per run: a retried `finish`, a second instance (a restarted park)
 *   and a redelivered event start no second follow-up;
 * - a run cancelled while queued is announced by the claim that finds it settled;
 * - the payload carries identifiers only — never the input, output or error;
 * - a follow-up starts as the settled run's requester (a system run stays one), about its subject,
 *   and is refused as that person's own start would be: no longer a member, the unit closed to
 *   them, the unit off, the active-run cap;
 * - a trigger filtering on success is not started by a failure;
 * - a cycle (an agent following itself) stops at `RUN_FOLLOW_UP_MAX_DEPTH`;
 * - announcing can never fail the run (no queue: the run still succeeds);
 * - only the kit emits a `kit.` event; and only the run's unit, a unit depending on it and the
 *   kit's own subscribers hear one.
 */

import { AiError } from '@rocketflare/kit-ai/models/internal/errors'
import {
  KIT_RUN_SETTLED_EVENT,
  RUN_FOLLOW_UP_MAX_DEPTH,
  type RunSubject,
} from '@rocketflare/kit-contracts/registry/agents'
import { emitEvent } from '@rocketflare/kit-core/events/internal/emit'
import type { EventSubscriber } from '@rocketflare/kit-core/events/internal/subscribers'
import type { AgentEventTrigger } from '@rocketflare/kit-core/events/internal/types'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { deliverEvents } from '@rocketflare/kit-testkit/internal/events'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRuns, domainSettings, pluginEvents, tenantUsers } from '@/db/schema'
import { kit } from '@/kit'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import { enqueueRun, getRun, requestCancel } from '../../src/runs/internal/runs'
import { announceRunSettled, runSettledAudience } from '../../src/runs/internal/settled'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

const db = setupTestDatabase()
const LEAD: RunSubject = { type: 'fixture:leads', id: 'lead-7' }

const originalA = AGENTS[FIXTURE_AGENT]
const originalB = AGENTS[FIXTURE_AGENT_B]

function define(
  key: typeof FIXTURE_AGENT,
  base: AnyAgentDefinition,
  run: (ctx: AgentContext) => Promise<unknown>,
  triggers: AgentEventTrigger[] = []
) {
  AGENTS[key] = {
    meta: { ...base.meta, inputSchema: z.any(), outputSchema: z.any(), exclusive: false },
    run,
    triggers,
  } as AnyAgentDefinition
}

/** B follows A when A succeeds. */
const followsA: AgentEventTrigger = {
  event: KIT_RUN_SETTLED_EVENT as never,
  where: p =>
    (p as { agentKey: string; status: string }).agentKey === FIXTURE_AGENT &&
    (p as { status: string }).status === 'succeeded',
  input: p => ({ topic: (p as { runId: string }).runId }),
}

beforeEach(() => {
  define(FIXTURE_AGENT, originalA, async () => ({ secret: 'the output' }))
  define(FIXTURE_AGENT_B, originalB, async () => ({ ok: true }), [followsA])
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalA
  AGENTS[FIXTURE_AGENT_B] = originalB
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenantId, 'member')
  return { tenantId, ownerId: owner.id, memberId: member.id }
}

async function start(
  env: TestEnv,
  tenantId: string,
  userId: string | null,
  agentKey = FIXTURE_AGENT,
  subject: RunSubject | null = LEAD
) {
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey,
    input: { text: 'x' },
    userId,
    subject,
  })
  return run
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

/** Every settled event about `runId` — by its payload, not its key, so a second one shows. */
const settledEvents = (tenantId: string, runId: string) =>
  db
    .select()
    .from(pluginEvents)
    .where(
      and(
        eq(pluginEvents.tenantId, tenantId),
        eq(pluginEvents.name, KIT_RUN_SETTLED_EVENT),
        sql`${pluginEvents.payload}->>'runId' = ${runId}`
      )
    )

const followUps = (tenantId: string, eventId: string) =>
  db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.triggerEventId, eventId)))

describe('announcing a settle', () => {
  it('records one event with identifiers only, and starts the follow-up once, as the requester', async () => {
    const o = await org()
    const env = createTestEnv()
    const run = await start(env, o.tenantId, o.memberId)
    const { outcome, names } = await drive(env, run.id, o.tenantId)
    expect(outcome.status).toBe('succeeded')
    // No step of its own: the announce is inside `finish`.
    expect(names).toEqual(['claim', 'execute#0', 'finish'])

    const [event, ...more] = await settledEvents(o.tenantId, run.id)
    expect(more).toEqual([])
    expect(event?.name).toBe(KIT_RUN_SETTLED_EVENT)
    expect(event?.payload).toEqual({
      runId: run.id,
      agentKey: FIXTURE_AGENT,
      domain: 'fixture',
      status: 'succeeded',
      requestedByUserId: o.memberId,
      subject: LEAD,
      parentRunId: null,
      trigger: null,
      depth: 0,
    })
    expect(JSON.stringify(event?.payload)).not.toContain('the output')

    // Kept, to deliver again below: the platform's at-least-once.
    const firstDelivery = stubs(env).queue.messages.map(m => ({ ...m }))
    const deliveries = await deliverEvents(env, db)
    expect(deliveries.filter(d => d.eventId === event?.id).map(d => d.subscriber)).toEqual([
      `trigger:${FIXTURE_AGENT_B}:0`,
    ])
    const [followUp, ...others] = await followUps(o.tenantId, event?.id ?? '')
    expect(others).toEqual([])
    expect(followUp).toMatchObject({
      agentKey: FIXTURE_AGENT_B,
      requestedByUserId: o.memberId,
      subjectType: LEAD.type,
      subjectId: LEAD.id,
      triggerEvent: KIT_RUN_SETTLED_EVENT,
      input: { topic: run.id },
    })

    // A retried finish, a restarted instance, a redelivered event: still one of each.
    await announceRunSettled(
      db,
      { jobs: testPlatform(env).jobs, units: kit.units, logger: fakeLogger() },
      { runId: run.id, tenantId: o.tenantId }
    )
    const again = await drive(env, run.id, o.tenantId)
    expect(again.outcome.status).toBe('skipped')
    expect(await settledEvents(o.tenantId, run.id)).toHaveLength(1)
    expect(await deliverEvents(env, db)).toEqual([])
    stubs(env).queue.messages.push(...firstDelivery)
    expect((await deliverEvents(env, db)).map(d => d.subscriber)).toEqual([
      `trigger:${FIXTURE_AGENT_B}:0`,
    ])
    await deliverEvents(env, db)
    expect(await followUps(o.tenantId, event?.id ?? '')).toHaveLength(1)
  })

  it('a system run’s follow-up is a system run', async () => {
    const o = await org()
    const env = createTestEnv()
    const run = await start(env, o.tenantId, null)
    await drive(env, run.id, o.tenantId)
    const [event] = await settledEvents(o.tenantId, run.id)
    await deliverEvents(env, db)
    const [followUp] = await followUps(o.tenantId, event?.id ?? '')
    expect(followUp?.requestedByUserId).toBeNull()
  })

  it('is announced by the claim for a run cancelled while queued, and a success trigger ignores it', async () => {
    const o = await org()
    const env = createTestEnv()
    const run = await start(env, o.tenantId, o.memberId)
    await requestCancel(db, o.tenantId, run.id, undefined, testRuns(env), null, kitRoles)
    const { outcome, names } = await drive(env, run.id, o.tenantId)
    expect(outcome.status).toBe('skipped')
    expect(names).toEqual(['claim'])
    const [event] = await settledEvents(o.tenantId, run.id)
    expect(event?.payload).toMatchObject({ status: 'cancelled' })
    const deliveries = await deliverEvents(env, db)
    expect(deliveries.map(d => d.outcome)).toEqual(['ack'])
    expect(await followUps(o.tenantId, event?.id ?? '')).toEqual([])
  })

  it('does not start a success follow-up on a failure', async () => {
    const o = await org()
    const env = createTestEnv()
    define(FIXTURE_AGENT, originalA, async () => {
      throw new AiError('auth', 'anthropic_compatible', 'no key')
    })
    const run = await start(env, o.tenantId, o.memberId)
    const { outcome } = await drive(env, run.id, o.tenantId)
    expect(outcome.status).toBe('failed')
    const [event] = await settledEvents(o.tenantId, run.id)
    expect(event?.payload).toMatchObject({ status: 'failed' })
    expect(JSON.stringify(event?.payload)).not.toContain('no key')
    await deliverEvents(env, db)
    expect(await followUps(o.tenantId, event?.id ?? '')).toEqual([])
  })

  it('never fails the run: with no queue to announce on, the run still succeeds', async () => {
    const o = await org()
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const run = await start(env, o.tenantId, o.memberId)
    const { outcome } = await drive(env, run.id, o.tenantId)
    expect(outcome.status).toBe('succeeded')
    expect((await getRun(db, o.tenantId, run.id))?.status).toBe('succeeded')
    expect(await settledEvents(o.tenantId, run.id)).toEqual([])
  })

  it('records nothing for a run nobody may hear', async () => {
    const o = await org()
    const env = createTestEnv()
    define(FIXTURE_AGENT_B, originalB, async () => ({ ok: true }))
    const run = await start(env, o.tenantId, o.memberId)
    await drive(env, run.id, o.tenantId)
    expect(await settledEvents(o.tenantId, run.id)).toEqual([])
  })
})

describe('a follow-up is refused like its requester’s own start', () => {
  /** A's run, settled and announced; the deliveries are still queued. */
  async function settledA(env: TestEnv, o: Awaited<ReturnType<typeof org>>) {
    const run = await start(env, o.tenantId, o.memberId)
    await drive(env, run.id, o.tenantId)
    const [event] = await settledEvents(o.tenantId, run.id)
    return event?.id ?? ''
  }

  it('when the requester is no longer a member', async () => {
    const o = await org()
    const env = createTestEnv()
    const eventId = await settledA(env, o)
    await db
      .delete(tenantUsers)
      .where(and(eq(tenantUsers.tenantId, o.tenantId), eq(tenantUsers.userId, o.memberId)))
    expect((await deliverEvents(env, db)).map(d => d.outcome)).toEqual(['ack'])
    expect(await followUps(o.tenantId, eventId)).toEqual([])
  })

  it('when the agent’s unit is closed to the requester', async () => {
    const o = await org()
    const env = createTestEnv()
    const eventId = await settledA(env, o)
    await db
      .insert(domainSettings)
      .values({ tenantId: o.tenantId, domain: 'fixture', access: 'groups' })
    expect((await deliverEvents(env, db)).map(d => d.outcome)).toEqual(['ack'])
    expect(await followUps(o.tenantId, eventId)).toEqual([])
  })

  it('when the unit is off', async () => {
    const o = await org()
    const env = createTestEnv()
    const eventId = await settledA(env, o)
    await db
      .insert(domainSettings)
      .values({ tenantId: o.tenantId, domain: 'fixture', enabled: false })
    await deliverEvents(env, db)
    expect(await followUps(o.tenantId, eventId)).toEqual([])
  })

  it('at the active-run cap, which retries', async () => {
    const o = await org()
    const env = createTestEnv({ AGENT_MAX_ACTIVE_RUNS_PER_TENANT: '1' })
    const eventId = await settledA(env, o)
    await start(env, o.tenantId, o.ownerId, FIXTURE_AGENT, null) // holds the one slot
    expect((await deliverEvents(env, db)).map(d => d.outcome)).toEqual(['retry'])
    expect(await followUps(o.tenantId, eventId)).toEqual([])
  })
})

describe('the loop guard', () => {
  it('stops an agent that follows itself at the depth limit', async () => {
    const o = await org()
    const env = createTestEnv()
    const followsItself: AgentEventTrigger = {
      event: KIT_RUN_SETTLED_EVENT as never,
      where: p => (p as { agentKey: string }).agentKey === FIXTURE_AGENT,
      input: () => ({ text: 'again' }),
    }
    define(FIXTURE_AGENT, originalA, async () => ({ ok: true }), [followsItself])
    define(FIXTURE_AGENT_B, originalB, async () => ({ ok: true }))
    // The chain joined one link below the limit: the settle that started the first run here is
    // recorded at depth MAX - 2, as the earlier links (each one deeper; the test above shows the
    // first is 0) would have left it. Driving every link from 0 repeated the same hop nine times
    // where two runs hold the rule: one deeper than its trigger, and the one at the limit stops.
    const [earlier] = await db
      .insert(pluginEvents)
      .values({
        tenantId: o.tenantId,
        name: KIT_RUN_SETTLED_EVENT,
        source: 'kit',
        payload: {
          runId: crypto.randomUUID(),
          agentKey: FIXTURE_AGENT,
          domain: 'fixture',
          status: 'succeeded',
          requestedByUserId: o.memberId,
          subject: LEAD,
          parentRunId: null,
          trigger: null,
          depth: RUN_FOLLOW_UP_MAX_DEPTH - 2,
        },
      })
      .returning()
    if (!earlier) throw new Error('no event')
    let { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: o.tenantId,
      agentKey: FIXTURE_AGENT,
      input: { text: 'again' },
      userId: o.memberId,
      subject: LEAD,
      trigger: { event: KIT_RUN_SETTLED_EVENT, eventId: earlier.id },
    })
    const chain = [run.id]
    const depths: unknown[] = []
    for (let i = 0; i <= 2; i++) {
      await drive(env, run.id, o.tenantId)
      const [event] = await settledEvents(o.tenantId, run.id)
      depths.push((event?.payload as { depth?: number } | undefined)?.depth)
      await deliverEvents(env, db)
      const [next] = await followUps(o.tenantId, event?.id ?? '')
      if (!next) break
      chain.push(next.id)
      run = next
    }
    // MAX - 1 starts its follow-up at MAX, which settles and starts nothing.
    expect(chain).toHaveLength(2)
    expect(depths).toEqual([RUN_FOLLOW_UP_MAX_DEPTH - 1, RUN_FOLLOW_UP_MAX_DEPTH])
  })
})

describe('who may emit and hear it', () => {
  it('refuses a unit’s emit of a kit. event', async () => {
    const o = await org()
    const env = createTestEnv()
    await expect(
      emitEvent(db, testPlatform(env).jobs, kit.units, {
        name: KIT_RUN_SETTLED_EVENT,
        tenantId: o.tenantId,
        payload: {},
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'event_unknown' })
  })

  it('reaches the kit, the run’s unit and the units depending on it — no other', () => {
    const units = [
      { id: 'sales', dependsOn: ['hr'] },
      { id: 'hr' },
      { id: 'billing' },
    ] as unknown as CoreUnit[]
    const hears = runSettledAudience(units, 'hr')
    const sub = (owner?: string) =>
      ({ id: 'x', event: KIT_RUN_SETTLED_EVENT, owner }) as EventSubscriber
    expect(hears(sub(undefined))).toBe(true)
    expect(hears(sub('hr'))).toBe(true)
    expect(hears(sub('sales'))).toBe(true)
    expect(hears(sub('billing'))).toBe(false)
    expect(hears(sub('core'))).toBe(false)
    expect(runSettledAudience(units, 'core')(sub('sales'))).toBe(false)
  })
})
