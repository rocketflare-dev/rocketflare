// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/agents-autonomy.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/agents/autonomy-limits` — an organisation LOWERING how far one agent, or every agent of
 * one unit, may act (`services/agents/autonomy-limits.ts`, docs/CONCEPTS.md §9 "Autonomy tier").
 *
 *   PUT    /:scope/:key   manage Group — set `{ maxAutonomy: 'approve' | 'suggest' }`; 400
 *                         `autonomy_above_ceiling` above the agent's own `maxAutonomy`, 404
 *                         `autonomy_target_not_found` for an agent or unit that is not installed
 *   DELETE /:scope/:key   manage Group — 404 `autonomy_limit_not_found` when there is none
 *
 * The limits in force are read back in the inventory (`GET /api/agents/inventory`), beside the
 * tier each agent's code computes to. Thin: `setAutonomyLimitAs` / `removeAutonomyLimitAs` assert
 * `manage Group` first, and commit the change with its `autonomy.changed` audit row; the activity
 * feed row may lag. A limit reaches the next attempt of every run, including one already going.
 */

import {
  removeAutonomyLimitAs,
  setAutonomyLimitAs,
} from '@rocketflare/kit-agents/governance/autonomy-limits'
import {
  autonomyLimitParamsSchema,
  setAutonomyLimitRequestSchema,
} from '@rocketflare/kit-contracts/ai/governance'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { agentDirectory } from '../services/agents/registry'

export const agentsAutonomyRouter = createRouter()

agentsAutonomyRouter.put(
  '/:scope/:key',
  validate('param', autonomyLimitParamsSchema),
  validate('json', setAutonomyLimitRequestSchema),
  async c => {
    const { db, tenantId, auth, defer } = withAuthAndDb(c)
    const limit = await setAutonomyLimitAs(
      { db, tenantId, auth, defer, agents: agentDirectory, units: unitsOf(c) },
      c.req.valid('param'),
      c.req.valid('json').maxAutonomy
    )
    return c.json(limit)
  }
)

agentsAutonomyRouter.delete(
  '/:scope/:key',
  validate('param', autonomyLimitParamsSchema),
  async c => {
    const { db, tenantId, auth, defer } = withAuthAndDb(c)
    await removeAutonomyLimitAs({ db, tenantId, auth, defer }, c.req.valid('param'))
    return c.body(null, 204)
  }
)
