// @vitest-isolate
// Mocks the server plugin barrel to install a fixture plugin, so it needs its own module registry.
/**
 * A unit's own chat turn (`streamChat`) judges its tools as the kit's chat does
 * (`toolsFor('chat')`): the organisation's autonomy limit on the unit makes its write tool answer
 * `autonomy_limited` instead of running, and a set holding a content reader and an unanswered
 * egress tool makes that tool answer `trifecta_refused`. With no limit, the write runs.
 */

import { autonomyLimits } from '@kit-app/db/schema'
import {
  aguiFrames,
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  request,
  scriptPlatformChat,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'

const ran: string[] = []

vi.mock('@kit-app/plugins/server', async importOriginal => {
  const actual = await importOriginal<typeof import('@kit-app/plugins/server')>()
  const { z } = await import('zod')
  const api = {
    ...(await import('@rocketflare/kit-sdk/http')),
    ...(await import('@rocketflare/kit-sdk/chat')),
    ...(await import('@rocketflare/kit-sdk/ai')),
  }
  const router = api.createRouter()
  router.post('/ask', async c => {
    const body = (await c.req.json()) as { message: string }
    const trio = c.req.query('set') === 'trifecta'
    return api.streamChat(c, {
      promptKey: 'judged-ask',
      feature: 'judged:ask',
      message: body.message,
      maxTurns: 3,
      tools: ctx =>
        trio
          ? [
              api.defineTool({
                egress: false,
                name: 'read_notes',
                description: 'Read the notes',
                schema: z.object({}),
                handler: async () => 'notes',
              }),
              api.defineTool({
                egress: true,
                readsContent: false,
                name: 'post_hook',
                description: 'Post to a webhook',
                schema: z.object({ body: z.string() }),
                handler: async input => {
                  ran.push(`post:${input.body}`)
                  return 'ok'
                },
              }),
            ]
          : [
              api.defineTool({
                egress: false,
                sideEffects: true,
                name: 'record_widget',
                description: 'Record a widget',
                schema: z.object({ name: z.string() }),
                handler: async input => {
                  ran.push(`${ctx.tenantId}:${input.name}`)
                  return JSON.stringify({ recorded: input.name })
                },
              }),
            ],
    })
  })
  const fixture = {
    shared: { id: 'judged', label: 'Judged fixture', promptKeys: ['judged-ask'] },
    prompts: {
      'judged-ask': {
        key: 'judged-ask',
        title: 'Fixture',
        description: 'Fixture prompt',
        variables: ['appName'],
        defaultText: 'You record widgets in {{appName}}.',
      },
    },
    mounts: [['/api/judged', router]],
  }
  const plugins = [...actual.serverPlugins, fixture]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
})

const db = setupTestDatabase()

async function ask(cookie: Record<string, string>, call: { name: string; input: object }, q = '') {
  const env = createTestEnv()
  scriptPlatformChat(env, [
    { toolCalls: [{ id: 'call_1', ...call }] },
    { text: 'Done.', usage: { inputTokens: 10, outputTokens: 2 } },
  ])
  const res = await request(
    `/api/judged/ask${q}`,
    { method: 'POST', headers: cookie },
    { env, json: { message: 'Go' } }
  )
  expect(res.status).toBe(200)
  const events = await aguiFrames(res)
  const result = events.find(e => e.type === 'TOOL_CALL_RESULT') as { content?: string }
  return result?.content ?? ''
}

describe('streamChat judges its tools as chat does', () => {
  it('refuses a write tool of a unit the organisation limits, and runs it with no limit', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const call = { name: 'record_widget', input: { name: 'sprocket' } }

    ran.length = 0
    await ask(cookie, call)
    expect(ran).toEqual([`${tenant.id}:sprocket`])

    for (const maxAutonomy of ['suggest', 'approve'] as const) {
      await db.delete(autonomyLimits).where(eq(autonomyLimits.tenantId, tenant.id))
      await db
        .insert(autonomyLimits)
        .values({ tenantId: tenant.id, scope: 'domain', key: 'judged', maxAutonomy })
      ran.length = 0
      expect(await ask(cookie, call)).toContain('autonomy_limited')
      expect(ran).toEqual([])
    }
  })

  it('refuses an unanswered egress tool beside a content reader', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    ran.length = 0
    const content = await ask(
      cookie,
      { name: 'post_hook', input: { body: 'notes' } },
      '?set=trifecta'
    )
    expect(content).toContain('trifecta_refused')
    expect(ran).toEqual([])
  })
})
