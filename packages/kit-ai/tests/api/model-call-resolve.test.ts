/**
 * `ModelCallOptions` at the resolver, one chain level at a time:
 *
 *   requireConfigured: an `agent_models` assignment's config answers · the tenant's default row
 *     answers · an assignment that names a model but no config (or a config that is gone) does
 *     NOT fall to the platform · `ANTHROPIC_API_KEY` is refused · Workers AI (`platform.ai`) is
 *     refused · decisions: the tenant's own `decisions` row answers, `TYPESAFE_API_KEY` is refused
 *     and the chat fallback is held to the same rule. Each refusal is the zero-key 503, with
 *     `reason: 'require_configured'`.
 *   a client resolved WITHOUT the option still refuses a call that carries it, when it came from
 *     the platform tier (a loop's own `requireConfigured`), and serves it from a tenant row.
 *   privacy strict: a chain landing on Workers AI — the tenant's row or the platform binding — is
 *     refused (`reason: 'strict_privacy'`), never fallen past; the platform key still answers.
 *   unset: the chain is exactly as before (the ai-resolve-order suite is the full pin).
 */

import { loadConfig } from '@kit-app/config'
import { agentModels, aiConfigs } from '@kit-app/db/schema'
import { priceFor } from '@rocketflare/kit-contracts/ai/pricing'
import {
  encrypt,
  requireEncryptionKey,
} from '@rocketflare/kit-core/identity/providers/internal/oauth-encryption'
import { RecordingModelRuntime } from '@rocketflare/kit-core/testing/internal/models'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { readiness, resolveChat, resolveDecisions } from '../../src/models/internal/resolve'

const db = setupTestDatabase()

const cfgWith = (keys: { ANTHROPIC_API_KEY?: string; TYPESAFE_API_KEY?: string } = {}) =>
  loadConfig(
    createTestEnv({
      ANTHROPIC_API_KEY: keys.ANTHROPIC_API_KEY ?? '',
      TYPESAFE_API_KEY: keys.TYPESAFE_API_KEY ?? '',
      EMBEDDINGS_API_KEY: '',
    })
  )

const KEY = 'sk-ant-platform-0123456789'
const hosted = () => ({ ai: new RecordingModelRuntime() })
const none = { ai: null }

const tenant = async () => (await createTestTenantWithUser(db, 'owner')).tenant

async function chatRow(
  tenantId: string,
  provider: 'workers_ai' | 'openai_compatible' = 'openai_compatible',
  isDefault = true
) {
  const cfg = cfgWith()
  const [saved] = await db
    .insert(aiConfigs)
    .values({
      tenantId,
      scope: 'chat',
      provider,
      label: `chat-${crypto.randomUUID().slice(0, 8)}`,
      model: 'm-tenant',
      isDefault,
      ...(provider === 'openai_compatible' && {
        baseUrl: 'https://compat.example/v1',
        apiKeyEnc: await encrypt('sk-tenant-key', requireEncryptionKey(cfg)),
      }),
    })
    .returning()
  if (!saved) throw new Error('no row')
  return saved
}

const refusal = (reason: 'require_configured' | 'strict_privacy') => ({
  statusCode: 503,
  code: 'ai_not_configured',
  reason,
  details: { reason },
})

