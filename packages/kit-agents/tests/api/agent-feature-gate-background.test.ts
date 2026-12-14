// @vitest-fixture-agents
/**
 * An agent gated on a feature flag (`AgentMeta.feature`) on the doors with no person in hand: a
 * job's and an event handler's `ctx.startAgentRun`, `ctx.startBoundAgent`, an event trigger and a
 * parent run's `ctx.spawn`. Each reads the flag from the ORGANISATION's features (no session, no
 * user), as every background flag check does, and refuses a start where it is off with 404
 * `feature_disabled`, starting nothing: a caller that asked gets the refusal, and an event
 * delivery, for which a 4xx is a refusal retrying cannot change, logs and acknowledges it. Where
 * the flag is on, each starts the run. `agent-feature-gate.test.ts` holds the person doors.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRuns, featureFlags, tenantFeatureOverrides } from '@kit-app/db/schema'
import { KIT_RUN_SETTLED_EVENT } from '@rocketflare/kit-contracts/plugins/api'
import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { eventCtx } from '@rocketflare/kit-sdk/emit'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  FIXTURE_AGENT,
  FIXTURE_AGENT_B,
  FIXTURE_FLAG,
} from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { runAgent } from '@rocketflare/kit-testkit/internal/agent-runs'
import { deliverEvents } from '@rocketflare/kit-testkit/internal/events'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import { enqueueRun } from '../../src/runs/internal/runs'
import { claimStep, executeRun } from '../../src/runtime/internal/runtime'

const db = setupTestDatabase()
const originals = { ...AGENTS }
afterEach(() => {
  Object.assign(AGENTS, originals)
})

/** The fixture unit's flag is known to the app's contracts at run time, not to its types. */
const FLAG = FIXTURE_FLAG as FeatureName
const BOUND_EVENT = 'fixture.feature.bound'

function silentLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** `key` behind the fixture flag; `extra` replaces its body or adds triggers. */
function gate(key: typeof FIXTURE_AGENT, extra: Partial<AnyAgentDefinition> = {}) {
  AGENTS[key] = {
    ...originals[key],
    meta: {
      ...originals[key].meta,
      exclusive: false,
      inputSchema: z.any(),
      outputSchema: z.any(),
      feature: FLAG,
    },
    ...extra,
  } as AnyAgentDefinition
}

/** An organisation, with the fixture flag turned on for it when `flagOn`. */
async function organisation(flagOn: boolean) {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  if (flagOn) {
    await db.insert(featureFlags).values({ key: FIXTURE_FLAG, state: 'off' }).onConflictDoNothing()
    await db
      .insert(tenantFeatureOverrides)
      .values({ flagKey: FIXTURE_FLAG, tenantId: tenant.id, enabled: true })
  }
  return { userId: user.id, tenantId: tenant.id }
}

const runsOf = (tenantId: string, agentKey: string) =>
  db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), eq(agentRuns.agentKey, agentKey as never)))

const featureDisabled = { statusCode: 404, code: 'feature_disabled' }

function eventContext(env: TestEnv, tenantId: string) {
  return eventCtx({
    db,
    config: loadConfig(env),
    env,
    platform: testPlatform(env),
    units: testHost.units,
    contracts: testHost.contracts,
    actor: systemActor(KIT_UNIT_IDS.core),
    logger: silentLogger(),
    event: {
      id: crypto.randomUUID(),
      name: BOUND_EVENT as never,
      tenantId,
      payload: {} as never,
      occurredAt: new Date(),
    },
  })
}

