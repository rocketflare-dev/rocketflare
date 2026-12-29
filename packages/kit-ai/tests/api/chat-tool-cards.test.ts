/**
 * Tool cards in the app's chat, over the real route: a connected service's tools are cards, one the
 * model loads and calls runs, and the next message, whose history replays no tool call, starts with it.
 */
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { defineTool } from '@rocketflare/kit-sdk/ai'
import { aguiFrames, FakeChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { overrideResolveChatForTests } from '../../src/models/internal/resolve'

withServerPlugins([
  {
    shared: { id: 'post', label: 'Post' },
    tools: () =>
      Array.from({ length: 40 }, (_, n) => ({
        ...defineTool({
          name: `post_read_${n}`,
          description: `Reads letter ${n}. ${'It has more to say. '.repeat(100)}`,
          egress: false,
          schema: z.object({ id: z.string() }),
          handler: async ({ id }) => `letter ${id}`,
        }),
        service: 'Post',
      })),
  },
] as unknown as AnyServerPlugin[])

const client = new FakeChatClient([
  { toolUses: [{ name: 'load_tools', input: { names: ['post_read_3', 'post_read_4'] } }] },
  { toolUses: [{ name: 'post_read_3', input: { id: '9' } }] },
  { text: 'It says hello.' },
  { text: 'You are welcome.' },
])
overrideResolveChatForTests(async () => ({
  client,
  provider: 'anthropic_compatible',
  model: 'fake-model',
  source: 'tenant',
  billedToPlatform: false,
  maxOutputTokens: 2048,
}))

const db = setupTestDatabase()

it('loads a tool from its card, and sends the one it used with the next message', async () => {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  const env = createTestEnv()
  const made = await request('/api/chat/conversations', { method: 'POST', headers }, { env })
  const { id } = conversationSchema.parse(await json(made))
  const send = async (content: string) =>
    aguiFrames(
      await request(
        `/api/chat/conversations/${id}/messages`,
        { method: 'POST', headers },
        { env, json: { content } }
      )
    )
  const frames = await send('What does letter 9 say?')
  expect(JSON.stringify(frames)).toContain('letter 9')
  await send('Thanks')

  const sent = client.calls.map(call =>
    (call.tools ?? []).map(t => t.name).filter(name => name.startsWith('post_'))
  )
  expect(sent).toEqual([
    [],
    ['post_read_3', 'post_read_4'],
    ['post_read_3', 'post_read_4'],
    ['post_read_3'],
  ])
  expect(client.calls.every(call => call.tools?.some(t => t.name === 'load_tools'))).toBe(true)
  expect(JSON.stringify(client.calls[0]?.system)).toContain(
    '- post_read_3(id: string) reads: Reads letter 3.'
  )
  expect(client.calls.every(c => JSON.stringify(c.system).includes('post_read_39('))).toBe(true)
})
