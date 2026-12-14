// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/activity.ts`. Do not edit: it is written from the kit's own file.
/**
 * `GET /api/activity`: the tenant's activity feed, admin+, filterable by type / subject /
 * time range, with the actor resolved.
 *
 * Thin: it validates, calls `listActivity` (`services/activity.ts`) with the caller's `auth`, and
 * answers. Who may read the feed and the tenant scope are the service's.
 */
import { activityListQuerySchema } from '@rocketflare/kit-contracts/activity'
import { listActivity } from '@rocketflare/kit-core/activity/activity'
import { paginated } from '@rocketflare/kit-core/http/pagination'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const activityRouter = createRouter()

activityRouter.get('/', validate('query', activityListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listActivity({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})
