// @vitest-isolate
// Mocks the server plugin barrel to install a fixture unit, so it needs its own module registry.
/**
 * A unit's own daily cap (`budget.dailyCostUsd`) counts priced rows only, so a unit's chat turn
 * (`streamChat`) on a model the deployment pays for and the price table cannot cost is refused
 * before the stream (503 `ai_not_configured`, `reason: 'unpriced_model'`), even when the
 * deployment sets no cap of its own. Without the unit's cap, the same turn runs.
 */

import { agentModels } from '@kit-app/db/schema'
import {
  createTestEnv,
  createTestSession,
  createTestTenantWithUser,
  request,
  scriptPlatformChat,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { describe, expect, it, vi } from 'vitest'

const UNPRICED = '@cf/example-vendor/unpriced-chat-model'

vi.mock('@kit-app/plugins/server', async importOriginal => {
  const actual = await importOriginal<typeof import('@kit-app/plugins/server')>()
  const api = {
    ...(await import('@rocketflare/kit-sdk/http')),
    ...(await import('@rocketflare/kit-sdk/chat')),
  }
  const fixture = (id: string, budget?: { dailyCostUsd: number }) => {
    const router = api.createRouter()
    router.post('/ask', c =>
      api.streamChat(c, { promptKey: `${id}-ask`, feature: `${id}:ask`, message: 'Hello' })
    )
    return {
      shared: { id, label: id, promptKeys: [`${id}-ask`] },
      prompts: {
        [`${id}-ask`]: {
          key: `${id}-ask`,
          title: 'Fixture',
          description: 'Fixture prompt',
          variables: [],
          defaultText: 'You answer.',
        },
      },
      ...(budget && { budget }),
      mounts: [[`/api/${id}`, router]],
    }
  }
  const plugins = [
    ...actual.serverPlugins,
    fixture('capped', { dailyCostUsd: 1 }),
    fixture('uncapped'),
  ]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
})

const db = setupTestDatabase()

async function ask(unit: 'capped' | 'uncapped') {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
  await db
    .insert(agentModels)
    .values({ tenantId: tenant.id, promptKey: `${unit}-ask`, model: UNPRICED })
  const env = createTestEnv()
  const calls = scriptPlatformChat(env, [{ text: 'ok' }])
  const res = await request(`/api/${unit}/ask`, { method: 'POST', headers: cookie }, { env })
  return { res, calls }
}

describe("streamChat under the unit's own daily cap", () => {
  it('refuses an unpriced platform model before the stream', async () => {
    const { res, calls } = await ask('capped')
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({
      code: 'ai_not_configured',
      details: { reason: 'unpriced_model' },
    })
    expect(calls).toEqual([])
  })

  it('runs it when the unit declares no cap', async () => {
    const { res } = await ask('uncapped')
    expect(res.status).toBe(200)
    await res.text()
  })
})
