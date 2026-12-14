// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/home.ts`. Do not edit: it is written from the kit's own file.
/**
 * `GET /api/home/summary`: the signed-in Home's work areas in one request. Every member may call
 * it; each part is decided by the reader's permissions in `services/home.ts`, and a part they may
 * not see is `null`.
 */
import { homeSummarySchema } from '@rocketflare/kit-contracts/home'
import { homeSummary } from '@rocketflare/kit-core/home/home'
import { platformOf } from '@rocketflare/kit-core/http/middleware/platform'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'

export const homeRouter = createRouter()

homeRouter.get('/summary', async c => {
  const { db, cfg, tenantId, auth } = withAuthAndDb(c)
  const summary = await homeSummary(
    { db, cfg, platform: platformOf(c), auth: { ...auth, tenantId } },
    unitsOf(c)
  )
  return c.json(homeSummarySchema.parse(summary))
})
