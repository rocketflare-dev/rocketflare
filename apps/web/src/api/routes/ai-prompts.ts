/**
 * `/api/ai/prompts`: the prompt registry with this tenant's overrides. `GET /` lists every
 * registry entry + override + effective text (members may read — the prompt shapes what answers
 * them); `PUT /:key` sets an override and `DELETE /:key` reverts to the default (`manage Prompt`,
 * admin+). Unknown keys are 404: the registry is code, not a table.
 *
 * Reads follow the prompt's unit (`canSeePrompt`, `services/prompt-visibility.ts`): a prompt the
 * reader may not see is left out of the list and is the same 404 `prompt_not_found` as an unknown
 * key. `PUT` takes an optional `visibility` for a unit's prompt (400 `invalid_visibility` on a core
 * prompt); a first save without one stamps the unit's access mode (`unitPlacement`).
 */
import { updatePromptRequestSchema } from '@rocketflare/shared/ai/prompts'
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import { guardPermission } from '../middleware/permissions'
import { recordActivity } from '../services/activity'
import { unitPlacement } from '../services/domain-settings'
import { canSeePrompt } from '../services/prompt-visibility'
import {
  clearPromptOverride,
  getPrompt,
  isPromptKey,
  listPrompts,
  promptDomain,
  type RegistryPromptKey,
  setPromptOverride,
} from '../services/prompts'
import type { AppContext } from '../types'
import { BadRequestError, NotFoundError } from '../utils/core/errors'
import { withAuthAndDb } from '../utils/routes/route-helpers'
import { createRouter } from '../utils/routes/router'
import { validate } from '../utils/routes/validate'

export const aiPromptsRouter = createRouter()

function keyParam(c: AppContext): RegistryPromptKey {
  const key = c.req.param('key') ?? ''
  if (!isPromptKey(key)) throw new NotFoundError(`Unknown prompt: ${key}`, 'prompt_not_found')
  return key
}

aiPromptsRouter.get('/', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  guardPermission(c, 'read', 'Prompt')
  const items = (await listPrompts(db, tenantId)).filter(p => canSeePrompt(auth, p))
  return c.json({ items })
})

aiPromptsRouter.get('/:key', async c => {
  const { db, tenantId, auth } = withAuthAndDb(c)
  guardPermission(c, 'read', 'Prompt')
  const key = keyParam(c)
  const prompt = await getPrompt(db, tenantId, key)
  if (!canSeePrompt(auth, prompt)) {
    throw new NotFoundError(`Unknown prompt: ${key}`, 'prompt_not_found')
  }
  return c.json(prompt)
})

aiPromptsRouter.put('/:key', validate('json', updatePromptRequestSchema), async c => {
  const { db, tenantId, user, defer } = withAuthAndDb(c)
  guardPermission(c, 'manage', 'Prompt')
  const key = keyParam(c)
  const { text, visibility } = c.req.valid('json')
  const domain = promptDomain(key)
  if (domain === CORE_UNIT_ID && visibility === 'groups') {
    throw new BadRequestError(
      'A core prompt is read by every member; only the prompt of a unit can be limited to its groups',
      'invalid_visibility'
    )
  }
  const initialVisibility = (await unitPlacement(db, tenantId, domain)).visibility
  const result = await setPromptOverride(db, tenantId, key, text, user.id, {
    ...(visibility && { visibility }),
    initialVisibility,
  })
  defer(() =>
    recordActivity(db, {
      tenantId,
      userId: user.id,
      type: 'prompt.overridden',
      subjectType: 'Prompt',
      subjectId: key,
    })
  )
  return c.json(result)
})

aiPromptsRouter.delete('/:key', async c => {
  const { db, tenantId, user, defer } = withAuthAndDb(c)
  guardPermission(c, 'manage', 'Prompt')
  const key = keyParam(c)
  const result = await clearPromptOverride(db, tenantId, key)
  defer(() =>
    recordActivity(db, {
      tenantId,
      userId: user.id,
      type: 'prompt.reverted',
      subjectType: 'Prompt',
      subjectId: key,
    })
  )
  return c.json(result)
})
