// @vitest-isolate
/**
 * The person behind a chat turn, in the kit's chat and in a unit's own (`streamChat`): a tool acts
 * as them in both; a call that acts asks who they are NOW, so what changed while the turn ran holds
 * as it does over MCP; and what a service defers never keeps the reply open.
 */
import { createApp } from '@kit-app/api/index'
import {
  autonomyLimits,
  domainGrants,
  domainSettings,
  groupMembers,
  groups,
  groupTypes,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient, scriptChatClient } from '@rocketflare/kit-testkit/fixtures/ai'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { defineTool, type ToolCtx, toolCtx } from '../../src/ai'
import { streamChat } from '../../src/chat'
import { createRouter, type PersonCtx } from '../../src/http'

const UNIT = 'turn-fixture'
const state: { client: FakeChatClient | null; step: null | ((me: PersonCtx) => unknown) } = {
  client: null,
  step: null,
}
scriptChatClient(() => state.client)

function unitTools(ctx: ToolCtx) {
  const input = z.object({ name: z.string() })
  const values = (name: string) => ({ tenantId: ctx.tenantId, name })
  const tools = [
    // Reads, and does what the test gives it: where a turn is while something changes.
    defineTool({
      name: 'turn_step',
      description: 'A step',
      schema: z.object({}),
      egress: false,
      handler: async () => JSON.stringify({ did: (await state.step?.(ctx.asPerson())) ?? null }),
    }),
    defineTool({
      name: 'turn_save',
      description: 'Save as the person',
      schema: input,
      egress: false,
      sideEffects: true,
      handler: async ({ name }) => {
        const me: PersonCtx = ctx.asPerson()
        me.guard('read', 'Group')
        await me.db
          .insert(groupTypes)
          .values(values(`${name}:${me.scope.groupIds.length}${ctx.scope.groupIds.length}`))
        return JSON.stringify({ saved: me.userId, unit: me.isUnitAdmin })
      },
    }),
  ]
  // Asks for approval of whoever does not manage groups.
  tools.push(
    defineTool({
      name: 'turn_gated',
      description: 'Save, with approval for some',
      schema: input,
      egress: false,
      sideEffects: true,
      requiresApproval: !ctx.can('manage', 'Group'),
      handler: async ({ name }) => {
        await ctx.db.insert(groupTypes).values(values(name))
        return JSON.stringify({ saved: true })
      },
    })
  )
  // Offered on a right and asks nothing again itself, as many write tools do.
  if (ctx.can('manage', 'Group')) {
    tools.push(
      defineTool({
        name: 'turn_admin',
        description: 'Save as an admin',
        schema: input,
        egress: false,
        sideEffects: true,
        handler: async ({ name }) => {
          await ctx.db.insert(groupTypes).values(values(name))
          return JSON.stringify({ saved: true })
        },
      })
    )
  }
  return tools
}

const router = createRouter()
router.post('/ask', async c =>
  streamChat(c, {
    promptKey: `${UNIT}-ask`,
    feature: `${UNIT}:ask`,
    message: 'Please',
    tools: ctx => unitTools(ctx),
  })
)
const prompt = {
  key: `${UNIT}-ask`,
  title: 'Turn',
  description: 'Turn',
  variables: [],
  defaultText: 'Do it.',
}
const app = createApp([
  ...kit.units,
  {
    id: UNIT,
    kind: 'plugin',
    shared: { id: UNIT, label: 'Turn fixture', promptKeys: [prompt.key] },
    prompts: { [prompt.key]: prompt },
    tools: (raw: Parameters<typeof toolCtx>[0]) => unitTools(toolCtx(raw)),
    mounts: [[`/api/${UNIT}`, router]],
  },
] as never) as never

const db = setupTestDatabase()
beforeEach(() => {
  state.client = null
  state.step = null
})

async function owner() {
  const tenant = await createTestTenant(db)
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenant.id, 'owner')
  const session = await createTestSession(db, user.id, tenant.id)
  return { userId: user.id, tenantId: tenant.id, headers: sessionCookieHeader(session) }
}
type Person = Awaited<ReturnType<typeof owner>>

const names = async (p: Person) => {
  const mine = eq(groupTypes.tenantId, p.tenantId)
  return (await db.select({ name: groupTypes.name }).from(groupTypes).where(mine))
    .map(row => row.name)
    .sort()
}

type Mode = 'enforce' | 'off'
/** One turn of the chat, its model calling each tool of `calls` in a turn of its own. */
type Turn = (
  p: Person,
  calls: string[],
  mode?: Mode
) => Promise<{ res: Response; results: () => Promise<string[]> }>

function turn(open: (p: Person, env: ReturnType<typeof createTestEnv>) => Promise<Response>): Turn {
  return async (p, calls, mode = 'enforce') => {
    const script = calls.map((name, i) => ({
      toolUses: [{ id: `call_${i}`, name, input: { name: `${name}${i}` } }],
    }))
    state.client = new FakeChatClient(
      [...script, { text: 'Done.' }] as never,
      'anthropic_compatible'
    )
    const res = await open(p, createTestEnv({ TENANT_SCOPE_MODE: mode }))
    expect(res.status, res.ok ? '' : await res.clone().text()).toBe(200)
    const results = async () =>
      (await res.text())
        .split('\n')
        .filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)) as { type: string; content: string })
        .filter(frame => frame.type === 'TOOL_CALL_RESULT')
        .map(frame => frame.content)
    return { res, results }
  }
}

