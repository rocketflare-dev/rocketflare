// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/routes/ai-prompts.ts`. Do not edit: it is written from the kit's own file.
/**
 * `/api/ai/prompts`: the prompt registry with this tenant's overrides. `GET /` lists every
 * registry entry + override + effective text (members may read — the prompt shapes what answers
 * them); `PUT /:key` sets an override and `DELETE /:key` reverts to the default (`manage Prompt`,
 * admin+). Unknown keys are 404: the registry is code, not a table.
 *
 * Thin: one `services/ai/prompt-admin.ts` call per handler with `auth` and the raw key. The
 * action (asserted before the key, so a 403 precedes the 404), the unit's read rule — a prompt the
 * reader may not see is the same 404 `prompt_not_found` as an unknown key — the `visibility` rule
 * (400 `invalid_visibility` on a core prompt) and the activity rows are the service's.
 */

import {
  getPromptAs,
  listPromptsAs,
  overridePromptAs,
  revertPromptAs,
} from '@rocketflare/kit-ai/prompts/prompt-admin'
import { updatePromptRequestSchema } from '@rocketflare/kit-contracts/ai/prompts'
import { unitsOf } from '@rocketflare/kit-core/http/middleware/units'
import { withAuthAndDb } from '@rocketflare/kit-core/http/route-helpers'
import { createRouter } from '@rocketflare/kit-core/http/router'
import { validate } from '@rocketflare/kit-core/http/validate'

export const aiPromptsRouter = createRouter()

aiPromptsRouter.get('/', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await listPromptsAs({ db, units: unitsOf(c), tenantId, auth }))
})

aiPromptsRouter.get('/:key', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  return c.json(await getPromptAs({ db, units: unitsOf(c), tenantId, auth }, c.req.param('key')))
})

aiPromptsRouter.put('/:key', validate('json', updatePromptRequestSchema), async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  return c.json(
    await overridePromptAs(
      { db, units: unitsOf(c), tenantId, auth, defer },
      c.req.param('key'),
      c.req.valid('json')
    )
  )
})

aiPromptsRouter.delete('/:key', async c => {
  const { db, tenantId, auth, defer } = withAuthAndDb(c)
  return c.json(
    await revertPromptAs({ db, units: unitsOf(c), tenantId, auth, defer }, c.req.param('key'))
  )
})
