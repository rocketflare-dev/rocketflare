/**
 * Budgets above the run: per agent, per domain, per tenant, and chat
 * (`@rocketflare/kit-contracts/budgets`).
 *
 * **The chain, tightest first: run → agent → domain → tenant.** The run's own caps live in the
 * meter (`budgets/internal/meter.ts`). Above it, each level has a CEILING from code or config —
 * `meta.budget.dailyCostUsd` / `maxActiveRuns`, `defineDomain({ budget })`, and
 * `AGENT_TENANT_DAILY_COST_USD` / `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` — and a tenant admin may lower
 * an agent's or a domain's with one `budget_overrides` row. The cap that applies is the lower of
 * the two per axis, so a row can never raise one; the route refuses a value above the ceiling too.
 *
 * - `resolveBudgetChain` reads the overrides for ONE (agent, domain) in one query.
 * - `assertChainCapacity` is the enqueue-time check: per level, the active runs (counted rows in
 *   `agent_runs`, the DB claim — never an in-memory counter) then the spend today (`ai_usage`). The
 *   first cap reached answers: 429 `agent_runs_limit` or `ai_budget_exceeded`, `details` naming the
 *   scope and key.
 * - `chainRunBudget` adds the agent's and domain's daily caps to a running run's meter.
 * - `assertChatBudget` / `assertDomainSpend` gate the kit's chat and a unit's `streamChat`.
 *
 * A level with no cap reads nothing, so with no ceilings and no overrides every check is what it
 * was before this file existed: the tenant's two caps, in the same order. `core` (the kit's own
 * agents and chat) is no domain for these purposes: its runs meet the agent and tenant caps.
 *
 * An organisation administers its overrides through `budgetOverviewAs`, `setBudgetOverrideAs` and
 * `removeBudgetOverrideAs` (`/api/budget-overrides`): each asserts `manage AiConfig` (admin-level —
 * spending caps are AI settings) from the `auth.ability` it is handed, first; a change and its
 * audit row commit in one transaction, and the activity row follows through the caller's `defer`.
 */

