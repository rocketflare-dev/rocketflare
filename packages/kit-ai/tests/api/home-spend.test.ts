/**
 * Home's spend part, pinned in full: which budgets give a line and in what order, what each line
 * counts (agents: rows carrying a run; knowledge: the knowledge features), the 14-day UTC window,
 * the tenant, and who sees it (admin-level only, with a budget set).
 */

import { KNOWLEDGE_USAGE_FEATURES } from '@rocketflare/kit-contracts/ai/usage'
import { HOME_SPEND_DAYS, homeSummarySchema, lastUtcDays } from '@rocketflare/kit-contracts/home'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { describe, expect, it } from 'vitest'
import { agentRuns, aiUsage } from '@/db/schema'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const AGENT = 'home-spend-agent' as AgentKey
const DAY_MS = 86_400_000

async function summary(cookie: Record<string, string>, env: ReturnType<typeof createTestEnv>) {
  const res = await request('/api/home/summary', { headers: cookie }, { env })
  expect(res.status).toBe(200)
  return homeSummarySchema.parse(await json(res))
}

async function workspace() {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const admin = await createTestUser(db)
  await linkUserToTenant(db, admin.id, tenant.id, 'admin')
  const cookie = async (userId: string) =>
    sessionCookieHeader(await createTestSession(db, userId, tenant.id))
  return {
    owner,
    tenant,
    ownerCookie: await cookie(owner.id),
    adminCookie: await cookie(admin.id),
    memberCookie: await cookie(member.id),
  }
}

async function usage(
  tenantId: string,
  userId: string,
  costUsd: number,
  extra: { feature?: string; agentRunId?: string; at?: Date } = {}
) {
  await db.insert(aiUsage).values({
    tenantId,
    userId,
    provider: 'anthropic',
    model: 'claude-test',
    feature: extra.feature ?? 'chat',
    agentRunId: extra.agentRunId,
    inputTokens: 1,
    outputTokens: 1,
    costMicrocents: costUsd * 100_000_000,
    ...(extra.at ? { at: extra.at } : {}),
  })
}

describe('Home spend', () => {
  it('gives one line per configured budget, agents then knowledge, each counting its own rows', async () => {
    const w = await workspace()
    const other = await workspace()
    const [run] = await db
      .insert(agentRuns)
      .values({
        tenantId: w.tenant.id,
        agentKey: AGENT,
        status: 'succeeded',
        input: {},
        requestedByUserId: w.owner.id,
      })
      .returning()
    const now = new Date()
    const yesterday = new Date(now.getTime() - DAY_MS)
    const tooOld = new Date(now.getTime() - (HOME_SPEND_DAYS + 1) * DAY_MS)
    // Agents: a run's row today, one yesterday, one outside the window.
    await usage(w.tenant.id, w.owner.id, 2, { agentRunId: run?.id, feature: `agent:${AGENT}` })
    await usage(w.tenant.id, w.owner.id, 0.5, { agentRunId: run?.id, at: yesterday })
    await usage(w.tenant.id, w.owner.id, 9, { agentRunId: run?.id, at: tooOld })
    // Knowledge: two of its features today; chat counts in neither line.
    await usage(w.tenant.id, w.owner.id, 1, { feature: KNOWLEDGE_USAGE_FEATURES.embeddings })
    await usage(w.tenant.id, w.owner.id, 0.25, { feature: KNOWLEDGE_USAGE_FEATURES.extraction })
    await usage(w.tenant.id, w.owner.id, 7, { feature: 'chat' })
    // Another organisation's spend counts nowhere here.
    await usage(other.tenant.id, other.owner.id, 3, {
      feature: KNOWLEDGE_USAGE_FEATURES.rerank,
    })

    const env = createTestEnv({
      AGENT_TENANT_DAILY_COST_USD: '5',
      KNOWLEDGE_TENANT_DAILY_COST_USD: '2',
    })
    const body = await summary(w.ownerCookie, env)
    const keys = lastUtcDays(HOME_SPEND_DAYS, now)
    const days = (today: number, before: number) =>
      keys.map((date, i) => ({
        date,
        costUsd: i === keys.length - 1 ? today : i === keys.length - 2 ? before : 0,
      }))
    expect(body.spend).toEqual({
      lines: [
        { scope: 'agents', dailyBudgetUsd: 5, todayUsd: 2, days: days(2, 0.5) },
        { scope: 'knowledge', dailyBudgetUsd: 2, todayUsd: 1.25, days: days(1.25, 0) },
      ],
    })
    expect((await summary(w.adminCookie, env)).spend).toEqual(body.spend)
    expect((await summary(w.memberCookie, env)).spend).toBeNull()
  })

  it('gives only the knowledge line when only its budget is set, and nothing with neither', async () => {
    const w = await workspace()
    const knowledgeOnly = createTestEnv({ KNOWLEDGE_TENANT_DAILY_COST_USD: '1' })
    const body = await summary(w.ownerCookie, knowledgeOnly)
    expect(body.spend?.lines.map(l => l.scope)).toEqual(['knowledge'])
    expect(body.spend?.lines[0]?.todayUsd).toBe(0)
    expect((await summary(w.ownerCookie, createTestEnv())).spend).toBeNull()
  })

  it('keeps the summary’s parts in the same order', async () => {
    const w = await workspace()
    const res = await request(
      '/api/home/summary',
      { headers: w.ownerCookie },
      { env: createTestEnv({ AGENT_TENANT_DAILY_COST_USD: '5' }) }
    )
    expect(Object.keys((await json(res)) as object)).toEqual([
      'chat',
      'agents',
      'knowledge',
      'team',
      'spend',
      'activity',
    ])
  })
})
