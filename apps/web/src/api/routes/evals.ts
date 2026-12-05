/**
 * `/api/evals`: `GET /export?messageId=|runId=` turns one real answer into a draft
 * `EvalCase` for `rocketflare evals promote`. Thin: `exportEvalCaseAs` (`services/evals.ts`)
 * asserts `read Feedback` (admin-level) — the draft is another member's question, the passages
 * retrieved for it and the answer they got, tenant data, which the response says out loud
 * (`containsTenantData: true`) so no reader can forget it.
 */

import { exportEvalCaseAs } from '@rocketflare/kit-agents/evals/evals'
import { evalExportQuerySchema } from '@rocketflare/kit-contracts/ai/evals'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const evalsRouter = createRouter()

evalsRouter.get('/export', validate('query', evalExportQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(
    await exportEvalCaseAs({ db, tenantId, auth, units: unitsOf(c) }, c.req.valid('query'))
  )
})
