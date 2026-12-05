/**
 * `GET /api/activity`: the tenant's activity feed, admin+, filterable by type / subject /
 * time range, with the actor resolved.
 *
 * Thin: it validates, calls `listActivity` (`services/activity.ts`) with the caller's `auth`, and
 * answers. Who may read the feed and the tenant scope are the service's.
 */
import { activityListQuerySchema } from '@rocketflare/shared/activity'
import { listActivity } from '../services/activity'
import { paginated } from '../utils/routes/pagination'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const activityRouter = createRouter()

activityRouter.get('/', validate('query', activityListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const query = c.req.valid('query')
  const { items, total } = await listActivity({ db, tenantId, auth }, query)
  return c.json(paginated(items, total, query))
})
