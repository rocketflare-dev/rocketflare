// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/ai-agent-models.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/ai/agent-models`: per-agent model assignment. `GET /` lists EVERY registry prompt
 * key with its assignment (if any) and what `resolveChat` would pick for it — computed by the same
 * `planChat` the resolver uses, so the page can never disagree with the runtime. `PUT /:promptKey`
 * pins a chat config (tenant-scoped — a foreign id is 404) and/or a model; `DELETE` reverts to the
 * default (idempotent). Thin: one `services/ai/agent-models.ts` call per handler with `auth` and
 * the raw key; `read AiConfig` (every member) and `manage AiConfig` (admin+) are asserted there,
 * before the key.
 */

import {
  assignAgentModelAs,
  listAgentModelsAs,
  revertAgentModelAs,
} from '@rocketflare/kit-ai/models/agent-models'
import { upsertAgentModelRequestSchema } from '@rocketflare/kit-contracts/ai/agent-models'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const aiAgentModelsRouter = createRouter()

aiAgentModelsRouter.get('/', async c => {
  const { db, tenantId, cfg, auth } = withAuthAndDb(c)
  return c.json(
    await listAgentModelsAs({ db, units: unitsOf(c), tenantId, auth, cfg, platform: platformOf(c) })
  )
})

aiAgentModelsRouter.put('/:promptKey', validate('json', upsertAgentModelRequestSchema), async c => {
  const { db, tenantId, cfg, auth, defer } = withAuthAndDb(c)
  return c.json(
    await assignAgentModelAs(
      { db, units: unitsOf(c), tenantId, auth, defer, cfg, platform: platformOf(c) },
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
