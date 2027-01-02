/**
 * AI usage ledger: `recordUsage` writes one `ai_usage` row from a provider's usage report,
 * (`tapUsage`, `../models/usage-tap.ts`, is the client wrapper that reports into it), and
 * `summarizeUsage` is the summary `usageSummaryAs` answers to a person for
 * `GET /api/ai/usage/summary` — `manage AiConfig` (admin-level: usage is a cost concern), asserted
 * first, then the range. An agent run meters its own client instead
 * (`packages/kit-agents/src/budgets/internal/meter.ts`): one row per call, carrying the run id, awaited —
 * because the next call's budget check has to see it. `runSpend` and `tenantAgentSpendToday` are
 * the two reads that check runs on.
 *
 * Cost comes from ONE table, `@rocketflare/kit-contracts/ai/pricing`: `recordUsage` freezes a row's
 * cost from it at write time (a later price edit cannot rewrite history), and the summary prices
 * rows that have no stored cost — written before the table existed, or by a caller that passed none
 * — with the same helper, so the page is not half empty. A model the table does not know stays null
 * and shows as "—"; the summary counts those calls in `unpricedCalls` so the UI can say the total
 * is partial.
 */
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import { estimateCostMicrocents, MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import {
  type AiUsageRowSummary,
  type AiUsageSummary,
  aiUsageSummarySchema,
  KNOWLEDGE_USAGE_FEATURES,
  type KnowledgeUsageFeature,
} from '@rocketflare/kit-contracts/ai/usage'
import { BadRequestError } from '@rocketflare/kit-core/http/errors'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { createLogger, type Logger } from '@rocketflare/kit-core/observability/logger'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { and, eq, gte, inArray, isNotNull, lt, or, type SQL, sql } from 'drizzle-orm'
import type { AiConfig } from '../config'
import { aiUsage } from '../schema'
import type { AiSpendDatabase } from './internal/database'
import { estimateTokens } from './tokens'

export interface UsageInput {
  tenantId: string
  userId?: string | null
  feature: string
  provider: AiProvider
  model: string
  usage: TokenUsage
  costMicrocents?: number | null
  /** The agent run this call was billed to — set by the run's meter, never by an agent. */
  agentRunId?: string | null
  /** The unit the spend belongs to (an agent run's `domain`, a unit's `streamChat`); `core` when absent. */
  domain?: string
  /**
   * A unit's one-shot model call (`ctx.ai.structured`): counted against the tenant's agent spend
   * cap as a run's call is. Set by the kit, never by a caller of `recordUsage`.
   */
  unitCall?: boolean
}

/** Returns the cost it froze onto the row (null when the model has no price). */
export async function recordUsage(db: AiSpendDatabase, input: UsageInput): Promise<number | null> {
  const cost =
    input.costMicrocents ?? estimateCostMicrocents(input.provider, input.model, input.usage)
  await db.insert(aiUsage).values({
    tenantId: input.tenantId,
    userId: input.userId ?? null,
    agentRunId: input.agentRunId ?? null,
    domain: input.domain ?? 'core',
    unitCall: input.unitCall ?? false,
    feature: input.feature,
    provider: input.provider,
    model: input.model,
    inputTokens: input.usage.inputTokens,
    outputTokens: input.usage.outputTokens,
    cacheReadTokens: input.usage.cacheReadTokens ?? 0,
    cacheWriteTokens: input.usage.cacheWriteTokens ?? 0,
    costMicrocents: cost,
  })
  return cost
}

/** What a run has spent so far, over every attempt — one row per metered call. */
export interface RunSpend {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** Priced calls only; an unpriced call (a TypeSafe decision) counts in the tokens alone. */
  costMicrocents: number
}

/**
 * What one run has spent, or a set of runs together. `runs` is the run's id, or a subquery that
 * selects run ids: kit-agents hands in its run tree (`runTreeIds`,
 * `@rocketflare/kit-agents/budgets/internal/run-spend`) for a run and every run below it, so this
 * ledger never reads a table above its own package.
 */
export async function runSpend(
  db: AiSpendDatabase,
  tenantId: string,
  runs: string | SQL
): Promise<RunSpend> {
  const [row] = await db
    .select({
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::bigint`,
      outputTokens: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::bigint`,
      cacheReadTokens: sql<number>`coalesce(sum(${aiUsage.cacheReadTokens}), 0)::bigint`,
      cacheWriteTokens: sql<number>`coalesce(sum(${aiUsage.cacheWriteTokens}), 0)::bigint`,
      costMicrocents: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint`,
    })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.tenantId, tenantId),
        typeof runs === 'string'
          ? eq(aiUsage.agentRunId, runs)
          : sql`${aiUsage.agentRunId} IN (${runs})`
      )
    )
  return {
    calls: Number(row?.calls ?? 0),
    inputTokens: Number(row?.inputTokens ?? 0),
    outputTokens: Number(row?.outputTokens ?? 0),
    cacheReadTokens: Number(row?.cacheReadTokens ?? 0),
    cacheWriteTokens: Number(row?.cacheWriteTokens ?? 0),
    costMicrocents: Number(row?.costMicrocents ?? 0),
  }
}

/**
 * What a tenant's agent runs and units' one-shot calls (`ctx.ai.structured`, `unit_call`) have
 * spent since the start of the UTC day `now` falls in, in microcents
 * (`AGENT_TENANT_DAILY_COST_USD`). Those rows only — chat and a unit's `streamChat` have their own
 * surfaces — and priced rows only, so an unpriced model never trips the cap.
 */
export async function tenantAgentSpendToday(
  db: AiSpendDatabase,
  tenantId: string,
  now: Date = new Date()
): Promise<number> {
  const [row] = await db
    .select({ cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint` })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.tenantId, tenantId),
        gte(aiUsage.at, utcDayStart(now)),
        or(isNotNull(aiUsage.agentRunId), eq(aiUsage.unitCall, true))
      )
    )
  return Number(row?.cost ?? 0)
}