const CHATS: Record<string, Turn> = {
  'the kit’s chat': turn(async (p, env) => {
    const init = { method: 'POST', headers: p.headers }
    const made = await request('/api/chat/conversations', init, { env, app })
    const { id } = conversationSchema.parse(await json(made))
    const say = { env, app, json: { content: 'Please' } }
    return request(`/api/chat/conversations/${id}/messages`, init, say)
  }),
  'a unit’s own chat': turn((p, env) =>
    request(`/api/${UNIT}/ask`, { method: 'POST', headers: p.headers }, { env, app, json: {} })
  ),
}

describe.each(Object.entries(CHATS))('%s', (_, chat) => {
  it.each(['enforce', 'off'] as const)(
    'a tool acts as the reader, row-level security %s',
    async mode => {
      const p = await owner()
      const { results } = await chat(p, ['turn_save', 'turn_admin'], mode)
      const [saved] = await results()
      expect(JSON.parse(saved as string)).toEqual({ saved: p.userId, unit: true })
      expect(await names(p)).toEqual(['turn_admin1', 'turn_save0:00'])
    }
  )

  const where = (p: Person) => eq(tenantUsers.userId, p.userId)
  const CHANGES: Record<string, (p: Person) => Promise<unknown>> = {
    removed: p => db.delete(tenantUsers).where(where(p)),
    blocked: p => db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, p.userId)),
    'signed out': p => db.delete(userSessions).where(eq(userSessions.userId, p.userId)),
    'their organisation suspended': p =>
      db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, p.tenantId)),
    'the unit turned off': p =>
      db.insert(domainSettings).values({ tenantId: p.tenantId, domain: UNIT, enabled: false }),
    'the unit held to suggesting': p =>
      db.insert(autonomyLimits).values({
        tenantId: p.tenantId,
        scope: 'domain',
        key: UNIT,
        maxAutonomy: 'suggest',
      }),
  }
  it.each(Object.entries(CHANGES))(
    '%s while the turn runs: the next call that acts does not run',
    async (_what, change) => {
      const p = await owner()
      state.step = () => change(p).then(() => 'changed')
      const { results } = await chat(p, ['turn_admin', 'turn_step', 'turn_save', 'turn_admin'])
      const answers = await results()
      expect(answers).toHaveLength(4)
      for (const answer of answers.slice(2)) expect(answer).not.toContain('"saved"')
      expect(await names(p)).toEqual(['turn_admin0'])
    }
  )

  it('a role taken and a group given while the turn runs both hold for the next call', async () => {
    const p = await owner()
    state.step = async () => {
      await db.update(tenantUsers).set({ role: 'member' }).where(where(p))
      const tenantId = p.tenantId
      const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Team' }).returning()
      const [group] = await db
        .insert(groups)
        .values({ tenantId, groupTypeId: type?.id as string, name: 'Finance' })
        .returning()
      await db
        .insert(groupMembers)
        .values({ tenantId, groupId: group?.id as string, userId: p.userId })
    }
    const { results } = await chat(p, ['turn_step', 'turn_admin', 'turn_save', 'turn_gated'])
    const answers = await results()
    expect(answers[1]).toContain('did not run')
    expect(answers[3]).toContain('did not run')
    expect(await names(p)).toEqual(['Team', 'turn_save2:11'])
  })

  it.each(['enforce', 'off'] as const)(
    'moved to another organisation, a call that acts runs in neither, row-level security %s',
    async mode => {
      const p = await owner()
      const { id: elsewhere } = await createTestTenant(db)
      await linkUserToTenant(db, p.userId, elsewhere, 'owner')
      const session = eq(userSessions.userId, p.userId)
      state.step = () =>
        db
          .update(userSessions)
          .set({ selectedTenantId: elsewhere })
          .where(session)
          .then(() => null)
      const { results } = await chat(p, ['turn_step', 'turn_admin'], mode)
      expect((await results())[1]).toContain('did not run')
      expect([...(await names(p)), ...(await names({ ...p, tenantId: elsewhere }))]).toEqual([])
    }
  )

  it('a member made the unit’s admin is one inside it', async () => {
    const p = await owner()
    const { tenantId } = p
    await db.update(tenantUsers).set({ role: 'member' }).where(where(p))
    const ask = async () =>
      JSON.parse((await (await chat(p, ['turn_save'])).results())[0] as string)
    expect(await ask()).toEqual({ saved: p.userId, unit: false })
    const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Team' }).returning()
    const [group] = await db
      .insert(groups)
      .values({ tenantId, groupTypeId: type?.id as string, name: 'Finance' })
      .returning()
    const groupId = group?.id as string
    await db.insert(groupMembers).values({ tenantId, groupId, userId: p.userId })
    await db.insert(domainGrants).values({ tenantId, domain: UNIT, groupId, role: 'admin' })
    await db.delete(groupTypes).where(eq(groupTypes.name, 'turn_save0:00'))
    expect(await ask()).toEqual({ saved: p.userId, unit: true })
  })

  it('ends the reply without waiting for deferred work, which still lands', async () => {
    const p = await owner()
    let go = () => {}
    const gate = new Promise<void>(resolve => {
      go = resolve
    })
    state.step = me => {
      me.defer(async () => {
        await gate
        await me.db.insert(groupTypes).values({ tenantId: me.tenantId, name: 'deferred' })
      })
      // Neither a failure nor a throw before the first await reaches the turn.
      me.defer(() => {
        throw new Error('a service of the fixture’s failed')
      })
    }
    const { results } = await chat(p, ['turn_step'])
    expect(await results()).toEqual([JSON.stringify({ did: null })])
    expect(await names(p)).toEqual([])
    go()
    await vi.waitFor(async () => expect(await names(p)).toEqual(['deferred']))
  })
})
