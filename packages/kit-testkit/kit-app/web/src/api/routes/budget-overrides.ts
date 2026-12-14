// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/budget-overrides.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/budget-overrides` — an organisation LOWERING one agent's or one unit's caps
 * (`@rocketflare/shared/budgets`, docs/CONCEPTS.md §9 "Budgets").
 *
 *   GET    /               every unit and agent: ceiling, override, cap in force, spend today and
 *                          active runs; plus the tenant's and chat's caps
 *   PUT    /:scope/:key    set one override `{ dailyCostUsd?, maxActiveRuns? }`; 400
 *                          `budget_above_ceiling` above the code or config ceiling, 404
 *                          `budget_target_not_found` for an agent or unit that is not installed
 *   DELETE /:scope/:key    404 `budget_override_not_found` when there is none
 *
 * Thin: `services/budgets.ts` (`budgetOverviewAs`, `setBudgetOverrideAs`, `removeBudgetOverrideAs`)
 * asserts `manage AiConfig` (admin+: spending caps are AI settings), writes the audit row in the
 * change's transaction and the activity row through `defer`. The route hands it the app's agents.
 * An override reaches the next enqueue and the next run started; a run already going keeps the
 * caps it started with.
 */

import {
  budgetOverviewAs,
  removeBudgetOverrideAs,
  setBudgetOverrideAs,
} from '@rocketflare/kit-agents/budgets/budgets'
import {
  budgetOverrideParamsSchema,
  setBudgetOverrideRequestSchema,
} from '@rocketflare/kit-contracts/budgets'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { agentDirectory } from '../services/agents/registry'

export const budgetOverridesRouter = createRouter()

budgetOverridesRouter.get('/', async c => {
  const { db, cfg, tenantId, auth } = withAuthAndDb(c)
  return c.json(
    await budgetOverviewAs({
      db,
      cfg,
      tenantId,
      auth,
      agents: agentDirectory,
      units: unitsOf(c),
    })
  )
})

budgetOverridesRouter.put(
  '/:scope/:key',
  validate('param', budgetOverrideParamsSchema),
  validate('json', setBudgetOverrideRequestSchema),
  async c => {
    const { db, cfg, tenantId, auth, defer } = withAuthAndDb(c)
    const row = await setBudgetOverrideAs(
      { db, cfg, tenantId, auth, defer, agents: agentDirectory, units: unitsOf(c) },
      c.req.valid('param'),
      c.req.valid('json')
    )
    return c.json(row)
  }
)

budgetOverridesRouter.delete(
  '/:scope/:key',
  validate('param', budgetOverrideParamsSchema),
  async c => {
    const { db, tenantId, auth, defer } = withAuthAndDb(c)
    await removeBudgetOverrideAs({ db, tenantId, auth, defer }, c.req.valid('param'))
    return c.body(null, 204)
  }
)
