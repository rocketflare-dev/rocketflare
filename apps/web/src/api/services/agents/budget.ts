/**
 * Run metering and budgets. Every model call and decision an agent run makes goes through ONE
 * meter, which does two things in order:
 *
 *   check   before the call, as a chain, tightest first: the run's tokens and cost so far
 *           against its budget (`meta.budget` over `AGENT_RUN_MAX_TOKENS` /
 *           `AGENT_RUN_MAX_COST_USD`), then — only where a cap is set — the agent's and its
 *           domain's spend today (`services/budgets.ts` resolves those caps, overrides
 *           included), then the tenant's agent spend today against
 *           `AGENT_TENANT_DAILY_COST_USD`. Over → throw
 *           `AgentBudgetExceededError`, which the runtime settles `failed` with event code
 *           `agent_budget_exceeded`. Never retried: a retry would only spend more.
 *   record  after the call — one `ai_usage` row carrying the run id and the run's domain, AWAITED
 *           (the next check must see it), and added to the meter's running total.
 *
 * The meter starts from `runSpend` — every attempt's rows — so a retried or resumed `execute` step
 * carries the budget across attempts rather than starting it again.
 *
 * A budget is checked BEFORE a call, so a run can overshoot by what its last call cost — and, under
 * `ctx.map`, by the calls already in flight. It is a brake, not an invoice. TypeSafe decisions are
 * unpriced, so they count toward the token budget only. A chat model the price table cannot cost
 * is refused outright while a cost cap applies: its calls would add nothing to the sum the cap reads.
 */
import type { AgentBudget } from '@rocketflare/shared/ai/agents'
import type { TokenUsage } from '@rocketflare/shared/ai/chat'
import type { AiProvider } from '@rocketflare/shared/ai/config'
import { MICROCENTS_PER_USD, priceFor } from '@rocketflare/shared/ai/pricing'
import type { BudgetScope } from '@rocketflare/shared/budgets'
import { ERROR_CODES } from '@rocketflare/shared/errors'
import type { AppConfig } from '../../../config'
import type { Database } from '../../../db/client'
import { ApiError } from '../../utils/core/errors'
import type { Logger } from '../../utils/core/logger'
import type { ChatClient } from '../ai/types'
import {
  agentSpendToday,
  domainSpendToday,
  type RunSpend,
  recordUsage,
  runSpend,
  tenantAgentSpendToday,
} from '../ai/usage'

/** A daily cap above the run: which agent or domain it belongs to, and the cap. */
export interface DailyCap {
  key: string
  microcents: number
}

/** The caps one run is held to. Absent = no cap on that axis. */
export interface RunBudget {
  maxTokens?: number
  maxCostMicrocents?: number
  /** The agent's own daily cap (`meta.budget.dailyCostUsd`, or a lower override). */
  agentDaily?: DailyCap
  /** The run's domain's daily cap (`defineDomain({ budget })`, or a lower override). */
  domainDaily?: DailyCap
  tenantDailyMicrocents?: number
}

export type BudgetLimit =
  | 'run_tokens'
  | 'run_cost'
  | 'agent_daily_cost'
  | 'domain_daily_cost'
  | 'tenant_daily_cost'
  | 'unpriced_model'

/** A run reached a cap. A TYPE, so no message can reclassify it — and never retryable. */
export class AgentBudgetExceededError extends Error {
  readonly code = ERROR_CODES.agentBudgetExceeded
  constructor(
    readonly limit: BudgetLimit,
    readonly used: number,
    readonly max: number,
    /** The agent key or domain id a daily cap belongs to. */
    readonly key?: string
  ) {
    super(budgetMessage(limit, used, max, key))
    this.name = 'AgentBudgetExceededError'
  }
}

/**
 * 429 `ai_budget_exceeded`: a daily spend cap has been reached. `details` names it —
 * `{ scope, key, limit, spent }` in USD — plus the older `usedUsd` / `maxUsd`.
 */
export class BudgetExceededError extends ApiError {
  constructor(
    readonly scope: BudgetScope,
    readonly key: string,
    usedMicrocents: number,
    maxMicrocents: number
  ) {
    super(
      429,
      spendCapMessage(scope, key, usedMicrocents, maxMicrocents),
      ERROR_CODES.aiBudgetExceeded,
      {
        scope,
        key,
        limit: usdOf(maxMicrocents),
        spent: usdOf(usedMicrocents),
        usedUsd: usdOf(usedMicrocents),
        maxUsd: usdOf(maxMicrocents),
      }
    )
    this.name = 'BudgetExceededError'
  }
}

/** 429 `ai_budget_exceeded`: the tenant's agent spend today has reached its cap. */
export class TenantBudgetExceededError extends BudgetExceededError {
  constructor(usedMicrocents: number, maxMicrocents: number, tenantId = '') {
    super('tenant', tenantId, usedMicrocents, maxMicrocents)
    this.name = 'TenantBudgetExceededError'
  }
}

