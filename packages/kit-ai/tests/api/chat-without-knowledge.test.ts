/**
 * Chat in an app that leaves kit-ai's knowledge unit out (`pnpm examples remove feature-knowledge`):
 * a turn still answers, with none of the knowledge tools offered to the model and no knowledge
 * prompt in the registry, while `CHAT_KNOWLEDGE_TOOLS` stays at its default. The app is composed
 * here from the same units minus `kit:knowledge`, so the test runs whether or not the copy still
 * has the knowledge base; part of the chat feature, it leaves with chat.
 */

import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { aguiFrames, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/api/index'
import { kit } from '@/kit'
import { CORE_TOOL_NAMES } from '../../src/knowledge/tools'
import { AiNotConfiguredError } from '../../src/models/internal/errors'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'
import { promptKeys } from '../../src/prompts/internal/registry'
import { messages } from '../../src/schema'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const state: { client: FakeChatClient | null } = { client: null }

overrideResolveChatForTests(async () => {
  if (!state.client) throw new AiNotConfiguredError('chat')
  return {
    client: state.client,
    provider: 'anthropic_compatible',
    model: 'fake-model',
    source: 'tenant',
    billedToPlatform: false,
    maxOutputTokens: 2048,
  }
})

const db = setupTestDatabase()

const units = kit.units.filter(unit => unit.id !== KIT_UNIT_IDS.knowledge)
const app = createApp(units)

describe('chat without the knowledge unit', () => {
  it('answers a turn, offering the model no knowledge tool', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const env = createTestEnv()
    state.client = new FakeChatClient([{ text: 'Hello there' }], 'anthropic_compatible')

    const created = await request(
      '/api/chat/conversations',
      { method: 'POST', headers: cookie },
      { env, app }
    )
    expect(created.status).toBe(201)
    const conversation = conversationSchema.parse(await json(created))
    const res = await request(
      `/api/chat/conversations/${conversation.id}/messages`,
      { method: 'POST', headers: cookie },
      { env, app, json: { content: 'hello' } }
    )
    expect(res.status).toBe(200)
    const frames = await aguiFrames(res)

    const offered = (state.client.calls[0]?.tools ?? []).map(tool => tool.name)
    expect(offered.filter(name => CORE_TOOL_NAMES.includes(name))).toEqual([])
    const text = frames.flatMap(f => (f.type === 'TEXT_MESSAGE_CONTENT' ? [f.delta] : [])).join('')
    expect(text).toBe('Hello there')
    expect(frames.map(f => f.type)).not.toContain('RUN_ERROR')
    const rows = await db
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, conversation.id))
    expect(rows).toEqual(
      expect.arrayContaining([
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'Hello there' },
      ])
    )
  })

  it("keeps chat's prompts and drops the knowledge unit's", () => {
    const keys = promptKeys(units)
    expect(keys).toEqual(expect.arrayContaining(['chat', 'chat-compaction']))
    expect(keys.filter(key => key.startsWith('knowledge-'))).toEqual([])
  })
})
