/**
 * Per-prompt model assignment (`agent_models`), as a person reads and administers it — everything
 * `routes/ai-agent-models.ts` answers. Each entry point asserts its own CASL action from the
 * `auth.ability` it is handed, first: `read AiConfig` (every member) for the list, `manage
 * AiConfig` (admin-level) to pin or revert. Then the key (an unknown one is 404
 * `prompt_not_found`, after the 403), and a pinned config is looked up in the auth context's
 * tenant only, so another tenant's id is the same 404 `ai_config_not_found` as an absent one.
 *
 * The list's `effective` pick is computed by `planChat`, the function `resolveChat` uses, so the
 * page can never disagree with the runtime. A pin and a revert record their activity row through
 * the caller's `defer`; a revert of nothing is still a success (idempotent) and records none.
 */
import type {
  AgentModelAssignment,
  AgentModelEntry,
  UpsertAgentModelRequest,
} from '@rocketflare/kit-contracts/ai/agent-models'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { NotFoundError, ValidationError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { and, eq } from 'drizzle-orm'
import type { AiConfig } from '../config'
import {
  type PromptUnit,
  promptPlatformModel,
  promptRegistry,
  type RegistryPromptKey,
} from '../prompts/internal/registry'
import { requirePromptKey } from '../prompts/prompt-admin'
import type { AiInferenceDatabase } from './internal/database'
import {
  findChatConfigById,
  findDefaultConfig,
  forgetAiResolution,
  planChat,
  platformChat,
  platformTierModel,
  unpricedUnderCap,
} from './internal/resolve'
import { type AgentModelRow, agentModels } from './tables/agent-models'

/** Who acts, in which tenant. `tenantId` is the auth context's, never the request's. */
interface AgentModelScope {
  db: AiInferenceDatabase
  /** The app's units (`unitsOf(c)`): whose prompt keys the registry holds. */
  units: readonly PromptUnit[]
  tenantId: string
  /** Only its `ability` (asserted) and, for a write's activity row, `user.id` are read. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
}

function toAssignment(row: AgentModelRow): AgentModelAssignment {
  return {
    promptKey: row.promptKey,
    aiConfigId: row.aiConfigId,
    model: row.model,
    updatedAt: row.updatedAt,
  }
}

/** `GET /api/ai/agent-models`: `read AiConfig`; every registry key with what would answer it. */
export async function listAgentModelsAs(
  deps: AgentModelScope & { cfg: AiConfig; platform: Pick<Platform, 'ai'> }
): Promise<{ items: AgentModelEntry[] }> {
  const { db, units, tenantId, auth, cfg } = deps
  assertCan(auth.ability, 'read', 'AiConfig')
  const platform = platformChat(cfg, deps.platform)
  const items: AgentModelEntry[] = []
  const registry = promptRegistry(units)
  for (const key of Object.keys(registry) as RegistryPromptKey[]) {
    const { assignment, config, model } = await planChat(db, tenantId, key)
    items.push({
      promptKey: key,
      title: registry[key].title,
      assignment: assignment ? toAssignment(assignment) : null,
      effective: config
        ? {
            source: assignment ? 'assignment' : 'tenant',
            provider: config.provider,
            model: model ?? config.model,
            configId: config.id,
          }
        : platform
          ? {
              source: assignment ? 'assignment' : 'platform',
              provider: platform.provider,
              model: model ?? platformTierModel(platform, promptPlatformModel(units, key)),
            }
          : { source: 'none' },
    })
  }
  return { items }
}

/**
 * `PUT /api/ai/agent-models/:promptKey`: `manage AiConfig`, the key, the pinned chat config in
 * THIS tenant (404 `ai_config_not_found`), then the upsert. Given `cfg` and `platform`, a model
 * the deployment would pay for that the price table cannot cost is refused while a cost cap
 * applies (400 `validation_failed` on `model`), as `resolveChat` would refuse it at call time.
 */
export async function assignAgentModelAs(
  deps: AgentModelScope & {
    defer: Defer
    /** With `platform`: refuse an unpriced platform-billed model under a cost cap. */
    cfg?: AiConfig
    platform?: Pick<Platform, 'ai'>
  },
  rawKey: string | undefined,
  request: UpsertAgentModelRequest
): Promise<AgentModelAssignment> {
  const { db, units, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'AiConfig')
  const promptKey = requirePromptKey(units, rawKey)
  const aiConfigId = request.aiConfigId ?? null
  const model = request.model ?? null
  const pinned = aiConfigId ? await findChatConfigById(db, tenantId, aiConfigId) : undefined
  if (aiConfigId && !pinned) {
    throw new NotFoundError('AI chat config not found', 'ai_config_not_found')
  }
  if (model && deps.cfg && deps.platform) {
    const config = pinned ?? (await findDefaultConfig(db, tenantId, 'chat'))
    const tier = config ? null : platformChat(deps.cfg, deps.platform)
    const target = config
      ? { provider: config.provider, billedToPlatform: config.provider === 'workers_ai' }
      : tier && { provider: tier.provider, billedToPlatform: true }
    if (target && unpricedUnderCap(deps.cfg, { ...target, model })) {
      const message = 'A cost cap applies and this model has no known price'
      throw new ValidationError(
        [{ code: 'custom', path: ['model'], message }],
        `${message}. Choose a model with a price.`
      )
    }
  }
  const [row] = await db
    .insert(agentModels)
    .values({ tenantId, promptKey, aiConfigId, model })
    .onConflictDoUpdate({
      target: [agentModels.tenantId, agentModels.promptKey],
      set: { aiConfigId, model, updatedAt: new Date() },
    })
    .returning()
  forgetAiResolution(db, tenantId)
  if (!row) throw new Error('agent_models: upsert returned no row')
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'agent_model.assigned',
        subjectType: 'Prompt',
        subjectId: promptKey,
        metadata: { aiConfigId: aiConfigId ?? undefined, model: model ?? undefined },
      },
      auth.actor
    )
  )
  return toAssignment(row)
}

/** `DELETE /api/ai/agent-models/:promptKey`: `manage AiConfig`, the key, then the revert. */
export async function revertAgentModelAs(
  deps: AgentModelScope & { defer: Defer },
  rawKey: string | undefined
): Promise<void> {
  const { db, units, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'AiConfig')
  const promptKey = requirePromptKey(units, rawKey)
  const deleted = await db
    .delete(agentModels)
    .where(and(eq(agentModels.tenantId, tenantId), eq(agentModels.promptKey, promptKey)))
    .returning({ promptKey: agentModels.promptKey })
  forgetAiResolution(db, tenantId)
  if (deleted.length > 0) {
    defer(() =>
      recordActivityAs(
        db,
        {
          tenantId,
          userId: auth.user.id,
          type: 'agent_model.reverted',
          subjectType: 'Prompt',
          subjectId: promptKey,
        },
        auth.actor
      )
    )
  }
}
