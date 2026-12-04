// @vitest-fixture-agents
/**
 * Budgets above the run (`services/budgets.ts`): the chain run → agent → domain → tenant, the
 * tenant admin's overrides that may only LOWER a cap, the chat caps, and the per-domain claims.
 *
 * - with no ceilings and no overrides nothing new is checked, and a run's meter carries no agent
 *   or domain cap;
 * - the cap in force is the lower of code and override; the first level reached answers, with
 *   `details: { scope, key, limit, spent }`;
 * - a domain's cap (spend or active runs) stops that domain only: another unit's spend or runs
 *   never count toward it, and a run in another domain keeps going;
 * - the kit chat's caps count chat rows only, per tenant and per person, on both chat endpoints;
 * - `/api/budget-overrides` is admin-only, refuses a value above the ceiling, 404s an unknown
 *   agent or unit and `core`;
 * - every read names the tenant: one organisation's overrides and spend never reach another's.
 */

import { conversations, messages } from '@rocketflare/kit-ai/schema'
import { BudgetExceededError } from '@rocketflare/kit-ai/spend/internal/budgets'
import { MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import { budgetOverviewSchema } from '@rocketflare/kit-contracts/budgets'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRuns, aiUsage, budgetOverrides } from '@/db/schema'
import { assertDomainSpend, chainRunBudget, resolveBudgetChain } from '../../src/budgets/budgets'
import {
  AgentBudgetExceededError,
  budgetFor,
  createRunMeter,
} from '../../src/budgets/internal/meter'
import type { AnyAgentDefinition } from '../../src/definition'
import { enqueueRun } from '../../src/runs/internal/runs'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const FIXTURE_UNIT = 'fixture'
const OTHER_UNIT = 'other-unit'
const usd = (n: number) => Math.round(n * MICROCENTS_PER_USD)

const logger = (() => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
})()

const originalAgent = AGENTS[FIXTURE_AGENT]
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

/** The fixture agent, non-exclusive, with whatever `meta.budget` the test declares in code. */
function installAgent(budget?: AnyAgentDefinition['meta']['budget']) {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, exclusive: false, inputSchema: z.any(), budget },
    run: async () => ({}),
  } as AnyAgentDefinition
}

async function actor(role: 'owner' | 'admin' | 'member' = 'admin') {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  return {
    user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

/** A colleague in the same tenant, with a session. */
async function colleague(tenantId: string, role: 'admin' | 'member' = 'member') {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return {
    user,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
  }
}

const override = (
  tenantId: string,
  scope: 'agent' | 'domain',
  key: string,
  caps: { dailyUsd?: number; maxActiveRuns?: number }
) =>
  db.insert(budgetOverrides).values({
    tenantId,
    scope,
    key,
    dailyCostMicrocents: caps.dailyUsd === undefined ? null : usd(caps.dailyUsd),
    maxActiveRuns: caps.maxActiveRuns ?? null,
  })

/** A settled or active run row, stamped with a domain. */
async function runRow(
  tenantId: string,
  opts: { agentKey?: string; domain?: string; status?: 'running' | 'succeeded'; key?: string } = {}
) {
  const [row] = await db
    .insert(agentRuns)
    .values({
      tenantId,
      agentKey: (opts.agentKey ?? FIXTURE_AGENT) as typeof FIXTURE_AGENT,
      status: opts.status ?? 'succeeded',
      input: { text: 'x' },
      domain: opts.domain ?? FIXTURE_UNIT,
      concurrencyKey: opts.key ?? null,
    })
    .returning()
  if (!row) throw new Error('run insert failed')
  return row
}

/** Priced spend today, billed to `runId` when given, under `domain`. */
const spend = (
  tenantId: string,
  amountUsd: number,
  opts: { runId?: string; domain?: string; feature?: string; userId?: string } = {}
) =>
  db.insert(aiUsage).values({
    tenantId,
    agentRunId: opts.runId ?? null,
    userId: opts.userId ?? null,
    domain: opts.domain ?? 'core',
    feature: opts.feature ?? `agent:${FIXTURE_AGENT}`,
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    costMicrocents: usd(amountUsd),
  })

const enqueue = (env: TestEnv, tenantId: string, agentKey = FIXTURE_AGENT) =>
  enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey,
    input: agentKey === FIXTURE_AGENT_B ? { topic: 'x' } : { text: 'x' },
    userId: null,
  })