describe('an agent behind a flag, started with no person in hand', () => {
  it('a job’s startAgentRun is refused where the flag is off, and starts where it is on', async () => {
    gate(FIXTURE_AGENT)
    const env = createTestEnv()
    const ctx = makeJobCtx({ db, env })
    const off = await organisation(false)
    await expect(
      ctx.startAgentRun({ agentKey: FIXTURE_AGENT, tenantId: off.tenantId, input: {} })
    ).rejects.toMatchObject(featureDisabled)
    expect(await runsOf(off.tenantId, FIXTURE_AGENT)).toEqual([])

    const on = await organisation(true)
    const { runId } = await ctx.startAgentRun({
      agentKey: FIXTURE_AGENT,
      tenantId: on.tenantId,
      input: {},
    })
    expect((await runsOf(on.tenantId, FIXTURE_AGENT)).map(r => r.id)).toEqual([runId])
  })

  it('an event handler’s startAgentRun and startBoundAgent are refused where the flag is off', async () => {
    gate(FIXTURE_AGENT, {
      bindable: [{ event: BOUND_EVENT, input: () => ({}) }],
    } as unknown as Partial<AnyAgentDefinition>)
    const env = createTestEnv()
    const off = await organisation(false)
    const ctx = eventContext(env, off.tenantId)
    await expect(ctx.startAgentRun({ agentKey: FIXTURE_AGENT, input: {} })).rejects.toMatchObject(
      featureDisabled
    )
    await expect(ctx.startBoundAgent(FIXTURE_AGENT)).rejects.toMatchObject(featureDisabled)
    expect(await runsOf(off.tenantId, FIXTURE_AGENT)).toEqual([])
  })

  it('an event trigger starts nothing where the flag is off: the delivery logs and acknowledges it', async () => {
    AGENTS[FIXTURE_AGENT] = {
      ...originals[FIXTURE_AGENT],
      meta: { ...originals[FIXTURE_AGENT].meta, exclusive: false },
      run: async () => ({ done: true }),
    } as AnyAgentDefinition
    gate(
      FIXTURE_AGENT_B as typeof FIXTURE_AGENT,
      {
        triggers: [
          {
            event: KIT_RUN_SETTLED_EVENT,
            where: (run: { agentKey: string }) => run.agentKey === FIXTURE_AGENT,
            input: () => ({ topic: 'follow-up' }),
          },
        ],
      } as unknown as Partial<AnyAgentDefinition>
    )
    const env = createTestEnv()
    for (const flagOn of [false, true]) {
      const org = await organisation(flagOn)
      const { run } = await runAgent(env, db, {
        tenantId: org.tenantId,
        agentKey: FIXTURE_AGENT,
        input: { text: 'first' },
        announce: true,
      })
      expect(run.status).toBe('succeeded')
      const delivered = await deliverEvents(env, db)
      expect(delivered.map(d => [d.subscriber, d.outcome])).toContainEqual([
        `trigger:${FIXTURE_AGENT_B}:0`,
        'ack',
      ])
      expect(await runsOf(org.tenantId, FIXTURE_AGENT_B)).toHaveLength(flagOn ? 1 : 0)
    }
  })

  it('a parent’s spawn is refused where the flag is off, creating no child', async () => {
    gate(FIXTURE_AGENT_B as typeof FIXTURE_AGENT)
    AGENTS[FIXTURE_AGENT] = {
      meta: {
        ...originals[FIXTURE_AGENT].meta,
        exclusive: false,
        inputSchema: z.any(),
        outputSchema: z.any(),
      },
      run: async (ctx: AgentContext) => {
        try {
          await ctx.spawn('child', FIXTURE_AGENT_B, {})
          return { refused: null }
        } catch (err) {
          return { refused: (err as { code?: string }).code ?? String(err) }
        }
      },
    } as AnyAgentDefinition
    const env = createTestEnv()
    const off = await organisation(false)
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: off.tenantId,
      agentKey: FIXTURE_AGENT,
      input: {},
      userId: off.userId,
    })
    const params = { runId: run.id, tenantId: off.tenantId }
    const logger = silentLogger()
    expect(await claimStep(db, testPlatform(env), logger, params, { roles: kitRoles })).toBe(true)
    const outcome = await executeRun(db, loadConfig(env), env, logger, params, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      agents: agentDirectory,
    })
    expect(outcome).toMatchObject({ status: 'succeeded' })
    const [parent] = await runsOf(off.tenantId, FIXTURE_AGENT)
    expect(parent?.output).toEqual({ refused: 'feature_disabled' })
    expect(await runsOf(off.tenantId, FIXTURE_AGENT_B)).toEqual([])
  })
})
