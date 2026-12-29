/**
 * The AI resolution read once per invocation (`models/internal/resolve.ts` over kit-core's
 * invocation memo): `planChat`'s assignment and config rows, and every scope's default row.
 *
 * - one invocation resolving chat twice reads `agent_models` and `ai_configs` once each, the
 *   assignment and the default read together (counted, not timed);
 * - a save, a delete, an assignment and a revert the invocation makes are seen by its later
 *   resolution (each writer forgets the organisation's rows); another invocation's are not;
 * - the next invocation reads afresh, and two organisations never share an answer.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { aiConfigs } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { type AiScope, upsertAiConfigRequestSchema } from '@rocketflare/kit-contracts/ai/config'
import { buildAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { statementRecorder, statementsOn } from '@rocketflare/kit-testkit/fixtures/statements'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { assignAgentModelAs, revertAgentModelAs } from '../../src/models/agent-models'
import { deleteAiConfig, saveAiConfig } from '../../src/models/configs'
import { findDefaultConfig, planChat } from '../../src/models/internal/resolve'

const db = setupTestDatabase()
const AI_SCOPES: AiScope[] = ['chat', 'embeddings', 'decisions', 'rerank']
const env = createTestEnv({ ANTHROPIC_API_KEY: '' })
const cfg = loadConfig(env)

async function organisation() {
  const tenantId = (await createTestTenant(db)).id
  const admin = await createTestUser(db)
  await linkUserToTenant(db, admin.id, tenantId, 'admin')
  return {
    tenantId,
    auth: {
      user: { id: admin.id },
      ability: buildAbility(
        { role: 'admin', isGlobalAdmin: false, features: [], domainRoles: {} },
        kit.units
      ),
    },
  }
}

/** One invocation's handle (the platform's opener), its statements recorded, closed after `fn`. */
async function inInvocation<T>(fn: (invocationDb: typeof db) => Promise<T>) {
  const { instrument, statements } = statementRecorder()
  const handle = cloudflareDatabase(env, cfg, registeredSchema, { instrument })
  try {
    return { result: await fn(handle.db as typeof db), statements }
  } finally {
    await handle.close()
  }
}

const config = (label: string, model: string) =>
  upsertAiConfigRequestSchema.parse({
    label,
    provider: 'anthropic',
    model,
    apiKey: `sk-ant-${label.toLowerCase()}-0123456789abcdef`,
  })

function writeDeps(invocationDb: typeof db, org: Awaited<ReturnType<typeof organisation>>) {
  return {
    db: invocationDb,
    cfg,
    platform: testPlatform(env),
    tenantId: org.tenantId,
    auth: org.auth as never,
    defer: () => {},
    units: kit.units,
    logger: { warn: () => {} },
    jobs: testPlatform(env).jobs,
    rateLimiter: null,
    clientIp: '203.0.113.1',
  }
}

describe('the AI resolution in one invocation', () => {
  it('reads the assignment and the default once, together, however often it resolves', async () => {
    const org = await organisation()
    await saveAiConfig(writeDeps(db, org), config('Main', 'claude-sonnet-4-5'))
    const { result, statements } = await inInvocation(async invocationDb => {
      const first = await planChat(invocationDb, org.tenantId, 'chat')
      const second = await planChat(invocationDb, org.tenantId, 'chat')
      return [first.config?.model, second.config?.model]
    })
    expect(result).toEqual(['claude-sonnet-4-5', 'claude-sonnet-4-5'])
    expect(statementsOn(statements, 'agent_models', 'from')).toBe(1)
    expect(statementsOn(statements, 'ai_configs', 'from')).toBe(1)
  })

  it('reads every scope’s default in one statement, each scope its own row', async () => {
    const org = await organisation()
    await saveAiConfig(writeDeps(db, org), config('Main', 'claude-sonnet-4-5'))
    // One that is not the default is never answered.
    await saveAiConfig(writeDeps(db, org), {
      ...config('Other', 'claude-haiku-4-5'),
      isDefault: false,
    })
    const { result, statements } = await inInvocation(invocationDb =>
      Promise.all(
        AI_SCOPES.map(async scope => [
          scope,
          (await findDefaultConfig(invocationDb, org.tenantId, scope))?.model,
        ])
      )
    )
    expect(Object.fromEntries(result)).toEqual({
      ...Object.fromEntries(AI_SCOPES.map(scope => [scope, undefined])),
      chat: 'claude-sonnet-4-5',
    })
    expect(statementsOn(statements, 'ai_configs', 'from')).toBe(1)
  })

  it('sees its own saves, assignments, reverts and deletes; not another invocation’s', async () => {
    const org = await organisation()
    const { result } = await inInvocation(async invocationDb => {
      const deps = writeDeps(invocationDb, org)
      const model = async () => {
        const plan = await planChat(invocationDb, org.tenantId, 'chat')
        return plan.model ?? plan.config?.model
      }
      const none = (await planChat(invocationDb, org.tenantId, 'chat')).config
      const saved = await saveAiConfig(deps, config('Main', 'claude-sonnet-4-5'))
      const afterSave = await model()
      await assignAgentModelAs(deps, 'chat', { model: 'claude-opus-4-1' })
      const afterAssign = await model()
      await revertAgentModelAs(deps, 'chat')
      const afterRevert = await model()
      // Another invocation's write (the shared handle): this one keeps what it read.
      await db
        .update(aiConfigs)
        .set({ model: 'claude-haiku-4-5' })
        .where(eq(aiConfigs.id, saved.config.id))
      const afterOther = await model()
      await deleteAiConfig(deps, saved.config.id)
      const afterDelete = (await planChat(invocationDb, org.tenantId, 'chat')).config
      return { none, afterSave, afterAssign, afterRevert, afterOther, afterDelete }
    })
    expect(result).toEqual({
      none: undefined,
      afterSave: 'claude-sonnet-4-5',
      afterAssign: 'claude-opus-4-1',
      afterRevert: 'claude-sonnet-4-5',
      afterOther: 'claude-sonnet-4-5',
      afterDelete: undefined,
    })
  })

  it('the next invocation reads afresh, and two organisations never share an answer', async () => {
    const a = await organisation()
    const b = await organisation()
    await saveAiConfig(writeDeps(db, a), config('Main', 'claude-sonnet-4-5'))
    const first = await inInvocation(async invocationDb => ({
      a: (await planChat(invocationDb, a.tenantId, 'chat')).config?.model,
      b: (await planChat(invocationDb, b.tenantId, 'chat')).config?.model,
    }))
    expect(first.result).toEqual({ a: 'claude-sonnet-4-5', b: undefined })
    await saveAiConfig(writeDeps(db, b), config('Main', 'claude-opus-4-1'))
    const next = await inInvocation(async invocationDb => ({
      b: (await planChat(invocationDb, b.tenantId, 'chat')).config?.model,
    }))
    expect(next.result).toEqual({ b: 'claude-opus-4-1' })
  })
})
