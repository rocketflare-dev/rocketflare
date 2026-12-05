/**
 * `/api/ai/agent-models`: per-agent model assignment. `GET /` lists EVERY registry prompt
 * key with its assignment (if any) and what `resolveChat` would pick for it — computed by the same
 * `planChat` the resolver uses, so the page can never disagree with the runtime. `PUT /:promptKey`
 * pins a chat config (tenant-scoped — a foreign id is 404) and/or a model; `DELETE` reverts to the
 * default (idempotent). Thin: one `services/ai/agent-models.ts` call per handler with `auth` and
 * the raw key; `read AiConfig` (every member) and `manage AiConfig` (admin+) are asserted there,
 * before the key.
 */
import { upsertAgentModelRequestSchema } from '@rocketflare/shared/ai/agent-models'
import { platformOf } from '../middleware/platform'
import { unitsOf } from '../middleware/units'
import {
  assignAgentModelAs,
  listAgentModelsAs,
  revertAgentModelAs,
} from '../services/ai/agent-models'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const aiAgentModelsRouter = createRouter()

aiAgentModelsRouter.get('/', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(
    await listAgentModelsAs({ db, units: unitsOf(c), tenantId, auth, cfg, platform: platformOf(c) })
  )
})

aiAgentModelsRouter.put('/:promptKey', validate('json', upsertAgentModelRequestSchema), async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  return c.json(
    await assignAgentModelAs(
      { db, units: unitsOf(c), tenantId, auth, defer },
      c.req.param('promptKey'),
      c.req.valid('json')
    )
  )
})

aiAgentModelsRouter.delete('/:promptKey', async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  await revertAgentModelAs(
    { db, units: unitsOf(c), tenantId, auth, defer },
    c.req.param('promptKey')
  )
  return c.body(null, 204)
})