const refusal = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    e => e as { statusCode?: number; code?: string; details?: unknown }
  )
  return err && { statusCode: err.statusCode, code: err.code, details: err.details }
}

// ---- nothing set ----------------------------------------------------------------------------

describe('with no ceilings and no overrides', () => {
  it('the chain has no agent or domain cap, and a run meter carries none', async () => {
    const a = await actor()
    const env = createTestEnv()
    const cfg = loadConfig(env)
    const chain = await resolveBudgetChain(
      db,
      cfg,
      agentDirectory,
      testHost.units,
      a.tenant.id,
      FIXTURE_AGENT
    )
    expect(chain.agent).toEqual({
      key: FIXTURE_AGENT,
      dailyMicrocents: undefined,
      maxActiveRuns: undefined,
    })
    expect(chain.domain).toEqual({
      key: FIXTURE_UNIT,
      dailyMicrocents: undefined,
      maxActiveRuns: undefined,
    })
    expect(chainRunBudget(budgetFor(cfg), chain)).toEqual(budgetFor(cfg))
    // Lots of spend and runs in the domain: nothing refuses.
    await spend(a.tenant.id, 1000, { domain: FIXTURE_UNIT })
    expect((await enqueue(env, a.tenant.id)).deduplicated).toBe(false)
  })

  it('a core run has no domain level at all', async () => {
    const a = await actor()
    const cfg = loadConfig(createTestEnv())
    const chain = await resolveBudgetChain(
      db,
      cfg,
      agentDirectory,
      testHost.units,
      a.tenant.id,
      FIXTURE_AGENT,
      'core'
    )
    expect(chain.domain).toBeNull()
  })
})

// ---- the chain ------------------------------------------------------------------------------

describe('the chain: the lower of code and override, tightest first', () => {
  it('an override lowers a code ceiling and never raises it', async () => {
    installAgent({ dailyCostUsd: 5, maxActiveRuns: 3 })
    const a = await actor()
    const cfg = loadConfig(createTestEnv())
    await override(a.tenant.id, 'agent', FIXTURE_AGENT, { dailyUsd: 2, maxActiveRuns: 10 })
    const chain = await resolveBudgetChain(
      db,
      cfg,
      agentDirectory,
      testHost.units,
      a.tenant.id,
      FIXTURE_AGENT
    )
    expect(chain.agent).toMatchObject({ dailyMicrocents: usd(2), maxActiveRuns: 3 })
  })

  it('an override sets a cap where code set none', async () => {
    const a = await actor()
    const cfg = loadConfig(createTestEnv())
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { maxActiveRuns: 4 })
    const chain = await resolveBudgetChain(
      db,
      cfg,
      agentDirectory,
      testHost.units,
      a.tenant.id,
      FIXTURE_AGENT
    )
    expect(chain.domain).toMatchObject({ maxActiveRuns: 4, dailyMicrocents: undefined })
  })

  it('agent before domain before tenant: the first cap reached answers, and names itself', async () => {
    installAgent({ dailyCostUsd: 1 })
    const env = createTestEnv({ AGENT_TENANT_DAILY_COST_USD: '1' })
    const a = await actor()
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 1 })
    const run = await runRow(a.tenant.id)
    await spend(a.tenant.id, 1, { runId: run.id, domain: FIXTURE_UNIT })

    // All three are reached: the agent answers.
    expect(await refusal(enqueue(env, a.tenant.id))).toEqual({
      statusCode: 429,
      code: 'ai_budget_exceeded',
      details: expect.objectContaining({ scope: 'agent', key: FIXTURE_AGENT, limit: 1, spent: 1 }),
    })
    // Without the agent's cap, the domain's.
    installAgent()
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({
      details: { scope: 'domain', key: FIXTURE_UNIT, limit: 1, spent: 1 },
    })
    // Without the domain's, the tenant's — the same error as before, and it now names itself too.
    await db.delete(budgetOverrides).where(eq(budgetOverrides.tenantId, a.tenant.id))
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({
      code: 'ai_budget_exceeded',
      details: { scope: 'tenant', key: a.tenant.id, usedUsd: 1, maxUsd: 1, limit: 1, spent: 1 },
    })
  })

  it('a running run meets its agent and domain caps before every call', async () => {
    const a = await actor()
    const env = createTestEnv()
    const cfg = loadConfig(env)
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 0.5 })
    const run = await runRow(a.tenant.id, { status: 'running' })
    const meter = await createRunMeter({
      db,
      tenantId: a.tenant.id,
      runId: run.id,
      userId: null,
      agentKey: FIXTURE_AGENT,
      domain: run.domain,
      budget: chainRunBudget(
        budgetFor(cfg),
        await resolveBudgetChain(
          db,
          cfg,
          agentDirectory,
          testHost.units,
          a.tenant.id,
          FIXTURE_AGENT,
          run.domain
        )
      ),
      billedToPlatform: false,
      logger,
    })
    await meter.check()
    await meter.record({
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      usage: { inputTokens: 200_000, outputTokens: 0 },
    })
    // The row carries the run's domain, which is what the cap sums.
    const [row] = await db.select().from(aiUsage).where(eq(aiUsage.agentRunId, run.id))
    expect(row?.domain).toBe(FIXTURE_UNIT)
    const err = await meter.check().catch(e => e as AgentBudgetExceededError)
    expect(err).toBeInstanceOf(AgentBudgetExceededError)
    expect(err).toMatchObject({ limit: 'domain_daily_cost', key: FIXTURE_UNIT })
  })
})