describe('requireConfigured, chat', () => {
  it('an agent_models assignment naming a config answers, from that config', async () => {
    const t = await tenant()
    const named = await chatRow(t.id, 'openai_compatible', false)
    await db
      .insert(agentModels)
      .values({ tenantId: t.id, promptKey: 'chat-compaction', aiConfigId: named.id })
    const resolved = await resolveChat(db, cfgWith({ ANTHROPIC_API_KEY: KEY }), hosted(), t.id, {
      promptKey: 'chat-compaction',
      requireConfigured: true,
    })
    expect(resolved).toMatchObject({ source: 'agent', configId: named.id })
  })

  it("the tenant's default row answers", async () => {
    const t = await tenant()
    const row = await chatRow(t.id)
    const resolved = await resolveChat(db, cfgWith({ ANTHROPIC_API_KEY: KEY }), hosted(), t.id, {
      requireConfigured: true,
    })
    expect(resolved).toMatchObject({ source: 'tenant', configId: row.id })
  })

  it('an assignment with a model but no config does not fall to the platform key', async () => {
    const t = await tenant()
    await db
      .insert(agentModels)
      .values({ tenantId: t.id, promptKey: 'chat-compaction', model: 'claude-pinned' })
    const cfg = cfgWith({ ANTHROPIC_API_KEY: KEY })
    // Without the option, the platform key answers with the pinned model (unchanged).
    await expect(
      resolveChat(db, cfg, none, t.id, { promptKey: 'chat-compaction' })
    ).resolves.toMatchObject({ provider: 'anthropic', source: 'agent' })
    await expect(
      resolveChat(db, cfg, none, t.id, { promptKey: 'chat-compaction', requireConfigured: true })
    ).rejects.toMatchObject(refusal('require_configured'))
  })

  it('the platform key is refused', async () => {
    const t = await tenant()
    const err = await resolveChat(db, cfgWith({ ANTHROPIC_API_KEY: KEY }), none, t.id, {
      requireConfigured: true,
    }).catch(e => e)
    expect(err).toBeInstanceOf(AiNotConfiguredError)
    expect(err).toMatchObject(refusal('require_configured'))
  })

  it('Workers AI is refused', async () => {
    const t = await tenant()
    await expect(
      resolveChat(db, cfgWith(), hosted(), t.id, { requireConfigured: true })
    ).rejects.toMatchObject(refusal('require_configured'))
  })

  it('nothing at all is the zero-key 503, with no reason (the case it always was)', async () => {
    const t = await tenant()
    const err = await resolveChat(db, cfgWith(), none, t.id, { requireConfigured: true }).catch(
      e => e
    )
    expect(err).toMatchObject({ statusCode: 503, code: 'ai_not_configured' })
    expect(err.reason).toBeUndefined()
  })

  it('a platform client refuses a call that asks for it; a tenant client serves it', async () => {
    const t = await tenant()
    const platform = await resolveChat(db, cfgWith(), hosted(), t.id)
    expect(platform.source).toBe('platform')
    const call = {
      model: platform.model,
      maxTokens: 16,
      messages: [{ role: 'user' as const, content: 'hi' }],
      requireConfigured: true,
    }
    await expect(platform.client.complete(call)).rejects.toMatchObject(
      refusal('require_configured')
    )
    await expect(
      platform.client.complete({ ...call, requireConfigured: false })
    ).resolves.toBeDefined()

    const t2 = await tenant()
    await chatRow(t2.id, 'workers_ai')
    const own = await resolveChat(db, cfgWith(), hosted(), t2.id)
    await expect(own.client.complete({ ...call, model: own.model })).resolves.toBeDefined()
  })
})

describe('requireConfigured, decisions', () => {
  const fallbackSystem = 'Decide.'

  it('TYPESAFE_API_KEY is refused, and the chat fallback is held to the same rule', async () => {
    const t = await tenant()
    const cfg = cfgWith({ TYPESAFE_API_KEY: 'ts-platform-key', ANTHROPIC_API_KEY: KEY })
    await expect(resolveDecisions(db, cfg, none, t.id, { fallbackSystem })).resolves.toMatchObject({
      source: 'platform',
      method: 'typesafe',
    })
    await expect(
      resolveDecisions(db, cfg, none, t.id, { fallbackSystem, requireConfigured: true })
    ).rejects.toMatchObject(refusal('require_configured'))
  })

  it("the tenant's own decisions row answers; with none, its chat row answers the fallback", async () => {
    const t = await tenant()
    const cfg = cfgWith({ TYPESAFE_API_KEY: 'ts-platform-key' })
    await db.insert(aiConfigs).values({
      tenantId: t.id,
      scope: 'decisions',
      provider: 'typesafe',
      label: 'jev',
      model: 'jev-latest',
      isDefault: true,
      apiKeyEnc: await encrypt('ts-tenant-key', requireEncryptionKey(cfg)),
    })
    await expect(
      resolveDecisions(db, cfg, none, t.id, { fallbackSystem, requireConfigured: true })
    ).resolves.toMatchObject({ source: 'tenant', method: 'typesafe' })

    const t2 = await tenant()
    await chatRow(t2.id)
    await expect(
      resolveDecisions(db, cfgWith(), none, t2.id, { fallbackSystem, requireConfigured: true })
    ).resolves.toMatchObject({ source: 'fallback', method: 'llm_self_report' })
  })
})