import { aiUsage } from '@rocketflare/kit-ai/schema'
import { BudgetExceededError, microcentsOf } from '@rocketflare/kit-ai/spend/internal/budgets'
import {
  chatSpendToday,
  domainSpendToday,
  tenantAgentSpendToday,
} from '@rocketflare/kit-ai/spend/usage'
import { MICROCENTS_PER_USD } from '@rocketflare/kit-contracts/ai/pricing'
import type {
  BudgetCaps,
  BudgetOverride,
  BudgetOverrideScope,
  BudgetOverview,
  BudgetTarget,
  SetBudgetOverrideRequest,
} from '@rocketflare/kit-contracts/budgets'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { ACTIVE_RUN_STATUSES, type AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ApiError, BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { and, count, eq, gte, inArray, or, sql } from 'drizzle-orm'
import type { AgentsConfig } from '../config'
import type { AgentDirectory } from '../definition'
import { recordAudit } from '../governance/audit'
import type { AgentsDatabase } from '../internal/database'
import { agentRuns, budgetOverrides } from '../schema'
import type { RunBudget } from './internal/meter'
import { agentSpendToday } from './internal/run-spend'

/** One level's caps in the units the checks use. Absent = no cap on that axis. */
interface LevelCaps {
  key: string
  dailyMicrocents?: number
  maxActiveRuns?: number
}

/** The levels above one run of `agentKey`. `domain` is null for `core`. */
interface BudgetChain {
  agent: LevelCaps
  domain: LevelCaps | null
  tenant: LevelCaps
}

const lower = (a: number | undefined, b: number | undefined) =>
  a === undefined ? b : b === undefined ? a : Math.min(a, b)
const orUndefined = (v: number | null | undefined) => (v === null ? undefined : v)
const usdOf = (microcents: number) => microcents / MICROCENTS_PER_USD

/** 429 `agent_runs_limit` for a level above the run: the agent's or the domain's active-run cap. */
class LevelRunsLimitError extends ApiError {
  constructor(scope: 'agent' | 'domain', key: string, active: number, max: number) {
    const who = scope === 'agent' ? `The agent ${key}` : `The ${key} domain`
    super(
      429,
      `${who} already has ${active} runs queued, running or waiting (the limit is ${max})`,
      ERROR_CODES.agentRunsLimit,
      { scope, key, limit: max, spent: active, active, max }
    )
    this.name = 'LevelRunsLimitError'
  }
}

// ---- ceilings -------------------------------------------------------------------------------

/** What code declares for an agent (`meta.budget`), in microcents. */
function agentCodeCaps(agents: AgentDirectory, agentKey: string): Omit<LevelCaps, 'key'> {
  const agent = agents.get(agentKey)
  if (!agent) return {}
  const budget = agent.meta.budget
  return {
    dailyMicrocents: microcentsOf(budget?.dailyCostUsd),
    maxActiveRuns: budget?.maxActiveRuns,
  }
}

/** What a unit's budget reads from it: the caps it declares (`defineDomain({ budget })`). */
interface BudgetUnit extends CoreUnit {
  readonly budget?: { readonly dailyCostUsd?: number; readonly maxActiveRuns?: number }
}

/**
 * What code declares for a unit (`defineDomain({ budget })`), in microcents. Only a governed unit
 * is a budget level: a kit unit declares none and is never one.
 */
function domainCodeCaps(units: readonly BudgetUnit[], domain: string): Omit<LevelCaps, 'key'> {
  const budget = units.filter(isGovernedUnit).find(unit => unit.id === domain)?.budget
  return {
    dailyMicrocents: microcentsOf(budget?.dailyCostUsd),
    maxActiveRuns: budget?.maxActiveRuns,
  }
}

/** The tenant's caps from config. */
function tenantCaps(cfg: AgentsConfig, tenantId: string): LevelCaps {
  return {
    key: tenantId,
    dailyMicrocents: microcentsOf(cfg.AGENT_TENANT_DAILY_COST_USD),
    maxActiveRuns: cfg.AGENT_MAX_ACTIVE_RUNS_PER_TENANT,
  }
}

/**
 * The ceiling an override may not go above: the code's cap, and the tenant's own above it (an
 * agent or a domain can never be given more than the whole tenant has).
 */
function ceilingOf(
  cfg: AgentsConfig,
  agents: AgentDirectory,
  units: readonly BudgetUnit[],
  scope: BudgetOverrideScope,
  key: string
) {
  const code = scope === 'agent' ? agentCodeCaps(agents, key) : domainCodeCaps(units, key)
  const tenant = tenantCaps(cfg, '')
  return {
    dailyMicrocents: lower(code.dailyMicrocents, tenant.dailyMicrocents),
    maxActiveRuns: lower(code.maxActiveRuns, tenant.maxActiveRuns),
  }
}

// ---- the chain ------------------------------------------------------------------------------

/** The domain a run of `agentKey` counts against, or null when it is `core`. */
function domainOf(agents: AgentDirectory, agentKey: string, domain?: string): string | null {
  const unit = domain ?? agents.unitOf(agentKey)
  return unit === CORE_UNIT_ID ? null : unit
}

/**
 * The caps above one run of `agentKey` in its domain (default: the agent's unit) — ONE indexed
 * read of the tenant's overrides for the two keys, then the lower of code and override per axis.
 */
export async function resolveBudgetChain(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  agents: AgentDirectory,
  units: readonly BudgetUnit[],
  tenantId: string,
  agentKey: string,
  domain?: string
): Promise<BudgetChain> {
  const unit = domainOf(agents, agentKey, domain)
  const overrides = await db
    .select()
    .from(budgetOverrides)
    .where(
      and(
        eq(budgetOverrides.tenantId, tenantId),
        or(
          and(eq(budgetOverrides.scope, 'agent'), eq(budgetOverrides.key, agentKey)),
          unit === null
            ? undefined
            : and(eq(budgetOverrides.scope, 'domain'), eq(budgetOverrides.key, unit))
        )
      )
    )
  const find = (scope: BudgetOverrideScope) => overrides.find(row => row.scope === scope)
  const level = (code: Omit<LevelCaps, 'key'>, key: string, scope: BudgetOverrideScope) => {
    const row = find(scope)
    return {
      key,
      dailyMicrocents: lower(code.dailyMicrocents, orUndefined(row?.dailyCostMicrocents)),
      maxActiveRuns: lower(code.maxActiveRuns, orUndefined(row?.maxActiveRuns)),
    }
  }
  return {
    agent: level(agentCodeCaps(agents, agentKey), agentKey, 'agent'),
    domain: unit === null ? null : level(domainCodeCaps(units, unit), unit, 'domain'),
    tenant: tenantCaps(cfg, tenantId),
  }
}

/** Runs queued, running or parked — the tenant's, or one agent's or one domain's within it. */
async function countActiveRunsWhere(
  db: AgentsDatabase,
  tenantId: string,
  filter: { agentKey?: string; domain?: string } = {}
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.tenantId, tenantId),
        inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]),
        filter.agentKey === undefined
          ? undefined
          : eq(agentRuns.agentKey, filter.agentKey as AgentKey),
        filter.domain === undefined ? undefined : eq(agentRuns.domain, filter.domain)
      )
    )
  return row?.n ?? 0
}