// ---- a domain's cap stops that domain only ---------------------------------------------------

describe("a domain's cap stops that domain only", () => {
  it("another unit's spend never counts toward it, and its own does", async () => {
    installAgent()
    const env = createTestEnv()
    const a = await actor()
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 1 })
    await override(a.tenant.id, 'domain', OTHER_UNIT, { dailyUsd: 1 })
    // The other unit is far over ITS cap; chat and knowledge spend sit in core.
    await spend(a.tenant.id, 50, { domain: OTHER_UNIT })
    await spend(a.tenant.id, 50, { domain: 'core', feature: 'chat' })
    expect((await enqueue(env, a.tenant.id)).deduplicated).toBe(false)

    await spend(a.tenant.id, 1, { domain: FIXTURE_UNIT })
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({
      statusCode: 429,
      details: { scope: 'domain', key: FIXTURE_UNIT },
    })
  })

  it('a run in another domain keeps going while this one is at its cap', async () => {
    const a = await actor()
    const cfg = loadConfig(createTestEnv())
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 1 })
    await spend(a.tenant.id, 1, { domain: FIXTURE_UNIT })
    const meterIn = async (domain: string) => {
      const run = await runRow(a.tenant.id, { status: 'running', domain })
      return createRunMeter({
        db,
        tenantId: a.tenant.id,
        runId: run.id,
        userId: null,
        agentKey: FIXTURE_AGENT,
        domain,
        budget: chainRunBudget(
          budgetFor(cfg),
          await resolveBudgetChain(
            db,
            cfg,
            agentDirectory,
            testHost.units,
            a.tenant.id,
            FIXTURE_AGENT,
            domain
          )
        ),
        billedToPlatform: false,
        logger,
      })
    }
    await expect((await meterIn(FIXTURE_UNIT)).check()).rejects.toThrow(AgentBudgetExceededError)
    await expect((await meterIn(OTHER_UNIT)).check()).resolves.toBeUndefined()
  })

  it("a unit's streamChat meets its domain's daily cap, and only its own", async () => {
    const a = await actor()
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 1 })
    await spend(a.tenant.id, 5, { domain: OTHER_UNIT, feature: 'other-unit:ask' })
    await expect(
      assertDomainSpend(db, testHost.units, a.tenant.id, FIXTURE_UNIT)
    ).resolves.toBeUndefined()
    await expect(
      assertDomainSpend(db, testHost.units, a.tenant.id, OTHER_UNIT)
    ).resolves.toBeUndefined()
    await spend(a.tenant.id, 1, { domain: FIXTURE_UNIT, feature: 'fixture:ask' })
    const err = await assertDomainSpend(db, testHost.units, a.tenant.id, FIXTURE_UNIT).catch(
      e => e as BudgetExceededError
    )
    expect(err).toBeInstanceOf(BudgetExceededError)
    expect(err).toMatchObject({ statusCode: 429, scope: 'domain', key: FIXTURE_UNIT })
  })
})

