/**
 * `/api/ai/usage`: `GET /summary?from&to` — token totals per (provider, model, feature) for
 * the tenant, default last 30 days. Thin: `usageSummaryAs` (`services/ai/usage.ts`) asserts
 * `manage AiConfig` (admin-level: usage is a cost concern, not a member one), then the range.
 */
import { aiUsageSummaryQuerySchema } from '@rocketflare/shared/ai/usage'
import { usageSummaryAs } from '../services/ai/usage'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const aiUsageRouter = createRouter()

aiUsageRouter.get('/summary', validate('query', aiUsageSummaryQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await usageSummaryAs({ db, tenantId, auth }, c.req.valid('query')))
})
