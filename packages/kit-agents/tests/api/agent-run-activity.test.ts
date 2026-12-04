// @vitest-fixture-agents
/**
 * The activity rows the agent-run services write, at the SERVICE layer: starting a run, starting a
 * batch, cancelling, and answering an ask each record one row through the caller's `defer`
 * capability, after the work. The test's `defer` collects the work and runs it, so a row a service
 * forgot to defer is a missing row here, whatever a route does around it.
 *
 * The fixture agent is made non-exclusive for this file (a batch refuses an exclusive agent), and
 * put back after.
 */

import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  createTestEnv,
  testHub,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { stubAgentDirectory } from '@rocketflare/kit-testkit/internal/agent-directory'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AGENTS } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { activityEvents, agentRuns } from '@/db/schema'
import { kit } from '@/kit'
import { answerInterrupt } from '../../src/interrupts/asks'
import { requestInterrupt } from '../../src/interrupts/internal/interrupts'
import type { AgentDirectory } from '../../src/runs/internal/visibility'
import { cancelRunAs, type RunActor, startRun, startRunBatch } from '../../src/runs/run-actions'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const original = AGENTS[FIXTURE_AGENT]
beforeAll(() => {
  AGENTS[FIXTURE_AGENT] = { ...original, meta: { ...original.meta, exclusive: false } }
})
afterAll(() => {
  AGENTS[FIXTURE_AGENT] = original
})

const db = setupTestDatabase()

// The fixture agent's unit is open to everyone here: this file is about the rows, not the gate.
const agents: AgentDirectory = stubAgentDirectory({
  [FIXTURE_AGENT]: { definition: () => AGENTS[FIXTURE_AGENT] },
})

/** A `defer` that collects the deferred work, and a way to run it, as `waitUntil` would. */
function collectingDefer() {
  const work: Array<() => Promise<unknown>> = []
  return {
    defer: (fn: () => Promise<unknown>) => {
      work.push(fn)
    },
    flush: async () => {
      for (const fn of work.splice(0)) await fn()
    },
  }
}

async function member() {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const auth: RunActor = {
    user: { id: user.id, name: 'Someone' },
    tenantId: tenant.id,
    isGlobalAdmin: false,
    tenantUser: { role: 'member' },
    domainRoles: {},
    grantedDomains: [],
    domains: [],
    ability: buildAbility(
      {
        role: 'member',
        isGlobalAdmin: false,
        features: [],
        domainRoles: {},
        actor: {
          kind: 'person',
          via: 'session',
          userId: user.id,
          tenantId: tenant.id,
          role: 'member',
          groupIds: [],
        },
      },
      kit.units
    ),
  }
  const env = createTestEnv()
  const { defer, flush } = collectingDefer()
  const realtime: Realtime = { defer, hub: testHub(env) }
  const deps = {
    db,
    units: testHost.units,
    cfg: loadConfig(env),
    runs: testRuns(env),
    tenantId: tenant.id,
    auth,
    realtime,
    defer,
    agents,
  }
  return { tenantId: tenant.id, userId: user.id, deps, flush }
}

const activityOf = (tenantId: string, subjectId: string) =>
  db
    .select({
      type: activityEvents.type,
      userId: activityEvents.userId,
      subjectType: activityEvents.subjectType,
      metadata: activityEvents.metadata,
    })
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.subjectId, subjectId)))

describe('agent-run activity rows', () => {
  it('starting a run records agent_run.requested, through defer', async () => {
    const m = await member()
    const run = await startRun(m.deps, {
      agentKey: FIXTURE_AGENT,
      input: { text: 'Hi' },
      strict: true,
    })
    expect(await activityOf(m.tenantId, run.id)).toEqual([])
    await m.flush()
    expect(await activityOf(m.tenantId, run.id)).toEqual([
      {
        type: 'agent_run.requested',
        userId: m.userId,
        subjectType: 'AgentRun',
        metadata: { agentKey: FIXTURE_AGENT },
      },
    ])
  })

  it('a batch records one agent_run.batch_requested for the batch, not one per run', async () => {
    const m = await member()
    const batch = await startRunBatch(m.deps, {
      agentKey: FIXTURE_AGENT,
      inputs: [{ text: 'One' }, { text: 'Two' }, { nope: true }],
    })
    expect(batch).toMatchObject({ created: 2, failed: 1 })
    await m.flush()
    expect(await activityOf(m.tenantId, batch.batchId)).toEqual([
      {
        type: 'agent_run.batch_requested',
        userId: m.userId,
        subjectType: 'AgentRun',
        metadata: { agentKey: FIXTURE_AGENT, batchId: batch.batchId, created: 2, failed: 1 },
      },
    ])
  })

  it('cancelling records agent_run.cancelled for a queued run, cancel_requested for a running one', async () => {
    const m = await member()
    const queued = await startRun(m.deps, {
      agentKey: FIXTURE_AGENT,
      input: { text: 'Queued' },
      strict: true,
    })
    const [running] = await db
      .insert(agentRuns)
      .values({
        tenantId: m.tenantId,
        agentKey: FIXTURE_AGENT,
        input: { text: 'Running' },
        requestedByUserId: m.userId,
        status: 'running',
        domain: 'core',
        visibility: 'tenant',
      })
      .returning()
    if (!running) throw new Error('no run')
    await m.flush()

    await cancelRunAs(m.deps, queued.id)
    await cancelRunAs(m.deps, running.id)
    await m.flush()
    expect(await activityOf(m.tenantId, queued.id)).toEqual(
      expect.arrayContaining([
        {
          type: 'agent_run.cancelled',
          userId: m.userId,
          subjectType: 'AgentRun',
          metadata: { agentKey: FIXTURE_AGENT, status: 'cancelled' },
        },
      ])
    )
    expect(await activityOf(m.tenantId, running.id)).toEqual([
      {
        type: 'agent_run.cancel_requested',
        userId: m.userId,
        subjectType: 'AgentRun',
        metadata: { agentKey: FIXTURE_AGENT, status: 'running' },
      },
    ])
  })

  it('answering an ask records agent_run.interrupt_resolved', async () => {
    const m = await member()
    const [run] = await db
      .insert(agentRuns)
      .values({
        tenantId: m.tenantId,
        agentKey: FIXTURE_AGENT,
        input: { text: 'Ask' },
        requestedByUserId: m.userId,
        status: 'running',
        domain: 'core',
        visibility: 'tenant',
      })
      .returning()
    if (!run) throw new Error('no run')
    const spec: AgentInterruptSpec = { kind: 'approval', message: 'Go ahead?' }
    const ask = await requestInterrupt(db, {
      tenantId: m.tenantId,
      runId: run.id,
      key: 'ask',
      spec,
    })

    await answerInterrupt(m.deps, {
      runId: run.id,
      interruptId: ask.id,
      status: 'resolved',
      payload: {},
    })
    await m.flush()
    expect(await activityOf(m.tenantId, run.id)).toEqual([
      {
        type: 'agent_run.interrupt_resolved',
        userId: m.userId,
        subjectType: 'AgentRun',
        metadata: { agentKey: FIXTURE_AGENT, kind: 'approval', status: 'resolved' },
      },
    ])
  })
})