// ---- claims per domain ----------------------------------------------------------------------

describe('active runs per agent and per domain (counted rows, never a Map)', () => {
  it("the domain's claim refuses a run of any of its agents, and other domains' runs do not count", async () => {
    const env = createTestEnv()
    const a = await actor()
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { maxActiveRuns: 1 })
    // Five active runs elsewhere, one settled run here: under the cap.
    for (let i = 0; i < 5; i++) {
      await runRow(a.tenant.id, { status: 'running', domain: OTHER_UNIT, key: `o${i}` })
    }
    await runRow(a.tenant.id, { status: 'succeeded' })
    expect((await enqueue(env, a.tenant.id, FIXTURE_AGENT_B)).deduplicated).toBe(false)
    // That run holds the domain's one claim: the other fixture agent is refused too.
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({
      statusCode: 429,
      code: 'agent_runs_limit',
      details: { scope: 'domain', key: FIXTURE_UNIT, limit: 1, spent: 1, active: 1, max: 1 },
    })
  })

  it("the agent's claim counts that agent's runs only", async () => {
    installAgent({ maxActiveRuns: 1 })
    const env = createTestEnv()
    const a = await actor()
    await runRow(a.tenant.id, { status: 'running', agentKey: FIXTURE_AGENT_B, key: 'b' })
    expect((await enqueue(env, a.tenant.id)).deduplicated).toBe(false)
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({
      code: 'agent_runs_limit',
      details: { scope: 'agent', key: FIXTURE_AGENT },
    })
  })

  it('the tenant cap still sits above them, unchanged', async () => {
    const env = createTestEnv({ AGENT_MAX_ACTIVE_RUNS_PER_TENANT: '1' })
    const a = await actor()
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { maxActiveRuns: 10 })
    await runRow(a.tenant.id, { status: 'running', domain: OTHER_UNIT, key: 'x' })
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({
      code: 'agent_runs_limit',
      details: { scope: 'tenant', active: 1, max: 1 },
    })
  })
})

// ---- chat -----------------------------------------------------------------------------------

describe('the chat caps', () => {
  const thread = async (tenantId: string, userId: string) => {
    const [row] = await db
      .insert(conversations)
      .values({ tenantId, userId, provider: 'anthropic', model: 'claude-sonnet-4-5' })
      .returning()
    return row?.id ?? ''
  }
  const send = (env: TestEnv, cookie: Record<string, string>, id: string) =>
    request(
      `/api/chat/conversations/${id}/messages`,
      { method: 'POST', headers: cookie },
      { env, json: { content: 'Hello' } }
    )
  const agui = (env: TestEnv, cookie: Record<string, string>) =>
    request(
      '/api/agui/run',
      { method: 'POST', headers: cookie },
      {
        env,
        json: {
          threadId: crypto.randomUUID(),
          runId: crypto.randomUUID(),
          state: {},
          messages: [{ id: crypto.randomUUID(), role: 'user', content: 'Hello' }],
          tools: [],
          context: [],
        },
      }
    )

  /** The status, after reading the whole stream (so its writes land before the next step). */
  const streamed = async (res: Promise<Response>) => {
    const r = await res
    await r.text()
    return r.status
  }
  const turnsOf = async (conversationId: string) =>
    (await db.select().from(messages).where(eq(messages.conversationId, conversationId))).length

  it("refuse a turn once the organisation's chat spend today reaches its cap, on both endpoints", async () => {
    const env = createTestEnv({ CHAT_TENANT_DAILY_COST_USD: '1' })
    const a = await actor('member')
    const id = await thread(a.tenant.id, a.user.id)
    // Agent runs, a unit's streamChat and knowledge are not chat spend.
    const run = await runRow(a.tenant.id)
    await spend(a.tenant.id, 5, { runId: run.id, domain: FIXTURE_UNIT })
    await spend(a.tenant.id, 5, { domain: FIXTURE_UNIT, feature: 'fixture:ask' })
    await spend(a.tenant.id, 5, { feature: 'knowledge.embeddings' })
    // Under the cap: the turn streams.
    expect(await streamed(send(env, a.cookie, id))).toBe(200)
    const turnsBefore = await turnsOf(id)

    await spend(a.tenant.id, 1, { feature: 'chat:compaction' })
    for (const res of [await send(env, a.cookie, id), await agui(env, a.cookie)]) {
      expect(res.status).toBe(429)
      expect(await json(res)).toMatchObject({
        code: 'ai_budget_exceeded',
        // The turn that streamed above is chat spend too.
        details: { scope: 'chat', key: 'core', limit: 1, spent: expect.closeTo(1, 4) },
      })
    }
    // Refused before any row: no user turn was persisted for either.
    expect(await turnsOf(id)).toBe(turnsBefore)
  })

  it('the per-person cap stops that person only', async () => {
    const env = createTestEnv({ CHAT_USER_DAILY_COST_USD: '0.5' })
    const a = await actor('member')
    const b = await colleague(a.tenant.id)
    await spend(a.tenant.id, 0.5, { feature: 'chat', userId: a.user.id })
    const res = await send(env, a.cookie, await thread(a.tenant.id, a.user.id))
    expect(res.status).toBe(429)
    expect(await json(res)).toMatchObject({
      details: { scope: 'chat_user', key: a.user.id, limit: 0.5, spent: 0.5 },
    })
    expect(await streamed(send(env, b.cookie, await thread(a.tenant.id, b.user.id)))).toBe(200)
  })

  it('unset, chat has no cap whatever it spent', async () => {
    const env = createTestEnv()
    const a = await actor('member')
    await spend(a.tenant.id, 10_000, { feature: 'chat', userId: a.user.id })
    expect(await streamed(send(env, a.cookie, await thread(a.tenant.id, a.user.id)))).toBe(200)
  })
})

