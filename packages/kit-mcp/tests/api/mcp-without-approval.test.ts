/**
 * A tool that asks a person in the app, offered over MCP because its author wrote why
 * (`mcp.withoutApproval`). No card of the kit's stands in front of such a call, so what does is
 * proven here: the author's reason, the exposure, the connection's scope, who may connect, the
 * organisation's limits, honest annotations and the audit record. Without the reason a gated tool
 * is unknown to every client, whatever else is allowed.
 */
import { auditEvents, autonomyLimits, groupTypes, mcpToolCalls } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { activeToolAudit } from '@rocketflare/kit-agents/governance/internal/tool-notes'
import type { AgentToolContext } from '@rocketflare/kit-ai/knowledge/tools'
import type { Tool, ToolCallInfo } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { mcpToolListResponseSchema } from '@rocketflare/kit-contracts/mcp'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { checkMatrix, kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  callMcpTool,
  connectMcp,
  enableMcp,
  mcpClient,
  mcpPost,
  mcpTestEnv,
} from '@rocketflare/kit-testkit/fixtures/mcp'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { and, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

const UNIT = 'unasked-fixture'
const REASON = 'Connected apps ask before each change, and an undo is one call.'
const withoutApproval = { withoutApproval: REASON }

const ran: { tool: string; call: ToolCallInfo | undefined; rows: number }[] = []
const state: { inside: (() => Promise<unknown>) | null } = { inside: null }

const db = setupTestDatabase()

const calledRows = (tenantId: string) =>
  db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, 'tool.called')))

withServerPlugins([
  {
    shared: { id: UNIT, label: 'Unasked' },
    tools: (ctx: AgentToolContext) => {
      const make = (name: string, extra: Partial<Tool>): Tool => ({
        name,
        description: `the ${name} tool`,
        schema: z.object({ id: z.string().optional(), name: z.string().optional() }),
        egress: false,
        requiresApproval: true,
        mcp: withoutApproval,
        handler: async (raw, call) => {
          const input = raw as { id?: string; name?: string }
          ran.push({ tool: name, call, rows: (await calledRows(ctx.scope.tenantId)).length })
          await state.inside?.()
          if (!input.id) return JSON.stringify({ ok: true })
          const changed = await (ctx.db as unknown as typeof db)
            .update(groupTypes)
            .set({ name: input.name })
            .where(and(eq(groupTypes.id, input.id), eq(groupTypes.tenantId, ctx.scope.tenantId)))
            .returning()
          return JSON.stringify(changed.length ? { ok: true } : { error: 'not_found' })
        },
        ...extra,
      })
      return [
        make('ask_always', { sideEffects: true }),
        make('ask_when', {
          sideEffects: true,
          requiresApproval: undefined,
          requiresApprovalWhen: () => true,
        }),
        // Its author says neither that it writes nor that it sends anything.
        make('ask_quiet', {}),
        make('ask_sends', { egress: true, readsContent: false }),
        make('ask_no_reason', { sideEffects: true, mcp: undefined }),
        make('ask_blank', { sideEffects: true, mcp: { withoutApproval: ' ' } }),
        make('ask_reads', { mcp: { ...withoutApproval, annotations: { readOnlyHint: true } } }),
        make('plain_write', { sideEffects: true, requiresApproval: undefined, mcp: undefined }),
      ]
    },
  },
] as never)

const OFFERED = ['ask_always', 'ask_when', 'ask_quiet', 'ask_sends']
const NEVER = ['ask_no_reason', 'ask_blank', 'ask_reads']

beforeEach(() => {
  ran.length = 0
  state.inside = null
})

const world = async () => {
  const { user, tenant } = await createTestTenantWithUser(db, 'admin')
  return { as: user.id, tenant: tenant.id }
}

async function listed(
  who: { as: string; tenant: string },
  settings: Parameters<typeof enableMcp>[3],
  scopes: ('mcp:read' | 'mcp:write')[] = ['mcp:read', 'mcp:write']
) {
  const env = mcpTestEnv()
  await enableMcp(db, who.tenant, who.as, settings)
  const conn = await connectMcp(db, env, { tenantId: who.tenant, userId: who.as, scopes })
  const client = await mcpClient(env, conn.accessToken, { path: conn.path })
  const { tools } = await client.listTools()
  await client.close()
  return { env, conn, tools, names: tools.map(t => t.name) }
}