const usdOf = (microcents: number) => microcents / MICROCENTS_PER_USD
export const microcentsOf = (usd: number | undefined) =>
  usd === undefined ? undefined : Math.round(usd * MICROCENTS_PER_USD)

const moneyOf = (used: number, max: number) =>
  `$${usdOf(used).toFixed(4)} of $${usdOf(max).toFixed(4)}`

function spendCapMessage(scope: BudgetScope, key: string, used: number, max: number): string {
  const money = moneyOf(used, max)
  switch (scope) {
    case 'agent':
      return `The agent ${key} has reached its daily spend cap (${money})`
    case 'domain':
      return `The ${key} domain has reached its daily spend cap (${money})`
    case 'chat':
      return `This organisation's chat spend today has reached its cap (${money})`
    case 'chat_user':
      return `Your chat spend today has reached its cap (${money})`
    default:
      return `This organisation's agent spend today has reached its cap (${money})`
  }
}

function budgetMessage(limit: BudgetLimit, used: number, max: number, key = ''): string {
  if (limit === 'unpriced_model') {
    return 'A cost cap applies and this model has no known price. Choose a model with a price.'
  }
  if (limit === 'run_tokens') {
    return `The run reached its token budget (${used} of ${max} tokens)`
  }
  if (limit === 'run_cost') return `The run reached its cost budget (${moneyOf(used, max)})`
  if (limit === 'agent_daily_cost') return spendCapMessage('agent', key, used, max)
  if (limit === 'domain_daily_cost') return spendCapMessage('domain', key, used, max)
  return spendCapMessage('tenant', key, used, max)
}

/**
 * The deployment's caps, with the agent's own `meta.budget` taking precedence per axis — and,
 * for a child run, `runCap` (its share of what the parent had left) wherever it is LOWER: a
 * child can never be handed more than its parent could still spend.
 */
export function budgetFor(
  cfg: AppConfig,
  agentBudget?: AgentBudget,
  runCap?: AgentBudget | null
): RunBudget {
  const lower = (a: number | undefined, b: number | undefined) =>
    a === undefined ? b : b === undefined ? a : Math.min(a, b)
  return {
    maxTokens: lower(agentBudget?.maxTokens ?? cfg.AGENT_RUN_MAX_TOKENS, runCap?.maxTokens),
    maxCostMicrocents: microcentsOf(
      lower(agentBudget?.maxCostUsd ?? cfg.AGENT_RUN_MAX_COST_USD, runCap?.maxCostUsd)
    ),
    tenantDailyMicrocents: microcentsOf(cfg.AGENT_TENANT_DAILY_COST_USD),
  }
}

/**
 * What a run could still spend — the cap a child it spawns now is given. Undefined on an axis the
 * run has no cap on (the child then has only its own `meta.budget`).
 */
export function remainingBudget(budget: RunBudget, spent: RunSpend): AgentBudget {
  const tokens =
    spent.inputTokens + spent.outputTokens + spent.cacheReadTokens + spent.cacheWriteTokens
  return {
    ...(budget.maxTokens !== undefined && { maxTokens: Math.max(0, budget.maxTokens - tokens) }),
    ...(budget.maxCostMicrocents !== undefined && {
      maxCostUsd: Math.max(0, budget.maxCostMicrocents - spent.costMicrocents) / MICROCENTS_PER_USD,
    }),
  }
}

/** The enqueue-time check: 429 when the tenant's agent spend today is at its cap. */
export async function assertTenantDailyBudget(
  db: Database,
  cfg: AppConfig,
  tenantId: string
): Promise<void> {
  const max = microcentsOf(cfg.AGENT_TENANT_DAILY_COST_USD)
  if (max === undefined) return
  const used = await tenantAgentSpendToday(db, tenantId)
  if (used >= max) throw new TenantBudgetExceededError(used, max, tenantId)
}

export interface MeteredCall {
  provider: AiProvider
  model: string
  usage: TokenUsage
  /** Default `agent:<key>`. */
  feature?: string
}

export interface RunMeter {
  /** Throws `AgentBudgetExceededError` when the run (or the tenant today) is at a cap. */
  check(): Promise<void>
  /** One `ai_usage` row with the run id, awaited; a failed write is logged, never fatal. */
  record(call: MeteredCall): Promise<void>
  /**
   * Throws when a cost cap applies, the deployment pays, and this model has no price. Who pays is
   * the run's chat model unless `billedToPlatform` says otherwise (`ctx.decide`'s fallback model).
   */
  assertPriced(provider: AiProvider, model: string, billedToPlatform?: boolean): void
  /** What the run has spent, every attempt — and every run it spawned — included. */
  spent(): RunSpend
  /** The run's caps, as `budgetFor` resolved them. */
  budget: RunBudget
}

export interface RunMeterDeps {
  db: Database
  tenantId: string
  runId: string
  userId: string | null
  agentKey: string
  /** The run's unit (`agent_runs.domain`), stamped on every ledger row; default `core`. */
  domain?: string
  budget: RunBudget
  /** A tenant's own key is its own spend, so an unpriced model is refused only when this is true. */
  billedToPlatform: boolean
  logger: Logger
}

