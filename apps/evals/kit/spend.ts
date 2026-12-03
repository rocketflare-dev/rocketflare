/**
 * What a case cost, read from the ledger rather than from the stream: every model call the
 * app makes is an `ai_usage` row (`recordUsage`), priced at write time from the shared price table.
 * A case runs in its own tenant, so "every row in the tenant except the judge's" is exactly the
 * target's spend — chat turn, agent tool loop and anything they triggered.
 */
import { createHash } from 'node:crypto'
import { and, eq, ne, sql } from 'drizzle-orm'
import type { UsageSummary } from 'vitest-evals'
import { aiUsage } from '@rocketflare/kit-ai/schema'
import type { AiSpendDatabase } from '@rocketflare/kit-ai/spend/internal/database'

export const JUDGE_FEATURE = 'evals.judge'

export async function tenantSpend(
  db: AiSpendDatabase,
  tenantId: string
): Promise<Pick<UsageSummary, 'inputTokens' | 'outputTokens' | 'totalTokens' | 'costUsd'>> {
  const [row] = await db
    .select({
      input: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::int`,
      output: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::int`,
      cost: sql<number | null>`sum(${aiUsage.costMicrocents})::float8`,
    })
    .from(aiUsage)
    .where(and(eq(aiUsage.tenantId, tenantId), ne(aiUsage.feature, JUDGE_FEATURE)))
  const inputTokens = Number(row?.input ?? 0)
  const outputTokens = Number(row?.output ?? 0)
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    // microcents → USD. Null (an unpriced model) stays unknown rather than reading as free.
    ...(row?.cost !== null && row?.cost !== undefined ? { costUsd: Number(row.cost) / 1e8 } : {}),
  }
}

/** A short, stable hash of the prompt text a case ran with — what `--compare` groups runs by. */
export function promptHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12)
}

type Spent = Awaited<ReturnType<typeof tenantSpend>>

/** `after` minus `before` — a case's spend in a tenant other cases share. `before` null = `after`. */
export function spendSince(before: Spent | null, after: Spent): Spent {
  if (!before) return after
  const inputTokens = (after.inputTokens ?? 0) - (before.inputTokens ?? 0)
  const outputTokens = (after.outputTokens ?? 0) - (before.outputTokens ?? 0)
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    ...(after.costUsd !== undefined ? { costUsd: after.costUsd - (before.costUsd ?? 0) } : {}),
  }
}
