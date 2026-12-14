// @vitest-fixture-agents
/**
 * Which agents a run is resolved from, on every path that starts or runs one. Each path must find
 * an agent a PLUGIN registered (the fixture plugin, `packages/kit-testkit/src/fixtures/fixture-agents.ts`), and must
 * find the app's own definition of it — the one a test writes into `AGENTS` — not a copy:
 *
 * - the route, `POST /api/agents/runs`;
 * - a job's `ctx.startAgentRun` (`@testkit/unit` `makeJobCtx`, the real starter);
 * - an event handler's `ctx.startAgentRun` and `ctx.startBoundAgent` (`eventCtx`);
 * - a follow-up trigger on the kit's run-settled event, delivered through the real consumer;
 * - the Workflow class from `createAgentRunWorkflow(host)`, which hands the body no `agents`;
 * - `listAgents(ctx)` and `listBindableAgents(ctx, event)` over the units;
 * - `@testkit/integration` `runAgent` with no `agents` option.
 *
 * The example sales domain's agent is pinned on the same paths in its own surface's tests
 * (`tests/example-sales/api/example-sales.test.ts`).
 */

import { AGENTS } from '@kit-app/api/services/agents/registry'
import { agentRuns } from '@kit-app/db/schema'
import type { AgentKey } from '@kit-app/shared/ai/agents'
import { KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/plugins/api'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { listAgents, listBindableAgents } from '@rocketflare/kit-sdk/ai'
import { eventCtx } from '@rocketflare/kit-sdk/emit'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { runAgent } from '@rocketflare/kit-testkit/internal/agent-runs'
import { deliverEvents } from '@rocketflare/kit-testkit/internal/events'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AnyAgentDefinition } from '../../src/definition'

const db = setupTestDatabase()

const originals = { ...AGENTS }
afterEach(() => {
  Object.assign(AGENTS, originals)
})

/** The event a bindable agent opts in to, for `startBoundAgent` and `listBindableAgents`. */
const BOUND_EVENT = 'fixture.directory.bound'

/**
 * The app's definition of the fixture agent, replaced for the test: a non-exclusive agent whose
 * output names this definition, so a run that settles with it ran THIS one.
 */
function installAgent(extra: Partial<AnyAgentDefinition> = {}) {
  AGENTS[FIXTURE_AGENT] = {
    meta: {
      ...originals[FIXTURE_AGENT].meta,
      exclusive: false,
      inputSchema: z.object({ text: z.string() }),
      outputSchema: z.any(),
    },
    run: async ctx => ({ ranBy: 'directory-paths', text: (ctx.input as { text: string }).text }),
    ...extra,
  } as AnyAgentDefinition
}

function silentLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const runsOf = (tenantId: string, agentKey: string) =>
  db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.agentKey, agentKey as AgentKey)))

