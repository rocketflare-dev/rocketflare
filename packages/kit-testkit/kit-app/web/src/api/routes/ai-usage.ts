// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/ai-usage.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/ai/usage`: `GET /summary?from&to` — token totals per (provider, model, feature) for
 * the tenant, default last 30 days. Thin: `usageSummaryAs` (`services/ai/usage.ts`) asserts
 * `manage AiConfig` (admin-level: usage is a cost concern, not a member one), then the range.
 */

import { usageSummaryAs } from '@rocketflare/kit-ai/spend/usage'
import { aiUsageSummaryQuerySchema } from '@rocketflare/kit-contracts/ai/usage'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const aiUsageRouter = createRouter()

aiUsageRouter.get('/summary', validate('query', aiUsageSummaryQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await usageSummaryAs({ db, tenantId, auth }, c.req.valid('query')))
})