/**
 * The enqueue-time check for the levels above the run, ending with the tenant. Per level: the
 * active runs this call would ADD, then the spend today. Counted, then inserted, not locked — a
 * burst can overshoot a cap by a few, which is fine for a brake. `tenantCheck` is the tenant's
 * own (kept where it was, so its errors are unchanged); it runs last.
 */
export async function assertChainCapacity(
  db: AgentsDatabase,
  chain: BudgetChain,
  tenantId: string,
  adding: number,
  tenantCheck: () => Promise<void>
): Promise<void> {
  const levels = [
    { scope: 'agent' as const, caps: chain.agent },
    ...(chain.domain ? [{ scope: 'domain' as const, caps: chain.domain }] : []),
  ]
  // Every level's reads start together; they are judged in the chain's order, tightest first.
  const reads = levels.map(({ scope, caps }) => ({
    scope,
    caps,
    active:
      caps.maxActiveRuns === undefined
        ? null
        : started(
            countActiveRunsWhere(
              db,
              tenantId,
              scope === 'agent' ? { agentKey: caps.key } : { domain: caps.key }
            )
          ),
    spent:
      caps.dailyMicrocents === undefined
        ? null
        : started(
            scope === 'agent'
              ? agentSpendToday(db, tenantId, caps.key)
              : domainSpendToday(db, tenantId, caps.key)
          ),
  }))
  for (const { scope, caps, active, spent } of reads) {
    if (active && caps.maxActiveRuns !== undefined) {
      const n = await active
      if (n + adding > caps.maxActiveRuns) {
        throw new LevelRunsLimitError(scope, caps.key, n, caps.maxActiveRuns)
      }
    }
    if (spent && caps.dailyMicrocents !== undefined) {
      const used = await spent
      if (used >= caps.dailyMicrocents) {
        throw new BudgetExceededError(scope, caps.key, used, caps.dailyMicrocents)
      }
    }
  }
  await tenantCheck()
}

/** A read started now and judged later, maybe never: its rejection reaches only who awaits it. */
function started<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {})
  return promise
}

/** A running run's meter caps, with the agent's and the domain's daily caps added. */
export function chainRunBudget(budget: RunBudget, chain: BudgetChain): RunBudget {
  const daily = (caps: LevelCaps | null) =>
    caps?.dailyMicrocents === undefined
      ? undefined
      : { key: caps.key, microcents: caps.dailyMicrocents }
  const agentDaily = daily(chain.agent)
  const domainDaily = daily(chain.domain)
  return {
    ...budget,
    ...(agentDaily && { agentDaily }),
    ...(domainDaily && { domainDaily }),
  }
}

// ---- chat and a unit's streamChat ------------------------------------------------------------

/**
 * Before a unit's `streamChat` turn: the unit's spend today against its daily cap (code, or a
 * lower override). No cap → one indexed read of the overrides, nothing else.
 */
