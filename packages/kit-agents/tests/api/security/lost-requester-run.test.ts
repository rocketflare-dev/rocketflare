// @vitest-fixture-agents
/**
 * An agent run whose requester has lost access. Each attempt re-reads the requester: while they
 * are a member, the run's tools are the units they may open now. Once they are removed from the
 * organisation or blocked, the run does not execute: queued or resumed, it settles `cancelled`
 * (`requester_lost_access`) before its body runs, and its open asks expire. Only a run nobody
 * requested goes on as its unit, with every unit not turned off.
 *
 * The governed unit is a fixture with one tool (`withServerPlugins`); the run body records the
 * names in `ctx.tools`, so a body that never ran records nothing.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { domainSettings, users } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { defineTool } from '@rocketflare/kit-sdk/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../../src/definition'
import { listInterrupts } from '../../../src/interrupts/internal/interrupts'
import { enqueueRun, getRun, listEvents, resumeRun } from '../../../src/runs/internal/runs'
import { claimStep, executeRun } from '../../../src/runtime/internal/runtime'

const UNIT = 'lost-requester-fixture'
const TOOL = 'lost_requester_fixture_lookup'

withServerPlugins([
  {
    shared: { id: UNIT, label: UNIT },
    tools: () => [
      defineTool({
        egress: false,
        name: TOOL,
        description: 'Look something up in the fixture unit',
        schema: z.object({}),
        handler: async () => 'ok',
      }),
    ],
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const original = AGENTS[FIXTURE_AGENT]
const seen: string[][] = []

function installAgent(run: (ctx: AgentContext) => Promise<unknown>) {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...original.meta, exclusive: false, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as unknown as AnyAgentDefinition
}

beforeEach(() => {
  seen.length = 0
  installAgent(async ctx => {
    seen.push(ctx.tools.map(t => t.name))
    return {}
  })
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

async function org() {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
  const setUnit = async (values: { access?: 'tenant' | 'groups'; enabled?: boolean }) => {
    await db
      .insert(domainSettings)
      .values({ tenantId: tenant.id, domain: UNIT, ...values })
      .onConflictDoUpdate({ target: [domainSettings.tenantId, domainSettings.domain], set: values })
  }
  return { tenantId: tenant.id, memberId: member.id, ownerCookie, setUnit }
}

async function queue(env: TestEnv, tenantId: string, userId: string | null) {
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey: FIXTURE_AGENT,
    input: { text: 'go' },
    userId,
  })
  return { runId: run.id, tenantId }
}

/** Claim and execute one attempt: its outcome. */
async function attempt(env: TestEnv, params: { runId: string; tenantId: string }) {
  expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
    true
  )
  return executeRun(db, loadConfig(env), env, fakeLogger(), params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
}

/** Claim and execute one attempt that succeeds; the tool names the run body saw. */
async function toolsOfRun(env: TestEnv, params: { runId: string; tenantId: string }) {
  expect((await attempt(env, params)).status).toBe('succeeded')
  return seen.at(-1) ?? []
}

/** The run settled `cancelled` for its requester, and its body never ran. */
async function expectCancelledForRequester(params: { runId: string; tenantId: string }) {
  expect(seen).toEqual([])
  expect(await getRun(db, params.tenantId, params.runId)).toMatchObject({
    status: 'cancelled',
    error: null,
    output: null,
  })
  const events = await listEvents(db, params.tenantId, params.runId)
  expect(events.at(-1)).toMatchObject({
    type: 'status',
    data: { status: 'cancelled', reason: 'requester_lost_access' },
  })
}

async function removeMember(env: TestEnv, o: Awaited<ReturnType<typeof org>>) {
  const removal = await request(
    `/api/members/${o.memberId}`,
    { method: 'DELETE', headers: o.ownerCookie },
    { env }
  )
  expect(removal.status).toBe(204)
}

describe('a run whose requester is still a member', () => {
  it('offers the unit’s tool while the member may open it, and not once the unit is closed to them', async () => {
    const env = createTestEnv()
    const o = await org()
    expect(await toolsOfRun(env, await queue(env, o.tenantId, o.memberId))).toContain(TOOL)
    await o.setUnit({ access: 'groups' })
    expect(await toolsOfRun(env, await queue(env, o.tenantId, o.memberId))).not.toContain(TOOL)
  })
})

describe('a run whose requester lost access', () => {
  it('settles cancelled without running when queued before its requester was removed', async () => {
    const env = createTestEnv()
    const o = await org()
    const params = await queue(env, o.tenantId, o.memberId)
    await removeMember(env, o)
    expect((await attempt(env, params)).status).toBe('cancelled')
    await expectCancelledForRequester(params)
  })

  it('settles cancelled without running when its requester was blocked', async () => {
    const env = createTestEnv()
    const o = await org()
    const params = await queue(env, o.tenantId, o.memberId)
    await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, o.memberId))
    expect((await attempt(env, params)).status).toBe('cancelled')
    await expectCancelledForRequester(params)
  })

  it('settles cancelled when resumed after its requester was removed, and its ask expires', async () => {
    const env = createTestEnv()
    const o = await org()
    const approval: AgentInterruptSpec = { kind: 'approval', message: 'Go on?' }
    let entered = 0
    installAgent(async ctx => {
      entered += 1
      await ctx.interrupt({ key: 'go-on', spec: approval })
      seen.push(ctx.tools.map(t => t.name))
      return {}
    })
    const params = await queue(env, o.tenantId, o.memberId)
    expect((await attempt(env, params)).status).toBe('awaiting_input')
    expect(entered).toBe(1)

    await removeMember(env, o)
    // The park is woken (a step retry, a restarted instance): the row is running again.
    expect((await resumeRun(db, o.tenantId, params.runId))?.status).toBe('running')
    const outcome = await executeRun(db, loadConfig(env), env, fakeLogger(), params, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      agents: agentDirectory,
    })
    expect(outcome.status).toBe('cancelled')
    expect(entered).toBe(1)
    await expectCancelledForRequester(params)
    const asks = await listInterrupts(db, o.tenantId, params.runId)
    expect(asks.map(a => a.status)).toEqual(['expired'])
  })
})

describe('a run nobody requested', () => {
  it('is offered every unit not turned off, whatever its access mode', async () => {
    const env = createTestEnv()
    const o = await org()
    await o.setUnit({ access: 'groups' })
    expect(await toolsOfRun(env, await queue(env, o.tenantId, null))).toContain(TOOL)
    await o.setUnit({ enabled: false })
    expect(await toolsOfRun(env, await queue(env, o.tenantId, null))).not.toContain(TOOL)
  })
})
