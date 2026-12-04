// @vitest-fixture-agents
/**
 * A run's tree spend: what the run itself spent, and every run it spawned and theirs. The run
 * budget meters the tree (a child's budget is carved from its parent's, so a child's spend must
 * not escape the parent's cap), and the run timeline shows both the run's own spend and the
 * tree's. The tree is followed through `agent_runs.parent_run_id`, inside the run's tenant only.
 * An agent's daily cap reads every run of THAT agent in the tenant, and no other.
 */

import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { describe, expect, it, vi } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { agentRuns, aiUsage } from '@/db/schema'
import {
  AgentBudgetExceededError,
  createRunMeter,
  type RunBudget,
} from '../../../../../packages/kit-agents/src/budgets/meter'
import { runTimeline } from '../../../../../packages/kit-agents/src/runs/timeline'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())
function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

async function insertRun(
  tenantId: string,
  userId: string,
  parentRunId: string | null = null,
  agentKey = FIXTURE_AGENT
) {
  const [run] = await db
    .insert(agentRuns)
    .values({
      tenantId,
      agentKey,
      status: 'running',
      input: { text: 'x' },
      requestedByUserId: userId,
      parentRunId,
    })
    .returning()
  if (!run) throw new Error('fixture insert failed')
  return run
}

/** One priced call of `tokens` input tokens costing `micro` microcents, booked to `runId`. */
async function spend(tenantId: string, runId: string, tokens: number, micro: number) {
  await db.insert(aiUsage).values({
    tenantId,
    agentRunId: runId,
    feature: `agent:${FIXTURE_AGENT}`,
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    inputTokens: tokens,
    costMicrocents: micro,
  })
}

/**
 * root → child → grandchild, a sibling root beside it, and a run of ANOTHER tenant whose parent
 * id names the root (with usage booked under the root's tenant), each with its own spend.
 */
async function tree() {
  const { tenant, user } = await createTestTenantWithUser(db, 'admin')
  const other = await createTestTenantWithUser(db, 'admin')
  const root = await insertRun(tenant.id, user.id)
  const child = await insertRun(tenant.id, user.id, root.id)
  const grandchild = await insertRun(tenant.id, user.id, child.id)
  const sibling = await insertRun(tenant.id, user.id)
  const foreign = await insertRun(other.tenant.id, other.user.id, root.id)
  await spend(tenant.id, root.id, 100, 1_000)
  await spend(tenant.id, child.id, 200, 2_000)
  await spend(tenant.id, grandchild.id, 400, 4_000)
  await spend(tenant.id, sibling.id, 800, 8_000)
  await spend(tenant.id, foreign.id, 1_600, 16_000)
  await spend(other.tenant.id, foreign.id, 3_200, 32_000)
  return { tenant, user, root, child, grandchild, sibling }
}

const meterOf = (
  f: { tenant: { id: string }; user: { id: string } },
  runId: string,
  budget: RunBudget
) =>
  createRunMeter({
    db,
    tenantId: f.tenant.id,
    runId,
    userId: f.user.id,
    agentKey: FIXTURE_AGENT,
    budget,
    billedToPlatform: true,
    logger: fakeLogger(),
  })

describe("a run's tree spend", () => {
  it('the meter starts from the run and every run below it, in its tenant only', async () => {
    const f = await tree()
    expect((await meterOf(f, f.root.id, {})).spent()).toMatchObject({
      calls: 3,
      inputTokens: 700,
      costMicrocents: 7_000,
    })
    expect((await meterOf(f, f.child.id, {})).spent()).toMatchObject({
      calls: 2,
      inputTokens: 600,
      costMicrocents: 6_000,
    })
    expect((await meterOf(f, f.grandchild.id, {})).spent()).toMatchObject({
      calls: 1,
      inputTokens: 400,
    })
  })

  it("a descendant's spend counts against the root's token and cost caps", async () => {
    const f = await tree()
    // The root alone spent 100 tokens and 1,000 microcents; its tree 700 and 7,000.
    await expect((await meterOf(f, f.root.id, { maxTokens: 700 })).check()).rejects.toThrow(
      AgentBudgetExceededError
    )
    await expect(
      (await meterOf(f, f.root.id, { maxCostMicrocents: 7_000 })).check()
    ).rejects.toThrow(AgentBudgetExceededError)
    await expect(
      (await meterOf(f, f.root.id, { maxTokens: 701, maxCostMicrocents: 7_001 })).check()
    ).resolves.toBeUndefined()
  })

  it("the timeline shows the run's own spend and its tree's", async () => {
    const f = await tree()
    const timeline = await runTimeline(db, cfg, agentDirectory, f.root)
    expect(timeline.spend.own).toMatchObject({ calls: 1, tokens: 100, costUsd: 0.00001 })
    expect(timeline.spend.tree).toMatchObject({ calls: 3, tokens: 700, costUsd: 0.00007 })
    const ofChild = await runTimeline(db, cfg, agentDirectory, f.child)
    expect(ofChild.spend.own).toMatchObject({ calls: 1, tokens: 200 })
    expect(ofChild.spend.tree).toMatchObject({ calls: 2, tokens: 600 })
  })

  it("an agent's daily cap counts that agent's runs in the tenant, and nothing else", async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'admin')
    const other = await createTestTenantWithUser(db, 'admin')
    const mine = await insertRun(tenant.id, user.id)
    const child = await insertRun(tenant.id, user.id, mine.id, FIXTURE_AGENT_B)
    // A run of the same agent in another tenant, its usage (wrongly) booked under this tenant.
    const foreign = await insertRun(other.tenant.id, other.user.id)
    await spend(tenant.id, mine.id, 10, 1_000)
    await spend(tenant.id, child.id, 20, 2_000)
    await spend(tenant.id, foreign.id, 40, 4_000)
    const f = { tenant, user }
    const daily = (key: string, microcents: number): RunBudget => ({
      agentDaily: { key, microcents },
    })
    await expect((await meterOf(f, mine.id, daily(FIXTURE_AGENT, 1_000))).check()).rejects.toThrow(
      AgentBudgetExceededError
    )
    await expect(
      (await meterOf(f, mine.id, daily(FIXTURE_AGENT, 1_001))).check()
    ).resolves.toBeUndefined()
    await expect(
      (await meterOf(f, child.id, daily(FIXTURE_AGENT_B, 2_001))).check()
    ).resolves.toBeUndefined()
  })
})
