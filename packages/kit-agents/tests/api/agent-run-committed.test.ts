// @vitest-fixture-agents
/**
 * `ctx.committed(value)` through the real runtime and database (`executeRun`, `agent_runs`):
 *   - a run that records what it saved, then fails, reads back `failed` carrying the value;
 *   - a retried attempt that records it again keeps one value, and the run succeeds with it;
 *   - a run that never records reads `committed: null`;
 *   - a cancelled run keeps it too, and a settled row is never rewritten by a late call.
 * The read model is the contract's: each row goes through `toAgentRun` and the app's schema.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRunEffects } from '@kit-app/db/schema'
import { agentRunSchema } from '@kit-app/shared/ai/agents'
import { AiError } from '@rocketflare/kit-ai/models/internal/errors'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import {
  enqueueRun,
  getRun,
  recordCommitted,
  requestCancel,
  toAgentRun,
} from '../../src/runs/internal/runs'
import { claimStep, executeRun } from '../../src/runtime/internal/runtime'

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const originalAgent = AGENTS[FIXTURE_AGENT]

function installAgent(run: (ctx: AgentContext) => Promise<unknown>): void {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as AnyAgentDefinition
}

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

async function claim(env: TestEnv, params: { runId: string; tenantId: string }) {
  return claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })
}

async function enqueueAndClaim(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: {},
    userId: user.id,
  })
  const params = { runId: run.id, tenantId: tenant.id }
  expect(await claim(env, params)).toBe(true)
  return params
}

async function attempt(env: TestEnv, params: { runId: string; tenantId: string }) {
  return executeRun(db, loadConfig(env), env, fakeLogger(), params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
}

/** The run as `GET /api/agents/runs/:id` serves it: the row through the read model and contract. */
async function readRun(params: { runId: string; tenantId: string }) {
  const row = await getRun(db, params.tenantId, params.runId)
  if (!row) throw new Error('run not found')
  return agentRunSchema.parse(toAgentRun(row))
}

describe('ctx.committed', () => {
  it('a run that records, then fails, reads back failed with the value', async () => {
    const env = createTestEnv()
    installAgent(async ctx => {
      const invoiceId = await ctx.once('book-invoice', async () => 'inv-2041')
      await ctx.committed({ invoiceId })
      throw new Error('indexing the invoice failed')
    })
    const params = await enqueueAndClaim(env)

    expect((await attempt(env, params)).status).toBe('failed')

    const run = await readRun(params)
    expect(run.status).toBe('failed')
    expect(run.committed).toEqual({ invoiceId: 'inv-2041' })
    expect(run.output).toBeNull()
  })

  it('a retried run that records twice keeps one value', async () => {
    const env = createTestEnv()
    let booked = 0
    let crash = true
    installAgent(async ctx => {
      const reservationId = await ctx.once('reserve', async () => {
        booked++
        return 'res-77'
      })
      await ctx.committed({ reservationId })
      if (crash) {
        crash = false
        throw new AiError('rate_limit', 'anthropic', 'slow down')
      }
      return { confirmed: true }
    })
    const params = await enqueueAndClaim(env)
    await expect(attempt(env, params)).rejects.toThrow(/slow down/)
    expect((await readRun(params)).committed).toEqual({ reservationId: 'res-77' })
    expect(await claim(env, params)).toBe(true)
    expect((await attempt(env, params)).status).toBe('succeeded')

    const run = await readRun(params)
    expect(run).toMatchObject({ status: 'succeeded', output: { confirmed: true } })
    expect(run.committed).toEqual({ reservationId: 'res-77' })
    expect(booked).toBe(1)
    // The value lives on the run's row, not as an effect of its own.
    const effects = await db
      .select({ key: agentRunEffects.key })
      .from(agentRunEffects)
      .where(
        and(eq(agentRunEffects.tenantId, params.tenantId), eq(agentRunEffects.runId, params.runId))
      )
    expect(effects.map(e => e.key)).toEqual(['reserve'])
  })

  it('a run that never records reads committed: null', async () => {
    const env = createTestEnv()
    installAgent(async () => {
      throw new Error('the reservation service refused')
    })
    const params = await enqueueAndClaim(env)

    expect((await attempt(env, params)).status).toBe('failed')
    expect((await readRun(params)).committed).toBeNull()
  })

  it('a cancelled run keeps the value, and a settled row is never rewritten', async () => {
    const env = createTestEnv()
    installAgent(async ctx => {
      await ctx.committed({ reservationId: 'res-90' })
      await requestCancel(db, ctx.tenantId, ctx.runId, undefined, null, null, kitRoles)
      await ctx.checkCancelled()
      return null
    })
    const params = await enqueueAndClaim(env)

    expect((await attempt(env, params)).status).toBe('cancelled')
    expect((await readRun(params)).committed).toEqual({ reservationId: 'res-90' })

    await recordCommitted(db, params.tenantId, params.runId, { reservationId: 'late' })
    expect((await readRun(params)).committed).toEqual({ reservationId: 'res-90' })
  })
})
