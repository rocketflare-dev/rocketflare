// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/feedback.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/feedback`: thumbs on AI answers. Thin: one `services/feedback.ts` call per handler with
 * the caller's `auth`; the action, the rater and the target rules are the service's.
 *
 * - `POST /` — rate an assistant message or an agent run (`create Feedback`, every member). The
 *   service proves the caller can READ the target; a foreign id is 404. Voting again replaces the
 *   vote.
 * - `DELETE /:target/:targetId` — withdraw your own vote (204, idempotent).
 * - `GET /mine?target=&targetIds=` — your own votes on those targets, for the thumbs' state.
 * - `GET /` — every vote in the tenant (`read Feedback`, admin+): the promotion queue behind
 *   `rocketflare feedback list`.
 */

import {
  listFeedbackAs,
  myFeedbackAs,
  recordFeedbackAs,
  withdrawFeedbackAs,
} from '@rocketflare/kit-agents/evals/feedback'
import {
  createFeedbackRequestSchema,
  feedbackListQuerySchema,
  feedbackMineQuerySchema,
  feedbackMineResponseSchema,
  feedbackTargetParamSchema,
} from '@rocketflare/kit-contracts/ai/evals'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const feedbackRouter = createRouter()

feedbackRouter.post('/', validate('json', createFeedbackRequestSchema), async c => {
  const { db, tenantId, auth, tracer } = withAuthAndDb(c)
  return c.json(
    await recordFeedbackAs({ db, tenantId, auth, tracer, units: unitsOf(c) }, c.req.valid('json')),
    201
  )
})

feedbackRouter.delete(
  '/:target/:targetId',
  validate('param', feedbackTargetParamSchema),
  async c => {
    const { db, tenantId, auth } = withAuthAndDb(c)
    const { target, targetId } = c.req.valid('param')
    await withdrawFeedbackAs({ db, tenantId, auth }, target, targetId)
    return c.body(null, 204)
  }
)

feedbackRouter.get('/mine', validate('query', feedbackMineQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  const { target, targetIds } = c.req.valid('query')
  const items = await myFeedbackAs({ db, tenantId, auth }, target, targetIds)
  return c.json(feedbackMineResponseSchema.parse({ items }))
})

feedbackRouter.get('/', validate('query', feedbackListQuerySchema), async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await listFeedbackAs({ db, tenantId, auth }, c.req.valid('query')))
})
