/**
 * The resolver's order, one step at a time, over the NEUTRAL platform (`{ ai }` — the hosted
 * models the platform hands it, `RecordingModelRuntime` here). Each case pins one fallback:
 *   chat:       agent_models assignment → tenant row → ANTHROPIC_API_KEY → platform.ai → 503
 *   embeddings: tenant row → platform.ai → EMBEDDINGS_API_KEY → 503
 *   platform embeddings (the tenant-less corpus): EMBEDDINGS_API_KEY → platform.ai → null
 *   rerank:     tenant row → platform.ai → null (never a 503)
 * and that a hosted-model answer really comes from `platform.ai`. Over HTTP: no key and no binding
 * is the same 503 envelope as before, a tenant's row never answers another tenant, and 401 anon.
 */

import { loadConfig } from '@kit-app/config'
import { agentModels, aiConfigs } from '@kit-app/db/schema'
import { DEFAULT_MODELS, WORKERS_AI_CHAT_MODEL } from '@rocketflare/kit-contracts/ai/config'
import type { ModelRuntime } from '@rocketflare/kit-core/platform/types'
import { RecordingModelRuntime } from '@rocketflare/kit-core/testing/internal/models'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import {
  readiness,
  resolveChat,
  resolveEmbeddings,
  resolvePlatformEmbeddings,
  resolveRerank,
} from '../../src/models/internal/resolve'

const db = setupTestDatabase()

const CHAT_503 = {
  error: 'No AI chat provider is configured. Add one in Settings → AI, or set ANTHROPIC_API_KEY.',
  statusCode: 503,
  code: 'ai_not_configured',
}

/** Config with exactly these platform keys (empty = unset), whatever `.env.test` holds. */
const cfgWith = (keys: { ANTHROPIC_API_KEY?: string; EMBEDDINGS_API_KEY?: string } = {}) =>
  loadConfig(
    createTestEnv({
      ANTHROPIC_API_KEY: keys.ANTHROPIC_API_KEY ?? '',
      EMBEDDINGS_API_KEY: keys.EMBEDDINGS_API_KEY ?? '',
    })
  )

const KEY = 'sk-ant-platform-0123456789'
const EMB_KEY = 'sk-emb-platform-0123456789'

async function tenant() {
  return (await createTestTenantWithUser(db, 'owner')).tenant
}

/** A key-less tenant row (`workers_ai`, so no credential), told apart by its model and source. */
async function row(tenantId: string, scope: 'chat' | 'embeddings' | 'rerank', model = 'm-tenant') {
  const [saved] = await db
    .insert(aiConfigs)
    .values({
      tenantId,
      scope,
      provider: 'workers_ai',
      label: `${scope}-${crypto.randomUUID().slice(0, 8)}`,
      model,
      isDefault: true,
    })
    .returning()
  if (!saved) throw new Error('no row')
  return saved
}

describe('chat', () => {
  it('nothing → 503 ai_not_configured, with the same message as before', async () => {
    const t = await tenant()
    await expect(resolveChat(db, cfgWith(), { ai: null }, t.id)).rejects.toMatchObject({
      statusCode: 503,
      code: 'ai_not_configured',
      message: CHAT_503.error,
    })
  })

  it('platform.ai alone → workers_ai on WORKERS_AI_CHAT_MODEL, billed to the platform, answered by it', async () => {
    const t = await tenant()
    const ai = new RecordingModelRuntime()
    const resolved = await resolveChat(db, cfgWith(), { ai }, t.id)
    expect(resolved).toMatchObject({
      provider: 'workers_ai',
      model: WORKERS_AI_CHAT_MODEL,
      source: 'platform',
      billedToPlatform: true,
    })
    await resolved.client.complete({
      model: resolved.model,
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 8,
    })
    expect(ai.runs.map(r => r.model)).toEqual([WORKERS_AI_CHAT_MODEL])
  })

  it('the platform key wins over platform.ai', async () => {
    const t = await tenant()
    const ai = new RecordingModelRuntime()
    const resolved = await resolveChat(db, cfgWith({ ANTHROPIC_API_KEY: KEY }), { ai }, t.id)
    expect(resolved).toMatchObject({ provider: 'anthropic', source: 'platform' })
    expect(ai.runs).toEqual([])
  })

  it('a tenant row wins over the key and platform.ai', async () => {
    const t = await tenant()
    await row(t.id, 'chat')
    const resolved = await resolveChat(
      db,
      cfgWith({ ANTHROPIC_API_KEY: KEY }),
      { ai: new RecordingModelRuntime() },
      t.id
    )
    expect(resolved).toMatchObject({ model: 'm-tenant', source: 'tenant' })
  })

  it('an agent_models assignment with no row overrides the model on the platform tier', async () => {
    const t = await tenant()
    await db
      .insert(agentModels)
      .values({ tenantId: t.id, promptKey: 'chat-compaction', model: '@cf/pinned' })
    const resolved = await resolveChat(db, cfgWith(), { ai: new RecordingModelRuntime() }, t.id, {
      promptKey: 'chat-compaction',
    })
    expect(resolved).toMatchObject({
      provider: 'workers_ai',
      model: '@cf/pinned',
      source: 'agent',
    })
  })
})