describe('which clients are offered it', () => {
  it('only one whose author gave a reason that holds, and never on a read-only exposure', async () => {
    const who = await world()
    const everything = [...OFFERED, ...NEVER, 'plain_write']
    const all = await listed(who, { exposure: 'all' })
    expect(all.names).toEqual(expect.arrayContaining([...OFFERED, 'plain_write']))
    for (const name of NEVER) expect(all.names).not.toContain(name)

    const readOnly = await listed(who, { exposure: 'read_only' })
    for (const name of everything) expect(readOnly.names).not.toContain(name)

    // A tick is the admin's; it cannot stand in for the author's reason.
    const ticked = await listed(who, {
      exposure: 'selected',
      exposedTools: ['ask_quiet', ...NEVER],
    })
    expect(ticked.names).toContain('ask_quiet')
    for (const name of [...NEVER, 'ask_always', 'ask_when', 'ask_sends']) {
      expect(ticked.names).not.toContain(name)
    }
  })

  it.each(OFFERED)('%s: a connection without mcp:write is refused', async name => {
    const who = await world()
    const { env, conn } = await listed(who, { exposure: 'all' }, ['mcp:read'])
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }
    const refused = await mcpPost(env, conn.path, body, {
      Authorization: `Bearer ${conn.accessToken}`,
    })
    expect(refused.status).toBe(403)
    expect(refused.headers.get('www-authenticate')).toMatch(/insufficient_scope/)
    expect(ran).toEqual([])
  })

  it.each([...NEVER])('%s: is unknown to a client that calls it by name', async name => {
    const who = await world()
    const { env, conn } = await listed(who, { exposure: 'all' })
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }
    await mcpPost(env, conn.path, body, { Authorization: `Bearer ${conn.accessToken}` })
    expect(ran).toEqual([])
  })

  it('tells the client enough to ask its person', async () => {
    const { tools } = await listed(await world(), { exposure: 'all' })
    const hints = (name: string) => tools.find(t => t.name === name)?.annotations
    const asks = { readOnlyHint: false, destructiveHint: true }
    for (const name of ['ask_always', 'ask_when', 'ask_quiet']) {
      expect(hints(name)).toMatchObject({ ...asks, openWorldHint: false })
    }
    expect(hints('ask_sends')).toMatchObject({ ...asks, openWorldHint: true })
  })
})

describe('running it', () => {
  it('says the call is over MCP and never that anybody approved it', async () => {
    const who = await world()
    const forged = {
      approvedState: { version: 1 },
      surface: 'chat',
      thread: 'forged',
      id: undefined,
    }
    for (const name of [...OFFERED, 'plain_write']) {
      expect((await callMcpTool(db, name, { ...who, args: forged })).isError).toBe(false)
    }
    const [thread] = ran.map(r => r.call?.thread)
    expect(ran.map(r => r.call)).toEqual(
      Array.from({ length: 5 }, () => ({ surface: 'mcp', thread: expect.any(String) }))
    )
    expect(thread).not.toBe('forged')
  })

  it('says which connection it came over: one value for each, whoever and whatever calls', async () => {
    const who = await world()
    const colleague = await createTestUser(db)
    await linkUserToTenant(db, colleague.id, who.tenant, 'admin')
    const callsOver = async (as: string, times: number) => {
      const { env, conn } = await listed({ ...who, as }, { exposure: 'all' })
      const client = await mcpClient(env, conn.accessToken, { path: conn.path })
      ran.length = 0
      for (let i = 0; i < times; i++) await client.callTool({ name: 'plain_write', arguments: {} })
      await client.close()
      return ran.map(r => r.call?.thread)
    }
    const [first, second] = await callsOver(who.as, 2)
    expect(first).toEqual(expect.any(String))
    expect(second).toBe(first)
    const [other] = await callsOver(who.as, 1)
    const [theirs] = await callsOver(colleague.id, 1)
    expect(new Set([first, other, theirs]).size).toBe(3)
  })

  it('writes one audit row before it runs, naming the person, the connection and the reason', async () => {
    const who = await world()
    // As an integration's tool does, saying whom it acted as.
    state.inside = async () => activeToolAudit()?.note({ integration: 'fixture' })
    await callMcpTool(db, 'ask_always', who)
    expect(ran[0]?.rows).toBe(1)
    const found = await calledRows(who.tenant)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      actorUserId: who.as,
      domain: UNIT,
      runId: null,
      actorVia: 'mcp',
    })
    expect(found[0]?.data).toMatchObject({
      tool: 'ask_always',
      surface: 'mcp',
      approval: null,
      withoutApproval: REASON,
      integration: 'fixture',
      outcome: 'ok',
      clientId: expect.any(String),
      grantId: expect.any(String),
    })
    // A write that asks nobody anywhere is in the call log alone, as before.
    await callMcpTool(db, 'plain_write', who)
    expect(await calledRows(who.tenant)).toHaveLength(1)
    const log = await db.select().from(mcpToolCalls).where(eq(mcpToolCalls.tenantId, who.tenant))
    expect(log.map(l => l.tool).sort()).toEqual(['ask_always', 'plain_write'])
  })

  it('settles the row as an error when the tool answers one or throws', async () => {
    const who = await world()
    await callMcpTool(db, 'ask_always', { ...who, args: { id: crypto.randomUUID(), name: 'x' } })
    state.inside = async () => {
      throw new Error('broke')
    }
    expect((await callMcpTool(db, 'ask_always', who)).isError).toBe(true)
    const outcomes = (await calledRows(who.tenant)).map(r => r.data.outcome)
    expect(outcomes).toEqual(['error', 'error'])
  })

  it('does not run when the audit row cannot be written', async () => {
    const who = await world()
    // For this organisation alone: other files share the database.
    await db.execute(
      sql.raw(`create function unasked_audit_down() returns trigger language plpgsql as $$
        begin raise exception 'audit down'; end $$`)
    )
    await db.execute(
      sql.raw(`create trigger unasked_audit_down before insert on audit_events for each row
        when (new.tenant_id = '${who.tenant}') execute function unasked_audit_down()`)
    )
    try {
      expect((await callMcpTool(db, 'ask_always', who)).isError).toBe(true)
    } finally {
      await db.execute(sql.raw('drop function unasked_audit_down() cascade'))
    }
    expect(ran).toEqual([])
  })

  it('changes nothing of another organisation', async () => {
    const [who, other] = [await world(), await world()]
    const [theirs] = await db
      .insert(groupTypes)
      .values({ tenantId: other.tenant, name: 'Theirs' })
      .returning()
    const id = theirs?.id as string
    const nameNow = async () =>
      (await db.select().from(groupTypes).where(eq(groupTypes.id, id)))[0]?.name
    const args = { id, name: 'Taken' }
    expect((await callMcpTool(db, 'ask_always', { ...who, args })).json).toEqual({
      error: 'not_found',
    })
    expect(await nameNow()).toBe('Theirs')
    expect(await calledRows(other.tenant)).toEqual([])
    await callMcpTool(db, 'ask_always', { ...other, args })
    expect(await nameNow()).toBe('Taken')
  })
})

