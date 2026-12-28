/**
 * A unit prompt's `platformModel` (F87): `resolveChat(…, { platformModel })` uses it only on the
 * PLATFORM tier, when that tier's provider is the one named and no assignment names a model. A
 * tenant's own provider row wins, an assignment wins, and a provider mismatch leaves the platform's
 * own model. `promptPlatformModel(units, key)` reads it off the unit that declares the prompt.
 */

import { loadConfig } from '@kit-app/config'
import { agentModelsListResponseSchema } from '@rocketflare/kit-contracts/ai/agent-models'
import {
  aiConfigSchema,
  DEFAULT_MODELS,
  WORKERS_AI_CHAT_MODEL,
  WORKERS_AI_FACTS_MODEL,
} from '@rocketflare/kit-contracts/ai/config'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import { resolveChat } from '../../src/models/internal/resolve'
import { type PromptUnit, promptPlatformModel } from '../../src/prompts/internal/registry'

const db = setupTestDatabase()
const keyed = createTestEnv({ ANTHROPIC_API_KEY: 'sk-ant-platform-0123456789' })
const unkeyed = createTestEnv({ ANTHROPIC_API_KEY: '' })
const CHOSEN = { provider: 'anthropic', model: 'claude-sonnet-5-5' } as const

async function admin() {
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  return { tenant, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)) }
}

const resolve = (env: typeof keyed, tenantId: string, platformModel?: typeof CHOSEN) =>
  resolveChat(db, loadConfig(env), testPlatform(env), tenantId, {
    promptKey: 'agent-decide',
    ...(platformModel ? { platformModel } : {}),
  })

describe('platformModel on the platform tier (F87)', () => {
  it('reads the declaring unit’s entry, and nothing for an undeclared key', () => {
    const units: PromptUnit[] = [
      { id: 'kit:ai', kind: 'kit', prompts: {} },
      {
        id: 'some-domain',
        kind: 'domain',
        prompts: {
          'some-domain-read': {
            key: 'some-domain-read',
            title: 't',
            description: 'd',
            variables: [],
            defaultText: 'x',
            platformModel: CHOSEN,
          },
        },
      },
    ]
    expect(promptPlatformModel(units, 'some-domain-read')).toEqual(CHOSEN)
    expect(promptPlatformModel(units, 'chat')).toBeUndefined()
    expect(promptPlatformModel(units, undefined)).toBeUndefined()
    expect(promptPlatformModel(units, 'toString')).toBeUndefined()
  })

  it('facts are read by their own model on Workers AI, and the settings list says so', async () => {
    const a = await admin()
    const own = promptPlatformModel([], 'knowledge-extract')
    expect(own).toEqual({ provider: 'workers_ai', model: WORKERS_AI_FACTS_MODEL })
    for (const [env, model] of [
      [unkeyed, WORKERS_AI_FACTS_MODEL],
      [keyed, (await resolve(keyed, a.tenant.id)).model],
    ] as const) {
      const listed = agentModelsListResponseSchema.parse(
        await json(await request('/api/ai/agent-models', { headers: a.cookie }, { env }))
      )
      const entry = listed.items.find(i => i.promptKey === 'knowledge-extract')
      expect(entry?.effective).toMatchObject({ source: 'platform', model })
      const used = await resolveChat(db, loadConfig(env), testPlatform(env), a.tenant.id, {
        promptKey: 'knowledge-extract',
        platformModel: own,
      })
      expect(used.model).toBe(model)
    }
  })

  it('the platform key runs the unit’s model; without one, the platform’s own', async () => {
    const a = await admin()
    expect(await resolve(keyed, a.tenant.id, CHOSEN)).toMatchObject({
      source: 'platform',
      provider: 'anthropic',
      model: CHOSEN.model,
    })
    expect(await resolve(keyed, a.tenant.id)).toMatchObject({
      source: 'platform',
      model: DEFAULT_MODELS.anthropic,
    })
  })

  it('another platform provider keeps its own model', async () => {
    const a = await admin()
    // No key: the Workers AI floor answers, and an Anthropic model id means nothing there.
    expect(await resolve(unkeyed, a.tenant.id, CHOSEN)).toMatchObject({
      source: 'platform',
      provider: 'workers_ai',
      model: WORKERS_AI_CHAT_MODEL,
    })
  })

  it('an assignment’s model wins over the unit’s choice', async () => {
    const a = await admin()
    const put = await request(
      '/api/ai/agent-models/agent-decide',
      { method: 'PUT', headers: a.cookie },
      { env: keyed, json: { model: 'claude-opus-4-1' } }
    )
    expect(put.status).toBe(200)
    expect(await resolve(keyed, a.tenant.id, CHOSEN)).toMatchObject({
      source: 'agent',
      provider: 'anthropic',
      model: 'claude-opus-4-1',
    })
  })

  it('a tenant’s own provider row wins over the unit’s choice', async () => {
    const a = await admin()
    const row = aiConfigSchema.parse(
      await json(
        await request(
          '/api/ai/config',
          { method: 'POST', headers: a.cookie },
          {
            env: keyed,
            json: {
              label: 'Own',
              provider: 'anthropic',
              model: 'claude-haiku-4-5',
              apiKey: 'sk-ant-fake-own-0123456789abcdef',
            },
          }
        )
      )
    )
    expect(await resolve(keyed, a.tenant.id, CHOSEN)).toMatchObject({
      source: 'tenant',
      model: 'claude-haiku-4-5',
      configId: row.id,
    })
  })
})