export async function createRunMeter(deps: RunMeterDeps): Promise<RunMeter> {
  const { db, tenantId, runId, budget } = deps
  // The run's own calls AND its children's: a child's budget is carved from this one.
  const spend = await runSpend(db, tenantId, runId, { descendants: true })
  return {
    async check() {
      // Every token the provider processed: the four usage counters are disjoint.
      const tokens =
        spend.inputTokens + spend.outputTokens + spend.cacheReadTokens + spend.cacheWriteTokens
      if (budget.maxTokens !== undefined && tokens >= budget.maxTokens) {
        throw new AgentBudgetExceededError('run_tokens', tokens, budget.maxTokens)
      }
      if (
        budget.maxCostMicrocents !== undefined &&
        spend.costMicrocents >= budget.maxCostMicrocents
      ) {
        throw new AgentBudgetExceededError(
          'run_cost',
          spend.costMicrocents,
          budget.maxCostMicrocents
        )
      }
      // Above the run, tightest first. Each is read only when its cap is set.
      if (budget.agentDaily) {
        const today = await agentSpendToday(db, tenantId, budget.agentDaily.key)
        if (today >= budget.agentDaily.microcents) {
          throw new AgentBudgetExceededError(
            'agent_daily_cost',
            today,
            budget.agentDaily.microcents,
            budget.agentDaily.key
          )
        }
      }
      if (budget.domainDaily) {
        const today = await domainSpendToday(db, tenantId, budget.domainDaily.key)
        if (today >= budget.domainDaily.microcents) {
          throw new AgentBudgetExceededError(
            'domain_daily_cost',
            today,
            budget.domainDaily.microcents,
            budget.domainDaily.key
          )
        }
      }
      if (budget.tenantDailyMicrocents !== undefined) {
        const today = await tenantAgentSpendToday(db, tenantId)
        if (today >= budget.tenantDailyMicrocents) {
          throw new AgentBudgetExceededError(
            'tenant_daily_cost',
            today,
            budget.tenantDailyMicrocents
          )
        }
      }
    },
    async record(call) {
      // Counted BEFORE the write: a ledger outage must not let the run spend past its budget.
      spend.calls += 1
      spend.inputTokens += call.usage.inputTokens
      spend.outputTokens += call.usage.outputTokens
      spend.cacheReadTokens += call.usage.cacheReadTokens ?? 0
      spend.cacheWriteTokens += call.usage.cacheWriteTokens ?? 0
      try {
        const cost = await recordUsage(db, {
          tenantId,
          userId: deps.userId,
          agentRunId: runId,
          domain: deps.domain,
          feature: call.feature ?? `agent:${deps.agentKey}`,
          provider: call.provider,
          model: call.model,
          usage: call.usage,
        })
        spend.costMicrocents += cost ?? 0
      } catch (err) {
        deps.logger.warn({ err, runId }, 'agent-run: usage write failed')
      }
    },
    assertPriced(provider, model, billedToPlatform = deps.billedToPlatform) {
      const cap =
        budget.maxCostMicrocents ??
        budget.agentDaily?.microcents ??
        budget.domainDaily?.microcents ??
        budget.tenantDailyMicrocents
      if (!billedToPlatform || cap === undefined || priceFor(provider, model)) return
      throw new AgentBudgetExceededError('unpriced_model', 0, cap)
    },
    spent: () => ({ ...spend }),
    budget,
  }
}

export interface MeterChatOptions {
  /** The ledger's `feature`; default `agent:<key>`. */
  feature?: string
  /** Who pays for THIS client's model, when it is not the run's chat model. */
  billedToPlatform?: boolean
}

/**
 * A chat client of the run, metered: `check()` before every `complete`/`stream`, `record()` as
 * each returns. This is why an agent no longer writes its own ledger rows — every call through
 * `ctx.chat.client` (and through `ctx.decide`'s chat fallback) is one row, turn by turn, including
 * the turns of a tool loop that is later cancelled and an answer that is then thrown away.
 */
export function meterChatClient(
  client: ChatClient,
  meter: RunMeter,
  options: MeterChatOptions = {}
): ChatClient {
  const { feature, billedToPlatform } = options
  return {
    provider: client.provider,
    countTokens: client.countTokens?.bind(client),
    async complete(params) {
      meter.assertPriced(client.provider, params.model, billedToPlatform)
      await meter.check()
      const result = await client.complete(params)
      await meter.record({
        provider: client.provider,
        model: result.model,
        usage: result.usage,
        feature,
      })
      return result
    },
    async *stream(params) {
      meter.assertPriced(client.provider, params.model, billedToPlatform)
      await meter.check()
      for await (const delta of client.stream(params)) {
        if (delta.type === 'end') {
          await meter.record({
            provider: client.provider,
            model: delta.result.model,
            usage: delta.result.usage,
            feature,
          })
        }
        yield delta
      }
    },
  }
}
