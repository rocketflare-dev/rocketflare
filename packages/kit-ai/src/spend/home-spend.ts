/**
 * kit-ai's spend part of the signed-in Home (`@rocketflare/kit-core/home/home`), carried on its
 * unit through `home-sections.ts`: the last `HOME_SPEND_DAYS` UTC days of AI spend against each
 * configured daily budget. Admin-level only, and only when a budget is set. It reads kit-ai's usage
 * ledger, which is why kit-core does not answer it.
 */
import { MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import { KNOWLEDGE_USAGE_FEATURES } from '@rocketflare/kit-contracts/ai/usage'
import {
  HOME_SPEND_DAYS,
  type HomeSpendLine,
  type HomeSpendScope,
  type HomeSummary,
  lastUtcDays,
} from '@rocketflare/kit-contracts/home'
import type { HomeContext } from '@rocketflare/kit-core/home/home'
import { holdsIn } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import { and, eq, gte, inArray, isNotNull, type SQL, sql } from 'drizzle-orm'
import type { AiConfig } from '../config'
import { aiUsage } from './tables/ai-usage'

const KNOWLEDGE_FEATURE_NAMES = Object.values(KNOWLEDGE_USAGE_FEATURES)

/** What each budget counts: the agents' rows carry a run id, the knowledge base's a feature name. */
const SPEND_SCOPES: Record<
  HomeSpendScope,
  { budget: (cfg: AiConfig) => number | undefined; where: SQL }
> = {
  agents: { budget: cfg => cfg.AGENT_TENANT_DAILY_COST_USD, where: isNotNull(aiUsage.agentRunId) },
  knowledge: {
    budget: cfg => cfg.KNOWLEDGE_TENANT_DAILY_COST_USD,
    where: inArray(aiUsage.feature, KNOWLEDGE_FEATURE_NAMES),
  },
}

export async function homeSpend({
  db,
  cfg,
  auth,
  now,
}: HomeContext): Promise<HomeSummary['spend']> {
  if (!holdsIn(auth, undefined, 'manage', 'AiConfig')) return null
  const scopes = (Object.keys(SPEND_SCOPES) as HomeSpendScope[]).filter(
    s => SPEND_SCOPES[s].budget(cfg) !== undefined
  )
  if (scopes.length === 0) return null
  const keys = lastUtcDays(HOME_SPEND_DAYS, now)
  const since = new Date(`${keys[0]}T00:00:00.000Z`)
  const day = sql<string>`to_char(${aiUsage.at} at time zone 'UTC', 'YYYY-MM-DD')`
  const lines = await Promise.all(
    scopes.map(async (scope): Promise<HomeSpendLine> => {
      const rows = await db
        .select({ day, cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint` })
        .from(aiUsage)
        .where(
          and(
            eq(aiUsage.tenantId, auth.tenantId),
            gte(aiUsage.at, since),
            SPEND_SCOPES[scope].where
          )
        )
        .groupBy(day)
      const byDay = new Map(rows.map(r => [r.day, Number(r.cost) / MICROCENTS_PER_USD]))
      const days = keys.map(date => ({ date, costUsd: byDay.get(date) ?? 0 }))
      return {
        scope,
        dailyBudgetUsd: SPEND_SCOPES[scope].budget(cfg) ?? 0,
        todayUsd: days.at(-1)?.costUsd ?? 0,
        days,
      }
    })
  )
  return { lines }
}