// ---- the admin API --------------------------------------------------------------------------

describe('/api/budget-overrides', () => {
  const put = (
    env: TestEnv,
    cookie: Record<string, string>,
    path: string,
    body: Record<string, unknown>
  ) =>
    request(
      `/api/budget-overrides/${path}`,
      { method: 'PUT', headers: cookie },
      { env, json: body }
    )

  it('lists every unit and agent with ceiling, override, cap in force, spend and runs', async () => {
    installAgent({ dailyCostUsd: 5 })
    const env = createTestEnv({ AGENT_TENANT_DAILY_COST_USD: '20' })
    const a = await actor()
    const run = await runRow(a.tenant.id, { status: 'running', key: 'r' })
    await spend(a.tenant.id, 0.25, { runId: run.id, domain: FIXTURE_UNIT })
    expect((await put(env, a.cookie, `agent/${FIXTURE_AGENT}`, { dailyCostUsd: 2 })).status).toBe(
      200
    )
    const res = await request('/api/budget-overrides', { headers: a.cookie }, { env })
    expect(res.status).toBe(200)
    const body = budgetOverviewSchema.parse(await json(res))
    expect(body.targets.find(t => t.scope === 'agent' && t.key === FIXTURE_AGENT)).toEqual({
      scope: 'agent',
      key: FIXTURE_AGENT,
      ceiling: { dailyCostUsd: 5, maxActiveRuns: 50 },
      override: { dailyCostUsd: 2, maxActiveRuns: null },
      effective: { dailyCostUsd: 2, maxActiveRuns: 50 },
      spentTodayUsd: 0.25,
      activeRuns: 1,
    })
    expect(body.targets.find(t => t.scope === 'domain' && t.key === FIXTURE_UNIT)).toMatchObject({
      override: null,
      spentTodayUsd: 0.25,
      activeRuns: 1,
    })
    expect(body.targets.some(t => t.key === 'core')).toBe(false)
    expect(body.tenant).toMatchObject({ dailyCostUsd: 20, spentTodayUsd: 0.25, activeRuns: 1 })
  })

  it('sets, replaces and removes an override; an absent axis has none', async () => {
    const env = createTestEnv()
    const a = await actor()
    const first = await put(env, a.cookie, `domain/${FIXTURE_UNIT}`, {
      dailyCostUsd: 3,
      maxActiveRuns: 2,
    })
    expect(await json(first)).toMatchObject({ dailyCostUsd: 3, maxActiveRuns: 2 })
    const second = await put(env, a.cookie, `domain/${FIXTURE_UNIT}`, { maxActiveRuns: 1 })
    expect(await json(second)).toMatchObject({ dailyCostUsd: null, maxActiveRuns: 1 })
    const del = () =>
      request(
        `/api/budget-overrides/domain/${FIXTURE_UNIT}`,
        { method: 'DELETE', headers: a.cookie },
        { env }
      )
    expect((await del()).status).toBe(204)
    const again = await del()
    expect(again.status).toBe(404)
    expect(await json(again)).toMatchObject({ code: 'budget_override_not_found' })
  })

  it('refuses a value above the ceiling — an override only lowers', async () => {
    installAgent({ dailyCostUsd: 5 })
    const env = createTestEnv({ AGENT_MAX_ACTIVE_RUNS_PER_TENANT: '10' })
    const a = await actor()
    const daily = await put(env, a.cookie, `agent/${FIXTURE_AGENT}`, { dailyCostUsd: 6 })
    expect(daily.status).toBe(400)
    expect(await json(daily)).toMatchObject({
      code: 'budget_above_ceiling',
      details: { ceiling: { dailyCostUsd: 5, maxActiveRuns: 10 } },
    })
    // The tenant's own cap is a ceiling for every domain.
    const runs = await put(env, a.cookie, `domain/${FIXTURE_UNIT}`, { maxActiveRuns: 11 })
    expect(runs.status).toBe(400)
    expect((await put(env, a.cookie, `domain/${FIXTURE_UNIT}`, { maxActiveRuns: 10 })).status).toBe(
      200
    )
  })

  it('404s an agent or unit that is not installed, and core', async () => {
    const env = createTestEnv()
    const a = await actor()
    for (const path of ['agent/no-such-agent', 'domain/no-such-unit', 'domain/core']) {
      const res = await put(env, a.cookie, path, { dailyCostUsd: 1 })
      expect(res.status).toBe(404)
      expect(await json(res)).toMatchObject({ code: 'budget_target_not_found' })
    }
  })

  it('is admin-only', async () => {
    const env = createTestEnv()
    const m = await actor('member')
    expect((await request('/api/budget-overrides', { headers: m.cookie }, { env })).status).toBe(
      403
    )
    expect((await put(env, m.cookie, `domain/${FIXTURE_UNIT}`, { dailyCostUsd: 1 })).status).toBe(
      403
    )
  })
})

