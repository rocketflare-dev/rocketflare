/**
 * Per-agent stats for the agents page (`GET /api/agents/stats`): runs, outcomes, tokens, cost and
 * mean duration over a window, plus each agent's newest run. Three grouped queries — counts,
 * spend, the last run — never one per agent, so the page costs the same with fifty agents as two.
 *
 * Scope is the caller's: `read AgentRun` is asserted from `auth.ability` first (403), then
 * `visibleRunsSql(auth)` narrows a member to the runs they may open,
 * exactly as the runs list does, so a member's metrics never include work they cannot open. Child runs count as runs of
 * their own agent; `lastRun` is top-level only, since the page links straight to it.
 */

import { aiUsage } from '@rocketflare/kit-ai/schema'
import { MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import {
  ACTIVE_RUN_STATUSES,
  type AgentKey,
  type AgentStats,
  type AgentStatsResponse,
} from '@rocketflare/kit-contracts/registry/agents'
import type { KitContractsSlice } from '@rocketflare/kit-contracts/registry/contracts'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { and, desc, eq, gte, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { AgentDirectory } from '../definition'
import type { AgentsDatabase } from '../internal/database'
import { agentRuns } from '../schema'
import { type RunCaller, visibleRunsSql } from './internal/visibility'

export async function agentStats(
  db: AgentsDatabase,
  scope: {
    tenantId: string
    auth: RunCaller
    agents: AgentDirectory
    /** The app's contracts (`contractsOf(c)`): every agent key gets a row, runs or not. */
    contracts: KitContractsSlice<'agents'>
  },
  days: number,
  now: Date = new Date()
): Promise<AgentStatsResponse> {
  assertCan(scope.auth.ability, 'read', 'AgentRun')
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  const visible: SQL | undefined = and(
    eq(agentRuns.tenantId, scope.tenantId),
    visibleRunsSql(scope.auth)
  )
  const inWindow = and(visible, gte(agentRuns.createdAt, since))

  const [counts, spend, last] = await Promise.all([
    db
      .select({
        agentKey: agentRuns.agentKey,
        runs: sql<number>`count(*)::int`,
        succeeded: sql<number>`count(*) filter (where ${agentRuns.status} = 'succeeded')::int`,
        failed: sql<number>`count(*) filter (where ${agentRuns.status} = 'failed')::int`,
        active: sql<number>`count(*) filter (where ${inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES])})::int`,
        avgMs: sql<
          number | null
        >`avg(extract(epoch from (${agentRuns.finishedAt} - coalesce(${agentRuns.startedAt}, ${agentRuns.createdAt}))) * 1000) filter (where ${agentRuns.finishedAt} is not null)`,
      })
      .from(agentRuns)
      .where(inWindow)
      .groupBy(agentRuns.agentKey),
    db
      .select({
        agentKey: agentRuns.agentKey,
        tokens: sql<number>`coalesce(sum(${aiUsage.inputTokens} + ${aiUsage.outputTokens} + ${aiUsage.cacheReadTokens} + ${aiUsage.cacheWriteTokens}), 0)::bigint`,
        cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint`,
      })
      .from(aiUsage)
      .innerJoin(agentRuns, eq(agentRuns.id, aiUsage.agentRunId))
      .where(and(eq(aiUsage.tenantId, scope.tenantId), inWindow))
      .groupBy(agentRuns.agentKey),
    db
      .selectDistinctOn([agentRuns.agentKey], {
        agentKey: agentRuns.agentKey,
        id: agentRuns.id,
        status: agentRuns.status,
        createdAt: agentRuns.createdAt,
        finishedAt: agentRuns.finishedAt,
      })
      .from(agentRuns)
      .where(and(visible, isNull(agentRuns.parentRunId)))
      .orderBy(agentRuns.agentKey, desc(agentRuns.createdAt)),
  ])

  const byKey = new Map<AgentKey, AgentStats>(
    scope.contracts.agents.AGENT_KEYS.map(agentKey => [
      agentKey,
      {
        agentKey,
        runs: 0,
        succeeded: 0,
        failed: 0,
        active: 0,
        tokens: 0,
        costUsd: 0,
        avgDurationMs: null,
        lastRun: null,
      },
    ])
  )
  // A row of an agent this deployment no longer registers has nowhere to show.
  const entry = (key: string) => (scope.agents.get(key) ? byKey.get(key as AgentKey) : undefined)
  for (const row of counts) {
    const stats = entry(row.agentKey)
    if (!stats) continue
    stats.runs = Number(row.runs)
    stats.succeeded = Number(row.succeeded)
    stats.failed = Number(row.failed)
    stats.active = Number(row.active)
    stats.avgDurationMs = row.avgMs === null ? null : Math.round(Number(row.avgMs))
  }
  for (const row of spend) {
    const stats = entry(row.agentKey)
    if (!stats) continue
    stats.tokens = Number(row.tokens)
    stats.costUsd = Number(row.cost) / MICROCENTS_PER_USD
  }
  for (const row of last) {
    const stats = entry(row.agentKey)
    if (!stats) continue
    stats.lastRun = {
      id: row.id,
      status: row.status,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
    }
  }
  return { since, items: [...byKey.values()] }
}
