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
 * tier each agent's code computes to. Admin+ throughout, like the rest of Settings → Domains. The
 * change and its `autonomy.changed` audit row commit together; the activity feed row may lag.
 * A limit reaches the next attempt of every run, including one already going.
 */
import {
  type AutonomyLimit,
  autonomyLimitParamsSchema,
  setAutonomyLimitRequestSchema,
} from '@rocketflare/shared/ai/governance'
import { guardPermission } from '../middleware/permissions'
import { recordActivity } from '../services/activity'
import { recordAudit } from '../services/agents/audit'
import { removeAutonomyLimit, setAutonomyLimit } from '../services/agents/autonomy-limits'
import { agentDirectory } from '../services/agents/registry'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const agentsAutonomyRouter = createRouter()

agentsAutonomyRouter.put(
  '/:scope/:key',
  validate('param', autonomyLimitParamsSchema),
  validate('json', setAutonomyLimitRequestSchema),
  async c => {
    const { db, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'Group')
    const { scope, key } = c.req.valid('param')
    const { maxAutonomy } = c.req.valid('json')
    const limit: AutonomyLimit = await db.transaction(async tx => {
      const saved = await setAutonomyLimit(tx, agentDirectory, tenantId, {
        scope,
        key,
        maxAutonomy,
        userId: user.id,
      })
      await recordAudit(tx, {
        tenantId,
        type: 'autonomy.changed',
        actorUserId: user.id,
        ...(scope === 'domain' ? { domain: key } : { agentKey: key }),
        data: { scope, key, from: saved.previous, to: maxAutonomy },
      })
      return saved.limit
    })
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'autonomy_limit.set',
        subjectType: 'Group',
        subjectId: null,
        metadata: { scope, key, maxAutonomy },
      })
    )
    return c.json(limit)
  }
)

agentsAutonomyRouter.delete(
  '/:scope/:key',
  validate('param', autonomyLimitParamsSchema),
  async c => {
    const { db, tenantId, user, defer } = withAuthAndDb(c)
    guardPermission(c, 'manage', 'Group')
    const { scope, key } = c.req.valid('param')
    await db.transaction(async tx => {
      const from = await removeAutonomyLimit(tx, tenantId, scope, key)
      await recordAudit(tx, {
        tenantId,
        type: 'autonomy.changed',
        actorUserId: user.id,
        ...(scope === 'domain' ? { domain: key } : { agentKey: key }),
        data: { scope, key, from, to: null },
      })
    })
    defer(() =>
      recordActivity(db, {
        tenantId,
        userId: user.id,
        type: 'autonomy_limit.removed',
        subjectType: 'Group',
        subjectId: null,
        metadata: { scope, key },
      })
    )
    return c.body(null, 204)
  }
)