describe('a plugin agent is resolved from the app’s agents on every path', () => {
  it('the route starts it', async () => {
    installAgent()
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const res = await request(
      '/api/agents/runs',
      { method: 'POST', headers: cookie },
      { env, json: { agentKey: FIXTURE_AGENT, input: { text: 'route' } } }
    )
    expect(res.status).toBe(202)
    const { id } = await json<{ id: string }>(res)
    expect(stubs(env).workflow?.created.map(c => c.id)).toEqual([id])
    expect(await runsOf(tenant.id, FIXTURE_AGENT)).toMatchObject([
      { id, domain: 'fixture', input: { text: 'route' } },
    ])
  })

  it('a job’s startAgentRun starts it', async () => {
    installAgent()
    const env = createTestEnv()
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ctx = makeJobCtx({ db, env })
    const { runId } = await ctx.startAgentRun({
      agentKey: FIXTURE_AGENT,
      tenantId: tenant.id,
      input: { text: 'job' },
    })
    expect(await runsOf(tenant.id, FIXTURE_AGENT)).toMatchObject([
      { id: runId, domain: 'fixture', input: { text: 'job' } },
    ])
  })

  it('an event handler’s startAgentRun and startBoundAgent start it', async () => {
    installAgent({
      bindable: [{ event: BOUND_EVENT, input: () => ({ text: 'bound' }) }],
    } as unknown as Partial<AnyAgentDefinition>)
    const env = createTestEnv()
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ctx = eventCtx({
      db,
      config: makeJobCtx({ db, env }).config,
      env,
      platform: testPlatform(env),
      units: testHost.units,
      contracts: testHost.contracts,
      actor: systemActor(KIT_UNIT_IDS.core),
      logger: silentLogger(),
      event: {
        id: crypto.randomUUID(),
        name: BOUND_EVENT as never,
        tenantId: tenant.id,
        payload: {} as never,
        occurredAt: new Date(),
      },
    })
    const started = await ctx.startAgentRun({ agentKey: FIXTURE_AGENT, input: { text: 'event' } })
    const bound = await ctx.startBoundAgent(FIXTURE_AGENT)
    const rows = await runsOf(tenant.id, FIXTURE_AGENT)
    expect(rows.map(r => [r.id, r.domain, r.input]).sort()).toEqual(
      [
        [started.runId, 'fixture', { text: 'event' }],
        [bound.runId, 'fixture', { text: 'bound' }],
      ].sort()
    )
  })

  it('a follow-up trigger on the run-settled event starts it', async () => {
    installAgent()
    AGENTS[FIXTURE_AGENT_B] = {
      ...originals[FIXTURE_AGENT_B],
      triggers: [
        {
          event: KIT_RUN_SETTLED_EVENT,
          where: (run: { agentKey: string; status: string }) =>
            run.agentKey === FIXTURE_AGENT && run.status === 'succeeded',
          input: () => ({ topic: 'follow-up' }),
        },
      ],
    } as unknown as AnyAgentDefinition
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const { run } = await runAgent(env, db, {
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'first' },
      userId: user.id,
      announce: true,
    })
    expect(run.status).toBe('succeeded')
    const delivered = await deliverEvents(env, db)
    expect(delivered.map(d => [d.subscriber, d.outcome])).toContainEqual([
      `trigger:${FIXTURE_AGENT_B}:0`,
      'ack',
    ])
    expect(await runsOf(tenant.id, FIXTURE_AGENT_B)).toMatchObject([
      { domain: 'fixture', input: { topic: 'follow-up' }, requestedByUserId: user.id },
    ])
  })

  it('the Workflow class, handed no agents, runs the app’s definition of it', async () => {
    installAgent()
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const ctx = makeJobCtx({ db, env })
    const { runId } = await ctx.startAgentRun({
      agentKey: FIXTURE_AGENT,
      tenantId: tenant.id,
      input: { text: 'workflow' },
      triggeredBy: user.id,
    })
    class Workflow extends createAgentRunWorkflow(testHost) {}
    const { step, names } = createFakeWorkflowStep()
    const outcome = await new Workflow(createExecutionContext(), env).run(
      {
        payload: { runId, tenantId: tenant.id },
        timestamp: new Date(),
        instanceId: runId,
        workflowName: 'rocketflare-agent-run',
      },
      step as never
    )
    expect(outcome.status).toBe('succeeded')
    expect(names).toEqual(['claim', 'execute#0', 'finish'])
    expect(await runsOf(tenant.id, FIXTURE_AGENT)).toMatchObject([
      { id: runId, status: 'succeeded', output: { ranBy: 'directory-paths', text: 'workflow' } },
    ])
  })

  it('the zero-context members list it', async () => {
    installAgent({
      bindable: [{ event: BOUND_EVENT, input: () => ({ text: 'bound' }) }],
    } as unknown as Partial<AnyAgentDefinition>)
    expect((await listAgents(testHost)).map(a => a.key)).toEqual(
      expect.arrayContaining([FIXTURE_AGENT, FIXTURE_AGENT_B])
    )
    expect((await listBindableAgents(testHost, BOUND_EVENT)).map(a => a.key)).toEqual([
      FIXTURE_AGENT,
    ])
  })

  it('the test kit’s runAgent, given no agents, runs the app’s definition of it', async () => {
    installAgent()
    const env = createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const { outcome, run } = await runAgent(env, db, {
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'testkit' },
      userId: user.id,
    })
    expect(outcome.status).toBe('succeeded')
    expect(run).toMatchObject({ domain: 'fixture', output: { ranBy: 'directory-paths' } })
  })
})