/**
 * What a set of runs has spent in a tenant today (UTC), in microcents. Priced rows only. `runs`
 * is a subquery selecting run ids: kit-agents hands in an agent's runs (`agentSpendToday`,
 * `@rocketflare/kit-agents/budgets/internal/run-spend`) for the agent's daily cap.
 */
export async function runsSpendToday(
  db: AiSpendDatabase,
  tenantId: string,
  runs: SQL,
  now: Date = new Date()
): Promise<number> {
  const [row] = await db
    .select({ cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint` })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.tenantId, tenantId),
        gte(aiUsage.at, utcDayStart(now)),
        sql`${aiUsage.agentRunId} IN (${runs})`
      )
    )
  return Number(row?.cost ?? 0)
}

/**
 * What one unit has spent in a tenant today (UTC), in microcents — the domain's daily cap: its
 * agents' runs and its own `streamChat` turns (`ai_usage.domain`). Priced rows only.
 */
export async function domainSpendToday(
  db: AiSpendDatabase,
  tenantId: string,
  domain: string,
  now: Date = new Date()
): Promise<number> {
  const [row] = await db
    .select({ cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint` })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.tenantId, tenantId),
        gte(aiUsage.at, utcDayStart(now)),
        eq(aiUsage.domain, domain)
      )
    )
  return Number(row?.cost ?? 0)
}

/** The ledger features the kit's chat writes: a turn, and the summary that compacts a thread. */
const CHAT_USAGE_FEATURES = ['chat', 'chat:compaction'] as const

/**
 * What the kit's chat has spent in a tenant today (UTC), in microcents — or one person's share of
 * it, with `userId` (`CHAT_TENANT_DAILY_COST_USD` / `CHAT_USER_DAILY_COST_USD`). A unit's
 * `streamChat` is its domain's spend, not chat's, and the knowledge calls a turn makes are
 * knowledge's. Priced rows only.
 */