describe('Clef, the platform decision model', () => {
  const ask = (tenantId: string, cfg = cfgWith({ ANTHROPIC_API_KEY: KEY }), over = {}) =>
    resolveDecisions(db, cfg, hosted(), tenantId, { fallbackSystem: 'Decide.', ...over })
  const clef = { method: 'clef', provider: 'workers_ai', source: 'platform' }
  const chat = { method: 'llm_self_report', provider: 'anthropic' }

  it('answers before the chat model, and after a TypeSafe key', async () => {
    const t = await tenant()
    expect(await ask(t.id)).toMatchObject({ ...clef, model: '@cf/cloudflare/clef' })
    expect(await ask(t.id, cfgWith({ TYPESAFE_API_KEY: 'ts-platform-key' }))).toMatchObject({
      method: 'typesafe',
    })
  })

  it('gives way to the model an organisation assigned to that prompt, and only there', async () => {
    const t = await tenant()
    await db
      .insert(agentModels)
      .values({ tenantId: t.id, promptKey: 'knowledge-decide', model: 'claude-sonnet-5-5' })
    expect(await ask(t.id, undefined, { fallbackPromptKey: 'knowledge-decide' })).toMatchObject({
      ...chat,
      model: 'claude-sonnet-5-5',
    })
    expect(await ask(t.id)).toMatchObject(clef)
    expect(await ask((await tenant()).id)).toMatchObject(clef)
  })

  it('never answers a strict or an organisation-only call, or where it is turned off', async () => {
    const t = await tenant()
    expect(await ask(t.id, undefined, { privacy: 'strict' })).toMatchObject(chat)
    await expect(ask(t.id, undefined, { requireConfigured: true })).rejects.toMatchObject(
      refusal('require_configured')
    )
    const off = {
      ...cfgWith({ ANTHROPIC_API_KEY: KEY }),
      PLATFORM_DECISIONS_ENGINE: 'chat' as const,
    }
    expect(await ask(t.id, off)).toMatchObject(chat)
  })
})

describe('Clef in Settings and in the ledger', () => {
  it('Settings names it, and every call has a price for the caps to count', async () => {
    const t = await tenant()
    const cfg = cfgWith({ ANTHROPIC_API_KEY: KEY })
    expect((await readiness(db, cfg, hosted(), t.id)).decisions).toMatchObject({
      ready: true,
      provider: 'workers_ai',
      model: '@cf/cloudflare/clef',
    })
    expect(priceFor('workers_ai', '@cf/cloudflare/clef')).not.toBeNull()
  })
})

describe("privacy: 'strict'", () => {
  it('a chain landing on the Workers AI binding is refused, not fallen past', async () => {
    const t = await tenant()
    await expect(
      resolveChat(db, cfgWith(), hosted(), t.id, { privacy: 'strict' })
    ).rejects.toMatchObject(refusal('strict_privacy'))
    // Unset, the same chain answers from the binding as before.
    await expect(resolveChat(db, cfgWith(), hosted(), t.id)).resolves.toMatchObject({
      provider: 'workers_ai',
    })
  })

  it("a tenant's own Workers AI row is refused too", async () => {
    const t = await tenant()
    await chatRow(t.id, 'workers_ai')
    await expect(
      resolveChat(db, cfgWith({ ANTHROPIC_API_KEY: KEY }), hosted(), t.id, { privacy: 'strict' })
    ).rejects.toMatchObject(refusal('strict_privacy'))
  })

  it('the platform key and a keyed tenant row answer', async () => {
    const t = await tenant()
    await expect(
      resolveChat(db, cfgWith({ ANTHROPIC_API_KEY: KEY }), hosted(), t.id, { privacy: 'strict' })
    ).resolves.toMatchObject({ provider: 'anthropic', source: 'platform' })
    await chatRow(t.id)
    await expect(
      resolveChat(db, cfgWith(), hosted(), t.id, { privacy: 'strict' })
    ).resolves.toMatchObject({ provider: 'openai_compatible', source: 'tenant' })
  })

  it('the decisions fallback is strict too', async () => {
    const t = await tenant()
    await expect(
      resolveDecisions(db, cfgWith(), hosted(), t.id, {
        fallbackSystem: 'Decide.',
        privacy: 'strict',
      })
    ).rejects.toMatchObject(refusal('strict_privacy'))
  })
})