export async function assertDomainSpend(
  db: AgentsDatabase,
  units: readonly BudgetUnit[],
  tenantId: string,
  domain: string
): Promise<void> {
  if (domain === CORE_UNIT_ID) return
  const code = domainCodeCaps(units, domain)
  const [row] = await db
    .select({ daily: budgetOverrides.dailyCostMicrocents })
    .from(budgetOverrides)
    .where(
      and(
        eq(budgetOverrides.tenantId, tenantId),
        eq(budgetOverrides.scope, 'domain'),
        eq(budgetOverrides.key, domain)
      )
    )
  const max = lower(code.dailyMicrocents, orUndefined(row?.daily))
  if (max === undefined) return
  const spent = await domainSpendToday(db, tenantId, domain)
  if (spent >= max) throw new BudgetExceededError('domain', domain, spent, max)
}

// ---- the admin half -------------------------------------------------------------------------

/**
 * 404 unless `key` names an installed agent (scope `agent`) or a governed unit (`domain`) — a
 * plugin or an app domain; `core` and the kit's own units are never a budget target.
 */
export function assertBudgetTarget(
  agents: AgentDirectory,
  units: readonly CoreUnit[],
  scope: BudgetOverrideScope,
  key: string
): void {
  const known =
    scope === 'agent'
      ? agents.get(key) !== undefined
      : units.some(unit => isGovernedUnit(unit) && unit.id === key)
  if (!known) {
    throw new NotFoundError(
      scope === 'agent'
        ? `No installed agent is called '${key}'`
        : `No installed domain or plugin is called '${key}'`,
      'budget_target_not_found'
    )
  }
}

const capsOf = (daily: number | undefined, active: number | undefined): BudgetCaps => ({
  dailyCostUsd: daily === undefined ? null : usdOf(daily),
  maxActiveRuns: active ?? null,
})

function toOverride(row: typeof budgetOverrides.$inferSelect): BudgetOverride {
  return {
    scope: row.scope,
    key: row.key,
    dailyCostUsd: row.dailyCostMicrocents === null ? null : usdOf(row.dailyCostMicrocents),
    maxActiveRuns: row.maxActiveRuns,
    updatedAt: row.updatedAt,
  }
}

/**
 * Create or replace one override. Each axis is `null`/absent (no override) or a value at or below
 * the ceiling; above it is 400 `budget_above_ceiling` with the ceiling in `details`.
 */
export async function setBudgetOverride(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  agents: AgentDirectory,
  units: readonly BudgetUnit[],
  tenantId: string,
  input: {
    scope: BudgetOverrideScope
    key: string
    values: SetBudgetOverrideRequest
    userId: string
  }
): Promise<BudgetOverride> {
  const { scope, key, values } = input
  assertBudgetTarget(agents, units, scope, key)
  const ceiling = ceilingOf(cfg, agents, units, scope, key)
  const daily = microcentsOf(orUndefined(values.dailyCostUsd))
  const active = orUndefined(values.maxActiveRuns)
  const above =
    (daily !== undefined &&
      ceiling.dailyMicrocents !== undefined &&
      daily > ceiling.dailyMicrocents) ||
    (active !== undefined && ceiling.maxActiveRuns !== undefined && active > ceiling.maxActiveRuns)
  if (above) {
    throw new BadRequestError(
      'An override may only lower a cap: this is above the ceiling set in code or config',
      'budget_above_ceiling',
      { ceiling: capsOf(ceiling.dailyMicrocents, ceiling.maxActiveRuns) }
    )
  }
  const set = {
    dailyCostMicrocents: daily ?? null,
    maxActiveRuns: active ?? null,
    updatedByUserId: input.userId,
  }
  const [row] = await db
    .insert(budgetOverrides)
    .values({ tenantId, scope, key, ...set })
    .onConflictDoUpdate({
      target: [budgetOverrides.tenantId, budgetOverrides.scope, budgetOverrides.key],
      set: { ...set, updatedAt: new Date() },
    })
    .returning()
  if (!row) throw new Error('budget_overrides: upsert returned no row')
  return toOverride(row)
}