export async function chatSpendToday(
  db: AiSpendDatabase,
  tenantId: string,
  userId?: string,
  now: Date = new Date()
): Promise<number> {
  const [row] = await db
    .select({ cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint` })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.tenantId, tenantId),
        gte(aiUsage.at, utcDayStart(now)),
        inArray(aiUsage.feature, [...CHAT_USAGE_FEATURES]),
        userId === undefined ? undefined : eq(aiUsage.userId, userId)
      )
    )
  return Number(row?.cost ?? 0)
}

// ---- Knowledge metering --------------------------------------------------------------------------

/** Start of the UTC day `now` falls in. */
const utcDayStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/**
 * Embed `texts` and count what it cost: the provider's own token count when the client reports one
 * (`embedWithUsage` → OpenAI's `usage.prompt_tokens`), else a character estimate
 * (`estimateTokens`, 4 chars per token) — Workers AI and a test fake report nothing.
 */
export async function embedCounted(
  client: CountedEmbedder,
  texts: string[]
): Promise<{ vectors: number[][]; inputTokens: number; estimated: boolean }> {
  if (client.embedWithUsage) {
    const { vectors, inputTokens } = await client.embedWithUsage(texts)
    if (inputTokens !== null) return { vectors, inputTokens, estimated: false }
    return { vectors, inputTokens: estimateTexts(texts), estimated: true }
  }
  const vectors = await client.embed(texts)
  return { vectors, inputTokens: estimateTexts(texts), estimated: true }
}

/**
 * What `embedCounted` calls: an `EmbeddingsClient` (`./types.ts`) satisfies it. Named here, by
 * shape, so the ledger imports nothing from the model layer above it.
 */
interface CountedEmbedder {
  embed(texts: string[]): Promise<number[][]>
  embedWithUsage?(texts: string[]): Promise<{ vectors: number[][]; inputTokens: number | null }>
}

const estimateTexts = (texts: readonly string[]) =>
  texts.reduce((n, text) => n + estimateTokens(text), 0)

export interface KnowledgeUsageInput {
  tenantId: string
  userId?: string | null
  feature: KnowledgeUsageFeature
  provider: AiProvider
  model: string
  inputTokens: number
}

/**
 * Record knowledge-base calls (`knowledge.embeddings` / `knowledge.rerank` /
 * `knowledge.extraction`) — one `ai_usage` row each, input tokens only, priced from the shared
 * table. NEVER throws: an ingest or a search must not fail because the ledger could not be
 * written, so a failed insert is logged and swallowed. Rows with no tokens are skipped. Pass the
 * caller's `logger` (a request's, a job's, or `loggerFor(cfg, {})`): without one the line is
 * written at the default level, with no request id.
 */
export async function recordKnowledgeUsage(
  db: AiSpendDatabase,
  rows: readonly KnowledgeUsageInput[],
  logger?: Pick<Logger, 'warn'>
): Promise<void> {
  for (const row of rows) {
    if (row.inputTokens <= 0) continue
    try {
      await recordUsage(db, {
        tenantId: row.tenantId,
        userId: row.userId ?? null,
        feature: row.feature,
        provider: row.provider,
        model: row.model,
        usage: { inputTokens: Math.round(row.inputTokens), outputTokens: 0 },
      })
    } catch (err) {
      const log = logger ?? createLogger({ level: 'info' })
      log.warn(
        { err, feature: row.feature, tenantId: row.tenantId },
        'knowledge usage not recorded'
      )
    }
  }
}

const KNOWLEDGE_FEATURE_NAMES = Object.values(KNOWLEDGE_USAGE_FEATURES)

/**
 * What a tenant's knowledge base has spent since the start of the UTC day `now` falls in, in
 * microcents — the three `knowledge.*` features, priced rows only (an unpriced model never trips
 * the cap). The `KNOWLEDGE_TENANT_DAILY_COST_USD` read.
 */
export async function knowledgeSpendToday(
  db: AiSpendDatabase,
  tenantId: string,
  now: Date = new Date()
): Promise<number> {
  const [row] = await db
    .select({ cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint` })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.tenantId, tenantId),
        gte(aiUsage.at, utcDayStart(now)),
        inArray(aiUsage.feature, KNOWLEDGE_FEATURE_NAMES)
      )
    )
  return Number(row?.cost ?? 0)
}

/**
 * May an optional knowledge job — fact extraction, or writing passages' situating context — spend
 * on one more document today? True when no cap is set (`KNOWLEDGE_TENANT_DAILY_COST_USD` unset) or
 * the tenant's knowledge spend today is under it. Both jobs call this before each document and,
 * on false, wait for tomorrow. Indexing and search never call it: they count toward the cap but
 * never pause on it.
 */
export async function knowledgeExtractionAllowed(
  db: AiSpendDatabase,
  cfg: Pick<AiConfig, 'KNOWLEDGE_TENANT_DAILY_COST_USD'>,
  tenantId: string,
  now: Date = new Date()
): Promise<boolean> {
  const usd = cfg.KNOWLEDGE_TENANT_DAILY_COST_USD
  if (usd === undefined) return true
  const cap = Math.round(usd * MICROCENTS_PER_USD)
  return (await knowledgeSpendToday(db, tenantId, now)) < cap
}

/** The longest a re-enqueue may wait (the queue's own maximum). */
const MAX_DELAY_SECONDS = 12 * 60 * 60

/**
 * Seconds until the next UTC midnight (plus a minute), capped at the queue's maximum delay — how
 * long a knowledge job paused by the daily cap waits before it runs again.
 */
export function secondsUntilNextUtcDay(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  const seconds = Math.ceil((next - now.getTime()) / 1000) + 60
  return Math.min(MAX_DELAY_SECONDS, Math.max(60, seconds))
}

const DAY_MS = 24 * 60 * 60 * 1000

