/**
 * The neutral half of budgets: the 429 a spent daily cap answers (`BudgetExceededError`, any
 * scope), the microcents arithmetic every level shares, and the kit chat's own caps
 * (`assertChatBudget`). Knowledge's cap is `knowledgeExtractionAllowed` in `./usage.ts`. The
 * levels that belong to agent runs (run, agent, domain, the tenant's agent spend) build on this in
 * `services/budgets.ts` and `services/agents/budget.ts`.
 */
import { MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import type { BudgetScope } from '@rocketflare/kit-contracts/budgets'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type { AiSpendDatabase } from './database'
import { ApiError } from '@rocketflare/kit-core/http/errors'
import type { AiConfig } from '../../config'
import { chatSpendToday } from '../usage'

export const usdOf = (microcents: number) => microcents / MICROCENTS_PER_USD
export const microcentsOf = (usd: number | undefined) =>
  usd === undefined ? undefined : Math.round(usd * MICROCENTS_PER_USD)

export const moneyOf = (used: number, max: number) =>
  `$${usdOf(used).toFixed(4)} of $${usdOf(max).toFixed(4)}`

export function spendCapMessage(
  scope: BudgetScope,
  key: string,
  used: number,
  max: number
): string {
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

/**
 * Before a kit chat turn: the tenant's chat spend today against `CHAT_TENANT_DAILY_COST_USD`, then
 * this person's against `CHAT_USER_DAILY_COST_USD`. 429 `ai_budget_exceeded`, scope `chat` /
 * `chat_user`. Neither set → no read at all.
 */
export async function assertChatBudget(
  db: AiSpendDatabase,
  cfg: AiConfig,
  tenantId: string,
  userId: string
): Promise<void> {
  const tenantMax = microcentsOf(cfg.CHAT_TENANT_DAILY_COST_USD)
  if (tenantMax !== undefined) {
    const spent = await chatSpendToday(db, tenantId)
    if (spent >= tenantMax) throw new BudgetExceededError('chat', CORE_UNIT_ID, spent, tenantMax)
  }
  const userMax = microcentsOf(cfg.CHAT_USER_DAILY_COST_USD)
  if (userMax !== undefined) {
    const spent = await chatSpendToday(db, tenantId, userId)
    if (spent >= userMax) throw new BudgetExceededError('chat_user', userId, spent, userMax)
  }
}