/** 404 `budget_override_not_found` when there is none. */
async function removeBudgetOverride(
  db: AgentsDatabase,
  tenantId: string,
  scope: BudgetOverrideScope,
  key: string
): Promise<void> {
  const removed = await db
    .delete(budgetOverrides)
    .where(
      and(
        eq(budgetOverrides.tenantId, tenantId),
        eq(budgetOverrides.scope, scope),
        eq(budgetOverrides.key, key)
      )
    )
    .returning({ key: budgetOverrides.key })
  if (removed.length === 0) {
    throw new NotFoundError(
      'There is no override for that agent or domain',
      'budget_override_not_found'
    )
  }
}

/**
 * Everything the screen needs: every installed unit and agent, each with its ceiling, the tenant's
 * override, the cap that applies, today's spend and the runs active now — plus the tenant's and
 * chat's deployment caps. Five grouped reads, whatever the number of agents.
 */
export async function budgetOverview(
  db: AgentsDatabase,
  cfg: AgentsConfig,
  agents: AgentDirectory,
  units: readonly BudgetUnit[],
  tenantId: string
): Promise<BudgetOverview> {
  const since = utcDayStart(new Date())
  const [rows, activeByAgent, activeByDomain, spendByAgent, spendByDomain] = await Promise.all([
    db.select().from(budgetOverrides).where(eq(budgetOverrides.tenantId, tenantId)),
    db
      .select({ key: agentRuns.agentKey, n: count() })
      .from(agentRuns)
      .where(activeRunsOf(tenantId))
      .groupBy(agentRuns.agentKey),
    db
      .select({ key: agentRuns.domain, n: count() })
      .from(agentRuns)
      .where(activeRunsOf(tenantId))
      .groupBy(agentRuns.domain),
    db
      .select({
        key: agentRuns.agentKey,
        cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint`,
      })
      .from(aiUsage)
      .innerJoin(
        agentRuns,
        and(eq(agentRuns.id, aiUsage.agentRunId), eq(agentRuns.tenantId, tenantId))
      )
      .where(and(eq(aiUsage.tenantId, tenantId), gte(aiUsage.at, since)))
      .groupBy(agentRuns.agentKey),
    db
      .select({
        key: aiUsage.domain,
        cost: sql<number>`coalesce(sum(${aiUsage.costMicrocents}), 0)::bigint`,
      })
      .from(aiUsage)
      .where(and(eq(aiUsage.tenantId, tenantId), gte(aiUsage.at, since)))
      .groupBy(aiUsage.domain),
  ])
  const pick = (list: { key: string; n?: number; cost?: number }[], key: string) => {
    const hit = list.find(r => r.key === key)
    return Number(hit?.n ?? hit?.cost ?? 0)
  }
  const target = (scope: BudgetOverrideScope, key: string): BudgetTarget => {
    const ceiling = ceilingOf(cfg, agents, units, scope, key)
    const row = rows.find(r => r.scope === scope && r.key === key)
    const override = row ? toOverride(row) : null
    return {
      scope,
      key,
      ceiling: capsOf(ceiling.dailyMicrocents, ceiling.maxActiveRuns),
      override: override && {
        dailyCostUsd: override.dailyCostUsd,
        maxActiveRuns: override.maxActiveRuns,
      },
      effective: capsOf(
        lower(ceiling.dailyMicrocents, orUndefined(row?.dailyCostMicrocents)),
        lower(ceiling.maxActiveRuns, orUndefined(row?.maxActiveRuns))
      ),
      spentTodayUsd: usdOf(pick(scope === 'agent' ? spendByAgent : spendByDomain, key)),
      activeRuns: pick(scope === 'agent' ? activeByAgent : activeByDomain, key),
    }
  }
  return {
    targets: [
      ...units.filter(isGovernedUnit).map(unit => target('domain', unit.id)),
      ...agents.keys().map(key => target('agent', key)),
    ],
    tenant: {
      dailyCostUsd: cfg.AGENT_TENANT_DAILY_COST_USD ?? null,
      maxActiveRuns: cfg.AGENT_MAX_ACTIVE_RUNS_PER_TENANT,
      spentTodayUsd: usdOf(await tenantAgentSpendToday(db, tenantId)),
      activeRuns: activeByAgent.reduce((n, r) => n + Number(r.n), 0),
    },
    chat: {
      tenantDailyCostUsd: cfg.CHAT_TENANT_DAILY_COST_USD ?? null,
      userDailyCostUsd: cfg.CHAT_USER_DAILY_COST_USD ?? null,
      spentTodayUsd: usdOf(await chatSpendToday(db, tenantId)),
    },
  }
}

const activeRunsOf = (tenantId: string) =>
  and(eq(agentRuns.tenantId, tenantId), inArray(agentRuns.status, [...ACTIVE_RUN_STATUSES]))

/** Start of the UTC day `now` falls in. */
const utcDayStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/** Who administers the overrides, in which tenant. `tenantId` is the auth context's. */
interface BudgetAdminScope {
  db: AgentsDatabase
  cfg: AgentsConfig
  tenantId: string
  /** The app's agents (`agentDirectory`): what an agent override may name, and its ceiling. */
  agents: AgentDirectory
  /** The app's units (`unitsOf(c)`): the governed ones are the domain targets, with their caps. */
  units: readonly BudgetUnit[]
  /** Its `ability` (asserted) and, for a change's audit and activity rows, `user.id`. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

/** `GET /api/budget-overrides`: `manage AiConfig`, then every unit and agent with its caps. */
export async function budgetOverviewAs(deps: BudgetAdminScope): Promise<BudgetOverview> {
  assertCan(deps.auth.ability, 'manage', 'AiConfig')
  return budgetOverview(deps.db, deps.cfg, deps.agents, deps.units, deps.tenantId)
}

/**
 * `PUT /api/budget-overrides/:scope/:key`: `manage AiConfig`, then the target (404
 * `budget_target_not_found`) and the ceiling (400 `budget_above_ceiling`); the row and its audit
 * record commit together, the activity row may lag behind.
 */
export async function setBudgetOverrideAs(
  deps: BudgetAdminScope & { defer: Defer },
  target: { scope: BudgetOverrideScope; key: string },
  values: SetBudgetOverrideRequest
): Promise<BudgetOverride> {
  const { db, cfg, agents, units, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'AiConfig')
  const { scope, key } = target
  const row = await db.transaction(async tx => {
    const saved = await setBudgetOverride(tx, cfg, agents, units, tenantId, {
      scope,
      key,
      values,
      userId: auth.user.id,
    })
    await recordAudit(tx, {
      tenantId,
      type: 'budget_override.set',
      actorUserId: auth.user.id,
      actor: auth.actor,
      ...(scope === 'domain' ? { domain: key } : { agentKey: key }),
      data: { scope, key, dailyCostUsd: saved.dailyCostUsd, maxActiveRuns: saved.maxActiveRuns },
    })
    return saved
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'budget_override.set',
        subjectType: 'AiConfig',
        subjectId: null,
        metadata: { scope, key, dailyCostUsd: row.dailyCostUsd, maxActiveRuns: row.maxActiveRuns },
      },
      auth.actor
    )
  )
  return row
}

/**
 * `DELETE /api/budget-overrides/:scope/:key`: `manage AiConfig`, then the row (404
 * `budget_override_not_found`) and its audit record in one transaction.
 */
export async function removeBudgetOverrideAs(
  deps: Omit<BudgetAdminScope, 'cfg' | 'agents' | 'units'> & { defer: Defer },
  target: { scope: BudgetOverrideScope; key: string }
): Promise<void> {
  const { db, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'AiConfig')
  const { scope, key } = target
  await db.transaction(async tx => {
    await removeBudgetOverride(tx, tenantId, scope, key)
    await recordAudit(tx, {
      tenantId,
      type: 'budget_override.removed',
      actorUserId: auth.user.id,
      actor: auth.actor,
      ...(scope === 'domain' ? { domain: key } : { agentKey: key }),
      data: { scope, key },
    })
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'budget_override.removed',
        subjectType: 'AiConfig',
        subjectId: null,
        metadata: { scope, key },
      },
      auth.actor
    )
  )
}