export async function summarizeUsage(
  db: AiSpendDatabase,
  tenantId: string,
  range: { from?: Date; to?: Date } = {}
): Promise<AiUsageSummary> {
  const to = range.to ?? new Date()
  const from = range.from ?? new Date(to.getTime() - 30 * DAY_MS)
  // No upper bound unless the caller set one: a row stamped by Postgres `now()` can sit a few ms
  // ahead of this isolate's clock, and "everything so far" must include it.
  const upper = range.to ? lt(aiUsage.at, range.to) : undefined
  const grouped = await db
    .select({
      provider: aiUsage.provider,
      model: aiUsage.model,
      feature: aiUsage.feature,
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::bigint`,
      outputTokens: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::bigint`,
      cacheReadTokens: sql<number>`coalesce(sum(${aiUsage.cacheReadTokens}), 0)::bigint`,
      cacheWriteTokens: sql<number>`coalesce(sum(${aiUsage.cacheWriteTokens}), 0)::bigint`,
      costMicrocents: sql<number | null>`sum(${aiUsage.costMicrocents})::bigint`,
      // Rows written before this model had a price: priced below from their tokens.
      unpricedCalls: sql<number>`count(*) filter (where ${aiUsage.costMicrocents} is null)::int`,
      unpricedInput: sql<number>`coalesce(sum(${aiUsage.inputTokens}) filter (where ${aiUsage.costMicrocents} is null), 0)::bigint`,
      unpricedOutput: sql<number>`coalesce(sum(${aiUsage.outputTokens}) filter (where ${aiUsage.costMicrocents} is null), 0)::bigint`,
      unpricedCacheRead: sql<number>`coalesce(sum(${aiUsage.cacheReadTokens}) filter (where ${aiUsage.costMicrocents} is null), 0)::bigint`,
      unpricedCacheWrite: sql<number>`coalesce(sum(${aiUsage.cacheWriteTokens}) filter (where ${aiUsage.costMicrocents} is null), 0)::bigint`,
    })
    .from(aiUsage)
    .where(and(eq(aiUsage.tenantId, tenantId), gte(aiUsage.at, from), upper))
    .groupBy(aiUsage.provider, aiUsage.model, aiUsage.feature)
    .orderBy(aiUsage.provider, aiUsage.model, aiUsage.feature)

  const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v))
  const rows: AiUsageRowSummary[] = grouped.map(r => {
    const stored =
      r.costMicrocents === null || r.costMicrocents === undefined ? null : Number(r.costMicrocents)
    const unpricedCalls = num(r.unpricedCalls)
    // One (provider, model) per group, so one price covers every unpriced row in it.
    const estimated =
      unpricedCalls === 0
        ? 0
        : estimateCostMicrocents(r.provider, r.model, {
            inputTokens: num(r.unpricedInput),
            outputTokens: num(r.unpricedOutput),
            cacheReadTokens: num(r.unpricedCacheRead),
            cacheWriteTokens: num(r.unpricedCacheWrite),
          })
    const total = estimated === null ? stored : (stored ?? 0) + estimated
    return {
      provider: r.provider,
      model: r.model,
      feature: r.feature,
      calls: num(r.calls),
      inputTokens: num(r.inputTokens),
      outputTokens: num(r.outputTokens),
      cacheReadTokens: num(r.cacheReadTokens),
      cacheWriteTokens: num(r.cacheWriteTokens),
      costMicrocents: total,
      // Calls with no price at all — the model is not in the table.
      unpricedCalls: estimated === null ? unpricedCalls : 0,
    }
  })
  const anyCost = rows.some(r => r.costMicrocents !== null)
  const totals = rows.reduce(
    (acc, r) => ({
      calls: acc.calls + r.calls,
      inputTokens: acc.inputTokens + r.inputTokens,
      outputTokens: acc.outputTokens + r.outputTokens,
      cacheReadTokens: acc.cacheReadTokens + r.cacheReadTokens,
      cacheWriteTokens: acc.cacheWriteTokens + r.cacheWriteTokens,
      costMicrocents: anyCost ? (acc.costMicrocents ?? 0) + (r.costMicrocents ?? 0) : null,
      unpricedCalls: acc.unpricedCalls + r.unpricedCalls,
    }),
    {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicrocents: anyCost ? 0 : null,
      unpricedCalls: 0,
    } as AiUsageSummary['totals']
  )
  return { from, to, rows, totals }
}

/**
 * The usage summary as a person asks for it: `manage AiConfig` first (403), then `from` before
 * `to` (400 `invalid_range`), then the tenant's totals. `tenantId` is the auth context's.
 */
export async function usageSummaryAs(
  deps: { db: AiSpendDatabase; tenantId: string; auth: Pick<AuthContext, 'ability' | 'actor'> },
  range: { from?: Date; to?: Date }
): Promise<AiUsageSummary> {
  assertCan(deps.auth.ability, 'manage', 'AiConfig')
  const { from, to } = range
  if (from && to && from >= to)
    throw new BadRequestError('`from` must be before `to`', 'invalid_range')
  return aiUsageSummarySchema.parse(await summarizeUsage(deps.db, deps.tenantId, { from, to }))
}
