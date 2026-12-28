// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/search.ts`. Do not edit: it is written from the kit's own file.
/**
 * `GET /api/search?q&kinds&limit`: what the search box finds. Every member may call it; each unit's
 * lists decide for themselves what this reader may see (`@rocketflare/kit-core/search/search`).
 */
import { searchEverythingQuerySchema } from '@rocketflare/kit-contracts/search'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { searchEverything } from '@rocketflare/kit-core/search/search'

export const searchRouter = createRouter()

searchRouter.get('/', validate('query', searchEverythingQuerySchema), async c => {
  const { db, cfg, tenantId, auth, defer, logger } = withAuthAndDb(c)
  const deps = {
    db,
    cfg,
    platform: platformOf(c),
    units: unitsOf(c),
    tenantId,
    auth,
    defer,
    logger,
  }
  return c.json(await searchEverything(deps, c.req.valid('query')))
})
