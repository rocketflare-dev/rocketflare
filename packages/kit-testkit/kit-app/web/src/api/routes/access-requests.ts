// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/access-requests.ts`. Do not edit: it is written from the kit's own file.
/**
 * `POST /api/access-requests`: a signed-in user with no organisation asks to be let in.
 * Tenant-free; the email is always the session user's (the body's is ignored when signed in).
 * Creates or updates the ONE pending request for that address. A session only: an API key acts
 * within its organisation and gets 403 `insufficient_scope`.
 *
 * Thin: `requestAccessAs` (`services/auth.ts`) owns the session check, the email and the answer.
 */
import { createAccessRequestSchema } from '@rocketflare/kit-contracts/identity/access-requests'
import { withAccountAuth } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'
import { requestAccessAs } from '@rocketflare/kit-core/identity/admission'

export const accessRequestsRouter = createRouter()

accessRequestsRouter.post('/', validate('json', createAccessRequestSchema), async c => {
  const { db, auth } = withAccountAuth(c)
  return c.json(await requestAccessAs({ db, auth }, c.req.valid('json')), 201)
})