// ---- tenant isolation -----------------------------------------------------------------------

describe('tenant isolation', () => {
  it("one organisation's overrides, spend and runs never reach another's", async () => {
    const env = createTestEnv()
    const a = await actor()
    const b = await actor()
    await override(a.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 1, maxActiveRuns: 1 })
    await runRow(a.tenant.id, { status: 'running', key: 'a' })
    await spend(a.tenant.id, 1, { domain: FIXTURE_UNIT })
    expect(await refusal(enqueue(env, a.tenant.id))).toMatchObject({ statusCode: 429 })

    // B has no override: A's row, A's run and A's spend are not B's.
    expect((await enqueue(env, b.tenant.id)).deduplicated).toBe(false)
    await override(b.tenant.id, 'domain', FIXTURE_UNIT, { dailyUsd: 1, maxActiveRuns: 5 })
    expect((await enqueue(env, b.tenant.id, FIXTURE_AGENT_B)).deduplicated).toBe(false)

    const res = await request('/api/budget-overrides', { headers: b.cookie }, { env })
    const body = budgetOverviewSchema.parse(await json(res))
    expect(body.targets.find(t => t.scope === 'domain' && t.key === FIXTURE_UNIT)).toMatchObject({
      override: { dailyCostUsd: 1, maxActiveRuns: 5 },
      spentTodayUsd: 0,
      activeRuns: 2,
    })
    // B's DELETE cannot remove A's row.
    await request(
      `/api/budget-overrides/domain/${FIXTURE_UNIT}`,
      { method: 'DELETE', headers: b.cookie },
      { env }
    )
    const left = await db
      .select()
      .from(budgetOverrides)
      .where(and(eq(budgetOverrides.tenantId, a.tenant.id), eq(budgetOverrides.key, FIXTURE_UNIT)))
    expect(left).toHaveLength(1)
  })
})