describe('what still holds it back', () => {
  const limit = (tenantId: string, key: string, maxAutonomy: 'approve' | 'suggest') =>
    db.insert(autonomyLimits).values({ tenantId, scope: 'domain', key, maxAutonomy })

  it.each(['approve', 'suggest'] as const)(
    'an organisation’s %s limit on its unit refuses every one, and says so in the record',
    async max => {
      const who = await world()
      await limit(who.tenant, UNIT, max)
      for (const name of OFFERED) {
        const answer = await callMcpTool(db, name, who)
        expect(answer).toMatchObject({ listed: true, isError: true })
        expect(answer.json).toMatchObject({ error: 'autonomy_limited' })
      }
      expect(ran).toEqual([])
      const found = await calledRows(who.tenant)
      expect(found).toHaveLength(OFFERED.length)
      for (const row of found) {
        expect(row.data).toMatchObject({ outcome: 'error', code: 'autonomy_limited' })
      }
    }
  )

  it('another unit’s limit, and another organisation’s, do not', async () => {
    const [who, other] = [await world(), await world()]
    await limit(who.tenant, 'another-unit', 'suggest')
    await limit(other.tenant, UNIT, 'suggest')
    expect((await callMcpTool(db, 'ask_quiet', who)).isError).toBe(false)
  })

  it('nobody outside staff may connect: an external role, and support', async () => {
    const contracts = buildRoleContracts({
      partner: { label: 'Partner', rank: 50, like: 'member', external: true },
    })
    const units = kit.units as unknown as { id: string }[]
    const at = units.findIndex(u => u.id === KIT_UNIT_IDS.core)
    const original = units[at] as { id: string }
    units[at] = createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, contracts))) as never
    try {
      const who = await world()
      const env = mcpTestEnv()
      await enableMcp(db, who.tenant, who.as, { exposure: 'all', connectPolicy: 'everyone' })
      for (const [role, status] of [
        ['partner', 403],
        ['support', 403],
        ['member', 200],
      ] as const) {
        const user = await createTestUser(db)
        await linkUserToTenant(db, user.id, who.tenant, role as never)
        const conn = await connectMcp(db, env, {
          tenantId: who.tenant,
          userId: user.id,
          scopes: ['mcp:read', 'mcp:write'],
        })
        const params = { name: 'ask_always', arguments: {} }
        const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params }
        const answer = await mcpPost(env, conn.path, body, {
          Authorization: `Bearer ${conn.accessToken}`,
        })
        expect([role, answer.status]).toEqual([role, status])
      }
      expect(ran).toHaveLength(1)
    } finally {
      units[at] = original
    }
  })
})

it('the settings list gives an admin the author’s reason', async () => {
  const who = await world()
  await enableMcp(db, who.tenant, who.as, { exposure: 'all' })
  const headers = sessionCookieHeader(await createTestSession(db, who.as, who.tenant))
  const res = await request('/api/mcp/tools', { headers }, { env: mcpTestEnv() })
  const { tools } = mcpToolListResponseSchema.parse(await json(res))
  const of = (name: string) => tools.find(t => t.name === name)
  expect(of('ask_always')).toMatchObject({
    withoutApproval: REASON,
    unavailableReason: null,
    exposed: true,
    readOnly: false,
    scope: 'mcp:write',
  })
  expect(of('ask_no_reason')).toMatchObject({
    withoutApproval: null,
    unavailableReason: 'approval',
  })
  expect(of('ask_reads')).toMatchObject({ unavailableReason: 'approval', exposed: false })
  expect(of('plain_write')?.withoutApproval).toBeNull()
})