describe('embeddings', () => {
  it('nothing → 503 ai_not_configured (embeddings)', async () => {
    const t = await tenant()
    await expect(resolveEmbeddings(db, cfgWith(), { ai: null }, t.id)).rejects.toMatchObject({
      statusCode: 503,
      code: 'ai_not_configured',
      message: expect.stringMatching(/^No embeddings provider is configured/),
    })
  })

  it('the key alone → openai', async () => {
    const t = await tenant()
    const resolved = await resolveEmbeddings(
      db,
      cfgWith({ EMBEDDINGS_API_KEY: EMB_KEY }),
      { ai: null },
      t.id
    )
    expect(resolved).toMatchObject({ provider: 'openai', model: DEFAULT_MODELS.openai })
  })

  it('platform.ai wins over the key (the tenant floor is the binding), and embeds through it', async () => {
    const t = await tenant()
    const ai = new RecordingModelRuntime()
    const resolved = await resolveEmbeddings(
      db,
      cfgWith({ EMBEDDINGS_API_KEY: EMB_KEY }),
      { ai },
      t.id
    )
    expect(resolved).toMatchObject({
      provider: 'workers_ai',
      model: DEFAULT_MODELS.workers_ai,
      source: 'platform',
    })
    expect(await resolved.client.embed(['a', 'b'])).toHaveLength(2)
    expect(ai.runs).toEqual([{ model: DEFAULT_MODELS.workers_ai, inputs: { text: ['a', 'b'] } }])
  })

  it('a tenant row wins over platform.ai; another tenant never sees it', async () => {
    const mine = await tenant()
    const theirs = await tenant()
    await row(mine.id, 'embeddings', 'm-mine')
    const ai = new RecordingModelRuntime()
    expect(await resolveEmbeddings(db, cfgWith(), { ai }, mine.id)).toMatchObject({
      source: 'tenant',
      model: 'm-mine',
    })
    expect(await resolveEmbeddings(db, cfgWith(), { ai }, theirs.id)).toMatchObject({
      source: 'platform',
      provider: 'workers_ai',
    })
  })
})

describe('platform embeddings (the tenant-less corpus)', () => {
  it('key → platform.ai → null', () => {
    const ai: ModelRuntime = new RecordingModelRuntime()
    expect(
      resolvePlatformEmbeddings(cfgWith({ EMBEDDINGS_API_KEY: EMB_KEY }), { ai })
    ).toMatchObject({ provider: 'openai' })
    expect(resolvePlatformEmbeddings(cfgWith(), { ai })).toMatchObject({ provider: 'workers_ai' })
    expect(resolvePlatformEmbeddings(cfgWith(), { ai: null })).toBeNull()
  })
})

describe('rerank', () => {
  it('nothing → null (search keeps its fused order), never a 503', async () => {
    const t = await tenant()
    expect(await resolveRerank(db, cfgWith(), { ai: null }, t.id)).toBeNull()
  })

  it('platform.ai → bge-reranker-base; a tenant row wins over it', async () => {
    const t = await tenant()
    const ai = new RecordingModelRuntime()
    expect(await resolveRerank(db, cfgWith(), { ai }, t.id)).toMatchObject({
      provider: 'workers_ai',
      model: '@cf/baai/bge-reranker-base',
      source: 'platform',
    })
    await row(t.id, 'rerank')
    expect(await resolveRerank(db, cfgWith(), { ai }, t.id)).toMatchObject({
      source: 'tenant',
      model: 'm-tenant',
    })
  })
})

describe('readiness mirrors the order without building a client', () => {
  it('platform.ai alone makes chat, embeddings and rerank ready; nothing makes none ready', async () => {
    const t = await tenant()
    const ai = new RecordingModelRuntime()
    const ready = await readiness(db, cfgWith(), { ai }, t.id)
    expect([ready.chat.provider, ready.embeddings.provider, ready.rerank.provider]).toEqual([
      'workers_ai',
      'workers_ai',
      'workers_ai',
    ])
    expect(ai.runs).toEqual([])
    const none = await readiness(db, cfgWith(), { ai: null }, t.id)
    expect([none.chat.ready, none.embeddings.ready, none.rerank.ready]).toEqual([
      false,
      false,
      false,
    ])
  })
})

describe('over HTTP: the request platform carries the binding', () => {
  it('no key and no AI binding → the chat 503 envelope, exactly; anonymous → 401', async () => {
    const { user, tenant: t } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, t.id))
    const env = createTestEnv({ ANTHROPIC_API_KEY: '', AI: undefined })
    const res = await request(
      '/api/chat/conversations',
      { method: 'POST', headers: cookie },
      { env, json: {} }
    )
    expect(res.status).toBe(503)
    expect(await json(res)).toEqual(CHAT_503)
    const anon = await request('/api/chat/conversations', { method: 'POST' }, { env, json: {} })
    expect(anon.status).toBe(401)
  })
})
