/** `callToolInChat`: an approval answered as the card does, so a 409 is about what the card was made from. */
import {
  apiKeyAuth,
  defineIntegration,
  type IntegrationClient,
} from '@rocketflare/kit-integrations/define'
import { type AgentToolContext, defineTool, toolCtx } from '@rocketflare/kit-sdk/ai'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { withServerPlugins } from '../../src/fixtures/server-plugins'
import {
  callToolInChat,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  setupTestDatabase,
} from '../../src/integration'
import { connectAs, fakeVendor, integrationTestEnv } from '../../src/integrations'

/** What the card prints: changed between the card and the answer, the approval no longer holds. */
let price = 1

const shop = defineIntegration({
  id: 'shop',
  title: 'Shop',
  description: 'Orders.',
  hosts: ['api.shop.example.com'],
  auth: [apiKeyAuth({ fields: [{ name: 'key', label: 'Key', secret: true }], place: 'bearer' })],
  ownership: 'user',
  health: async () => ({ ok: true }),
  tools: (ctx: AgentToolContext, client: IntegrationClient) => [
    defineTool({
      name: 'read',
      description: 'Read the orders.',
      schema: z.object({}),
      egress: true,
      handler: async () => (await client.fetch('https://api.shop.example.com/orders')).text(),
    }),
    defineTool({
      name: 'buy',
      description: 'Place an order.',
      schema: z.object({}),
      sideEffects: true,
      egress: true,
      requiresApproval: true,
      approvalCard: async () => {
        const own = await toolCtx(ctx).integrations.client({ integration: 'shop' })
        return { title: `Buy for ${price}?`, undo: false, state: own.connection.id }
      },
      handler: async () => {
        await client.fetch('https://api.shop.example.com/orders', { method: 'POST' })
        return 'Bought.'
      },
    }),
  ],
})
withServerPlugins([{ shared: { id: 'chat-tool-fixture' }, integrations: [shop] }])

const db = setupTestDatabase()
afterEach(() => {
  price = 1
})

async function ask(tool: string) {
  const tenant = await createTestTenant(db)
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'member')
  const vendor = fakeVendor({
    hosts: shop.hosts,
    routes: { 'GET /orders': { orders: 3 }, 'POST /orders': { id: 'o1' } },
  })
  vendor.install()
  await connectAs(db, tenant, user, shop, { key: 'k' })
  const asked = await callToolInChat({
    env: await integrationTestEnv(),
    headers: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
    tool,
    input: {},
  })
  return { ...asked, sent: () => vendor.calls.map(c => c.method) }
}

it('approves the card that was shown, and the tool runs once', async () => {
  const { asked, answer, sent } = await ask('shop_buy')
  expect(asked?.card?.title).toBe('Buy for 1?')
  expect(sent()).toEqual([])
  expect((await answer('resolved')).status).toBe(200)
  expect(sent()).toEqual(['POST'])
})

it('is refused when what the card said has changed, and cancels', async () => {
  const stale = await ask('shop_buy')
  price = 2
  expect((await stale.answer('resolved')).status).toBe(409)
  expect(stale.sent()).toEqual([])
  const cancelled = await ask('shop_buy')
  expect((await cancelled.answer('cancelled')).status).toBe(200)
  expect(cancelled.sent()).toEqual([])
})

it('says nobody was asked for a tool that runs by itself', async () => {
  const { asked, text, answer } = await ask('shop_read')
  expect(asked).toBeNull()
  expect(text).toContain('orders')
  expect(() => answer('resolved')).toThrow(/nobody was asked/)
})
