/**
 * The chat on a lead's page over the real app: the unit opens the lead for the person who asks and
 * nobody else, the assistant has this page's tools alone, and it moves this lead, through the
 * board's own service, and no other.
 */

import { EXAMPLE_HR_FLAG } from '@rocketflare/kit-examples/example-hr/shared'
import {
  EXAMPLE_SALES_FLAG,
  EXAMPLE_SALES_LEAD_CHAT,
  EXAMPLE_SALES_LEADS_ENTITY,
  EXAMPLE_SALES_MOVE_LEAD_TOOL,
  LEAD_ACTIVITY,
} from '@rocketflare/kit-examples/example-sales/shared'
import { allTables } from '@rocketflare/kit-sdk/db'
import { FakeChatClient, scriptChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  callMcpTool,
  createTestEnv,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  stubs,
  withKitDefaultRoles,
} from '@rocketflare/kit-testkit/integration'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

withKitDefaultRoles()

const model: { client: FakeChatClient | null } = { client: null }
scriptChatClient(() => model.client)

const db = setupTestDatabase()

async function org(role: 'member' | 'support' = 'member') {
  const tenantId = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  const headers = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  const { featureFlags, tenantFeatureOverrides, exampleLeads } = allTables(db)
  for (const flagKey of [EXAMPLE_HR_FLAG, EXAMPLE_SALES_FLAG]) {
    await db.insert(featureFlags).values({ key: flagKey, state: 'off' }).onConflictDoNothing()
    await db.insert(tenantFeatureOverrides).values({ tenantId, flagKey, enabled: true })
  }
  const lead = async (name: string) => {
    const [row] = await db
      .insert(exampleLeads)
      .values({ tenantId, name, company: 'Acme', notes: 'Asked for a quote' })
      .returning()
    return row?.id as string
  }
  const stage = async (id: string) =>
    (await db.select().from(exampleLeads).where(eq(exampleLeads.id, id)))[0]?.stage
  const env = createTestEnv()
  const post = (path: string, body: object) =>
    request(path, { method: 'POST', headers }, { json: body, env })
  return { tenantId, userId: user.id, lead, stage, post, env, db }
}

const about = (leadId: string) => ({ context: { kind: EXAMPLE_SALES_LEAD_CHAT, ref: { leadId } } })
const move = (leadId: string, stage: string, id = 'call_1') => ({
  toolUses: [{ id, name: EXAMPLE_SALES_MOVE_LEAD_TOOL, input: { leadId, stage } }],
})
function script(turns: object[]) {
  model.client = new FakeChatClient(turns as never, 'anthropic_compatible')
  return model.client
}

describe('the chat on a lead’s page', () => {
  it('answers from the lead, with this page’s tools, and moves this lead only', async () => {
    const o = await org()
    const [ada, bob] = [await o.lead('Ada'), await o.lead('Bob')]
    const client = script([
      move(bob, 'won'),
      move(ada, 'contacted', 'call_2'),
      { text: 'Moved Ada.' },
    ])
    const made = await o.post('/api/chat/conversations', about(ada))
    expect(made.status).toBe(201)
    const { id } = await json<{ id: string }>(made)
    const reply = await o.post(`/api/chat/contexts/conversations/${id}/messages`, {
      content: 'Move them',
    })
    // The kit's own rule: the tool's input and the chat's ref both say `leadId`.
    expect(await reply.text()).toContain('names another')
    expect(client.calls[0]?.tools?.map(tool => tool.name).sort()).toEqual([
      'example_hr_availability',
      'example_sales_leads',
      'example_sales_move_lead',
    ])
    expect(JSON.stringify(client.calls[0]?.messages)).toContain('Asked for a quote')
    expect(await o.stage(ada)).toBe('contacted')
    expect(await o.stage(bob)).toBe('new')
    // The page behind the chat is told, as after any other change.
    const nudged = stubs(o.env).hub.broadcasts.map(b => {
      const event = b.args.at(-1) as { payload?: { entity?: string; id?: string } }
      return event.payload?.entity === EXAMPLE_SALES_LEADS_ENTITY && event.payload.id
    })
    expect(nudged).toContain(ada)
    expect(nudged).not.toContain(bob)
  })

  it('opens for nobody outside the organisation, nor without the domain', async () => {
    const [mine, theirs] = [await org(), await org()]
    const lead = await theirs.lead('Theirs')
    expect((await mine.post('/api/chat/contexts/open', about(lead))).status).toBe(404)
    expect((await theirs.post('/api/chat/contexts/open', about(lead))).status).toBe(200)
    const { tenantFeatureOverrides } = allTables(db)
    await db
      .delete(tenantFeatureOverrides)
      .where(eq(tenantFeatureOverrides.tenantId, theirs.tenantId))
    expect((await theirs.post('/api/chat/contexts/open', about(lead))).status).toBe(404)
  })
})

describe('moving a lead over MCP', () => {
  it('is a member’s own right, on their own organisation’s leads, and a write', async () => {
    const [mine, theirs] = [await org(), await org()]
    const [ada, foreign] = [await mine.lead('Ada'), await theirs.lead('Theirs')]
    const as = { as: mine.userId, tenant: mine.tenantId }
    const call = (leadId: string, extra: object = {}) =>
      callMcpTool(db, EXAMPLE_SALES_MOVE_LEAD_TOOL, {
        ...as,
        args: { leadId, stage: 'qualified' },
        ...extra,
      })
    expect(await call(ada)).toMatchObject({ listed: true, isError: false })
    expect(await mine.stage(ada)).toBe('qualified')
    expect(await call(foreign)).toMatchObject({ isError: true })
    expect(await theirs.stage(foreign)).toBe('new')
    expect(await call(ada, { exposure: 'read_only' })).toMatchObject({ listed: false })
    await expect(call(ada, { scopes: ['mcp:read'] })).rejects.toThrow()
    const { activityEvents } = allTables(db)
    const [row] = await db.select().from(activityEvents).where(eq(activityEvents.subjectId, ada))
    expect(row).toMatchObject({ type: LEAD_ACTIVITY.moved, userId: mine.userId })
  })
})
