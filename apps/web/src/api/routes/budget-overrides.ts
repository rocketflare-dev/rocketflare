/**
 * `/api/budget-overrides` — an organisation LOWERING one agent's or one unit's caps
 * (`@rocketflare/shared/budgets`, docs/CONCEPTS.md §9 "Budgets").
 *
 *   GET    /               manage AiConfig — every unit and agent: ceiling, override, cap in force,
 *                          spend today and active runs; plus the tenant's and chat's caps
 *   PUT    /:scope/:key    manage AiConfig — set one override `{ dailyCostUsd?, maxActiveRuns? }`;
 *                          400 `budget_above_ceiling` above the code or config ceiling, 404
 *                          `budget_target_not_found` for an agent or unit that is not installed
 *   DELETE /:scope/:key    manage AiConfig — 404 `budget_override_not_found` when there is none
 *
 * Spending caps are AI settings, so they sit with the AI configuration: admin+ throughout. An
 * override reaches the next enqueue and the next run started; a run already going keeps the caps
 * it started with.
 */
import {
  type BudgetOverview,
  budgetOverrideParamsSchema,
  setBudgetOverrideRequestSchema,
} from '@rocketflare/shared/budgets'
import { guardPermission } from '../middleware/permissions'
import { recordActivity } from '../services/activity'
import { recordAudit } from '../services/agents/audit'
import { agentDirectory } from '../services/agents/registry'
import { budgetOverview, removeBudgetOverride, setBudgetOverride } from '../services/budgets'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const budgetOverridesRouter = createRouter()

budgetOverridesRouter.get('/', async c => {
  const { db, cfg, tenantId } = withAuthAndDb(c)
  guardPermission(c, 'manage', 'AiConfig')
  const body: BudgetOverview = await budgetOverview(db, cfg, agentDirectory, tenantId)
  return c.json(body)
})

budgetOverridesRouter.put(
  '/:scope/:key',
  validate('param', budgetOverrideParamsSchema),
  validate('json', setBudgetOverrideRequestSchema),
  async c => {
    const { db, cfg, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'AiConfig')
    const { scope, key } = c.req.valid('param')
    const values = c.req.valid('json')
    // The change and its audit row commit together; the activity feed row may lag behind.
    const row = await db.transaction(async tx => {
      const saved = await setBudgetOverride(tx, cfg, agentDirectory, tenantId, {
        scope,
        key,
        values,
        userId: user.id,
      })
      await recordAudit(tx, {
        tenantId,
        type: 'budget_override.set',
        actorUserId: user.id,
        ...(scope === 'domain' ? { domain: key } : { agentKey: key }),
        data: {
          scope,
          key,
          dailyCostUsd: saved.dailyCostUsd,
          maxActiveRuns: saved.maxActiveRuns,
        },
      })
      return saved
    })
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'budget_override.set',
        subjectType: 'AiConfig',
        subjectId: null,
        metadata: { scope, key, dailyCostUsd: row.dailyCostUsd, maxActiveRuns: row.maxActiveRuns },
      })
    )
    return c.json(row)
  }
)

budgetOverridesRouter.delete(
  '/:scope/:key',
  validate('param', budgetOverrideParamsSchema),
  async c => {
    const { db, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'AiConfig')
    const { scope, key } = c.req.valid('param')
    await db.transaction(async tx => {
      await removeBudgetOverride(tx, tenantId, scope, key)
      await recordAudit(tx, {
        tenantId,
        type: 'budget_override.removed',
        actorUserId: user.id,
        ...(scope === 'domain' ? { domain: key } : { agentKey: key }),
        data: { scope, key },
      })
    })
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'budget_override.removed',
        subjectType: 'AiConfig',
        subjectId: null,
        metadata: { scope, key },
      })
    )
    return c.body(null, 204)
  }
)
