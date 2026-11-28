/**
 * Budgets per unit and per agent (docs/CONCEPTS.md §9, "Budgets").
 *
 * A spend is checked as a chain, tightest first: the RUN (`meta.budget.maxTokens` / `maxCostUsd`
 * over `AGENT_RUN_MAX_*`) → the AGENT (`meta.budget.dailyCostUsd` / `maxActiveRuns`) → the
 * DOMAIN (`defineDomain({ budget })`) → the TENANT (`AGENT_TENANT_DAILY_COST_USD`,
 * `AGENT_MAX_ACTIVE_RUNS_PER_TENANT`). The first cap reached answers. Chat is a core budget of its
 * own (`CHAT_TENANT_DAILY_COST_USD`, `CHAT_USER_DAILY_COST_USD`).
 *
 * Ceilings come from code and config. A tenant admin may LOWER the agent and domain ones, never
 * raise them, with one `budget_overrides` row per (scope, key). With no rows nothing changes, and
 * an unset ceiling with no override is no cap, as before.
 */
import { z } from 'zod'

/** What an override row names: one agent (by key) or one unit (a domain or a plugin, by id). */
export const BUDGET_OVERRIDE_SCOPES = ['agent', 'domain'] as const
export const budgetOverrideScopeSchema = z.enum(BUDGET_OVERRIDE_SCOPES)
export type BudgetOverrideScope = z.infer<typeof budgetOverrideScopeSchema>

/** Every scope a refusal can name: the override scopes plus the run, the tenant and chat. */
export const BUDGET_SCOPES = ['run', 'agent', 'domain', 'tenant', 'chat', 'chat_user'] as const
export type BudgetScope = (typeof BUDGET_SCOPES)[number]

/**
 * The daily and concurrency caps a unit (`defineDomain({ budget })`) or an agent
 * (`meta.budget`) declares. Either may be absent: no cap on that axis.
 */
export interface UnitBudget {
  /** What the unit's (or the agent's) runs may spend per UTC day, in USD, per tenant. */
  dailyCostUsd?: number
  /** Runs queued, running or waiting at once, per tenant. */
  maxActiveRuns?: number
}

/** Both axes of one cap; `null` = no cap on that axis. */
export const budgetCapsSchema = z.object({
  dailyCostUsd: z.number().nonnegative().nullable(),
  maxActiveRuns: z.number().int().nonnegative().nullable(),
})
export type BudgetCaps = z.infer<typeof budgetCapsSchema>

/**
 * `PUT /api/budget-overrides/:scope/:key` — lower one agent's or one unit's caps for this
 * organisation. `null` (or absent) on an axis = no override there (the ceiling applies). A value
 * above the code or config ceiling is a 400 `budget_above_ceiling`: an override only lowers.
 */
export const setBudgetOverrideRequestSchema = z
  .object({
    dailyCostUsd: z.number().nonnegative().max(1_000_000).nullable().optional(),
    maxActiveRuns: z.number().int().nonnegative().max(100_000).nullable().optional(),
  })
  .strict()
export type SetBudgetOverrideRequest = z.infer<typeof setBudgetOverrideRequestSchema>

export const budgetOverrideParamsSchema = z.object({
  scope: budgetOverrideScopeSchema,
  /** An agent key (`example-sales.qualify`) or a unit id. Unknown keys are the route's 404. */
  key: z.string().min(1).max(128),
})

export const budgetOverrideSchema = z.object({
  scope: budgetOverrideScopeSchema,
  key: z.string(),
  dailyCostUsd: z.number().nullable(),
  maxActiveRuns: z.number().int().nullable(),
  updatedAt: z.coerce.date(),
})
export type BudgetOverride = z.infer<typeof budgetOverrideSchema>

/** One agent or unit the screen can cap: what code says, what the tenant set, what applies now. */
export const budgetTargetSchema = z.object({
  scope: budgetOverrideScopeSchema,
  key: z.string(),
  /** From code (`meta.budget`, `defineDomain({ budget })`); `null` axes have no ceiling. */
  ceiling: budgetCapsSchema,
  override: budgetCapsSchema.nullable(),
  /** The lower of the two per axis. */
  effective: budgetCapsSchema,
  /** Today's (UTC) priced spend and the runs active now, so a cap can be set against them. */
  spentTodayUsd: z.number(),
  activeRuns: z.number().int(),
})
export type BudgetTarget = z.infer<typeof budgetTargetSchema>

/** `GET /api/budget-overrides` — every agent and unit (core excluded), and the deployment caps. */
export const budgetOverviewSchema = z.object({
  targets: z.array(budgetTargetSchema),
  tenant: z.object({
    dailyCostUsd: z.number().nullable(),
    maxActiveRuns: z.number().int(),
    spentTodayUsd: z.number(),
    activeRuns: z.number().int(),
  }),
  chat: z.object({
    tenantDailyCostUsd: z.number().nullable(),
    userDailyCostUsd: z.number().nullable(),
    spentTodayUsd: z.number(),
  }),
})
export type BudgetOverview = z.infer<typeof budgetOverviewSchema>

/**
 * `details` of a 429 `ai_budget_exceeded` (spend) and `agent_runs_limit` (concurrency): which cap
 * answered. `limit` / `spent` are USD for a spend cap and run counts for a concurrency cap.
 * `usedUsd` / `maxUsd` (spend) and `active` / `max` (concurrency) are the older names, kept.
 */
export const budgetExceededDetailsSchema = z
  .object({
    scope: z.enum(BUDGET_SCOPES),
    key: z.string(),
    limit: z.number(),
    spent: z.number(),
  })
  .passthrough()
export type BudgetExceededDetails = z.infer<typeof budgetExceededDetailsSchema>
