/**
 * The prompt registry with a tenant's overrides, as a person reads and administers it — everything
 * `routes/ai-prompts.ts` answers. Each entry point asserts its own CASL action from the
 * `auth.ability` it is handed, first: `read Prompt` (every member — the prompt shapes what answers
 * them) to read, `manage Prompt` (admin-level) to override or revert. Then the key: the registry
 * is code, so an unknown key is 404 `prompt_not_found`, after the 403.
 *
 * **Reads follow the prompt's unit** (`canSeePrompt`, `services/prompt-visibility.ts`): a prompt
 * the reader may not see is left out of the list and is the same 404 as an unknown key. An
 * override takes an optional `visibility` for a unit's prompt (400 `invalid_visibility` on a core
 * prompt); a first save without one stamps the unit's access mode (`unitPlacement`). Each write
 * records its activity row through the caller's `defer`.
 */
import type { PromptWithResolved, UpdatePromptRequest } from '@rocketflare/kit-contracts/ai/prompts'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { AiInferenceDatabase } from '../models/internal/database'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { unitPlacement } from '@rocketflare/kit-core/org/internal/domain-settings'
import { canSeePrompt, type PromptViewer } from './prompt-visibility'
import {
  clearPromptOverride,
  getPrompt,
  isPromptKey,
  listPrompts,
  type PromptUnit,
  promptDomain,
  type RegistryPromptKey,
  setPromptOverride,
} from './internal/registry'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
interface PromptAdminScope {
  db: AiInferenceDatabase
  /** The app's units (`unitsOf(c)`): whose prompts join the registry, and who owns each. */
  units: readonly PromptUnit[]
  tenantId: string
  /** Its `ability` (asserted), the role views `canSeePrompt` reads, and `user.id` for a write. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & PromptViewer & { user: { id: string } }
}

/** A write: the activity row's `defer`. */
interface PromptAdminDeps extends PromptAdminScope {
  defer: Defer
}

/** The registry key, or 404 `prompt_not_found` — called AFTER the ability, so a 403 comes first. */
export function requirePromptKey(
  units: readonly PromptUnit[],
  key: string | undefined
): RegistryPromptKey {
  const value = key ?? ''
  if (!isPromptKey(units, value))
    throw new NotFoundError(`Unknown prompt: ${value}`, 'prompt_not_found')
  return value
}

/** `GET /api/ai/prompts`: `read Prompt`; every prompt the reader may see, with its override. */
export async function listPromptsAs(
  deps: PromptAdminScope
): Promise<{ items: Awaited<ReturnType<typeof listPrompts>> }> {
  assertCan(deps.auth.ability, 'read', 'Prompt')
  const items = (await listPrompts(deps.db, deps.units, deps.tenantId)).filter(p =>
    canSeePrompt(deps.auth, p)
  )
  return { items }
}

/** `GET /api/ai/prompts/:key`: `read Prompt`, the key, then the unit's rule — hidden = unknown. */
export async function getPromptAs(
  deps: PromptAdminScope,
  rawKey: string | undefined
): Promise<Awaited<ReturnType<typeof getPrompt>>> {
  assertCan(deps.auth.ability, 'read', 'Prompt')
  const key = requirePromptKey(deps.units, rawKey)
  const prompt = await getPrompt(deps.db, deps.units, deps.tenantId, key)
  if (!canSeePrompt(deps.auth, prompt)) {
    throw new NotFoundError(`Unknown prompt: ${key}`, 'prompt_not_found')
  }
  return prompt
}

/** `PUT /api/ai/prompts/:key`: `manage Prompt`, the key, the visibility rule, then the override. */
export async function overridePromptAs(
  deps: PromptAdminDeps,
  rawKey: string | undefined,
  request: UpdatePromptRequest
): Promise<PromptWithResolved> {
  const { db, units, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'Prompt')
  const key = requirePromptKey(units, rawKey)
  const { text, visibility } = request
  const domain = promptDomain(units, key)
  if (domain === CORE_UNIT_ID && visibility === 'groups') {
    throw new BadRequestError(
      'A core prompt is read by every member; only the prompt of a unit can be limited to its groups',
      'invalid_visibility'
    )
  }
  const initialVisibility = (await unitPlacement(db, units, tenantId, domain)).visibility
  const result = await setPromptOverride(db, units, tenantId, key, text, auth.user.id, {
    ...(visibility && { visibility }),
    initialVisibility,
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'prompt.overridden',
        subjectType: 'Prompt',
        subjectId: key,
      },
      auth.actor
    )
  )
  return result
}

/** `DELETE /api/ai/prompts/:key`: `manage Prompt`, the key, then back to the registry default. */
export async function revertPromptAs(
  deps: PromptAdminDeps,
  rawKey: string | undefined
): Promise<PromptWithResolved> {
  const { db, units, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'Prompt')
  const key = requirePromptKey(units, rawKey)
  const result = await clearPromptOverride(db, units, tenantId, key)
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'prompt.reverted',
        subjectType: 'Prompt',
        subjectId: key,
      },
      auth.actor
    )
  )
  return result
}
