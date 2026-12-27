/**
 * Whoever has no account to use is asked to connect, never to approve: for an integration's ordinary
 * tools, its products, a declared MCP integration's and an AI tool connection's alike
 * (`src/client/connect-first.ts`). What the checks on a set of tools read is the tool as it really is.
 */
import {
  auditEvents,
  chatToolApprovals,
  conversations,
  integrationConnections,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { answerChatApproval } from '@rocketflare/kit-agents/interrupts/chat-approvals'
import { makeApprovalCard } from '@rocketflare/kit-ai/chat/internal/approval-card'
import { askChatApproval, shownDigest } from '@rocketflare/kit-ai/chat/internal/approvals'
import { toolsFor } from '@rocketflare/kit-ai/knowledge/tools'
import { autonomyLimits } from '@rocketflare/kit-ai/schema'
import {
  callNeedsApproval,
  type Tool,
  type ToolSurface,
} from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import {
  admitAgentTools,
  assessToolSet,
  tightenTools,
} from '@rocketflare/kit-ai/tool-loop/internal/governance'
import { mcpToolProfile } from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { linkUserToTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { integrationTools } from '../../src/client/tools'
import { createConnectionAs } from '../../src/connections'
import { apiKeyAuth, defineIntegration, type IntegrationClient } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import {
  addMcpServerAs,
  refreshMcpToolsAs,
  updateMcpPolicyAs,
  updateMcpToolsAs,
} from '../../src/mcp'
import { startMcpConnectionAs } from '../../src/mcp-connect'
import type { IntegrationUnit } from '../../src/registry'
import { answering, type FakeTool, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { json, toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
type Who = keyof World['people']

const auth = [
  apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
]
const cards = vi.fn(() => ({ title: 'Send it?', undo: false }) as never)

/** One tool of each kind an author writes, each calling the vendor. */
const mailTools = (_ctx: AgentToolContext, client: IntegrationClient): Tool[] => {
  const tool = (name: string, more: Partial<Tool> = {}): Tool => ({
    name,
    description: `${name} mail`,
    schema: z.object({
      n: z.number().default(1),
      url: z.string().default('https://a.example.com'),
    }),
    egress: true,
    handler: async () => {
      await client.fetch(`https://api.post.example.com/${name}`)
      return 'done'
    },
    ...more,
  })
  return [
    tool('list'),
    tool('send', { sideEffects: true, approvalCard: cards }),
    tool('move', { sideEffects: true, requiresApprovalWhen: () => true }),
    tool('file', { asksInRuns: true }),
    tool('open', { egressGuard: { urlInput: 'url', urlFrom: ['user'] } }),
    tool('publish', {
      sideEffects: true,
      requiresApproval: true,
      mcp: { withoutApproval: 'the connected app asks its own person' },
    }),
  ]
}
const native = (id: string) =>
  defineIntegration({
    id,
    title: id,
    description: 'Mail.',
    hosts: ['api.post.example.com'],
    ownership: 'user',
    auth,
    tools: mailTools,
  })
const suite = defineIntegration({
  id: 'suite',
  title: 'Suite',
  description: 'Mail and files.',
  hosts: ['api.post.example.com'],
  ownership: 'user',
  auth,
  products: {
    mail: { title: 'Mail', scopes: [], tools: mailTools },
    files: { title: 'Files', scopes: [], startsOn: false, tools: mailTools },
  },
})
const declared = (id: string) =>
  defineIntegration({
    kind: 'mcp',
    id,
    title: id,
    description: 'A vendor of the app.',
    hosts: ['mcp.acme.example.com'],
    url: MCP_URL,
    ownership: 'user',
    auth,
    tools: [{ name: 'search', reads: true }, { name: 'create' }],
  })
const ids = [1, 2, 3, 4, 5]
const integrations = [
  native('post'),
  suite,
  declared('acme'),
  ...ids.flatMap(n => [native(`post${n}`), declared(`acme${n}`)]),
]
const units = [
  ...toolUnits,
  { id: 'fixture-post', kind: 'plugin', integrations },
] as unknown as readonly IntegrationUnit[]

const REMOTE: FakeTool[] = [
  { name: 'search', description: 'Search.', annotations: { readOnlyHint: true } },
  { name: 'create', description: 'Create.', annotations: { readOnlyHint: false } },
  { name: 'purge', description: 'Purge.', annotations: { readOnlyHint: false } },
].map(t => ({ ...t, inputSchema: { type: 'object', properties: {} } }))

/** The ordinary vendor and every MCP server behind one `fetch`: `ran` is each call of a tool. */
function vendors() {
  const mcp = fakeMcpServer({ tools: REMOTE })
  const calls: string[] = []
  const fetching = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.host !== 'api.post.example.com') return mcp.fetch(input as string, init)
    calls.push(url.pathname)
    return json({})
  }) as typeof fetch
  const ran = () => calls.length + mcp.calls.filter(c => c.rpc === 'tools/call').length
  return { fetch: fetching, ran }
}
type Vendors = ReturnType<typeof vendors>

const as = (w: World, who: Who, fetching?: typeof fetch) =>
  scopeIn(w, who, [], { units, ...(fetching && { client: { fetch: fetching } }) })

function ctx(w: World, who: Who | null, on: unknown = db): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const tenantId = w.tenant.id
  const ability = who ? as(w, who).auth.ability : null
  return {
    db: on,
    cfg: cfgZ,
    env: {},
    platform: {},
    units,
    contracts: kit.contracts,
    scope: { tenantId, userId, groupIds: [], bypass: true },
    actor: userId
      ? personActor('session', { userId, tenantId, role: 'member', groupIds: [] })
      : systemActor('fixture-post'),
    features: ['integrations'],
    ...(ability && { can: (action: never, subject: never) => ability.can(action, subject) }),
    ...(userId && { requester: { userId, role: 'member', isAdmin: false, groups: [] } }),
  } as unknown as AgentToolContext
}

const enable = (w: World, id: string, policy: object = {}) =>
  updateInstallationAs(as(w, 'admin'), id, { enabled: true, policy })

async function connect(w: World, who: Who, integrationId: string) {
  const made = await createConnectionAs(as(w, who), { integrationId, owner: 'user', label: who })
  await putCredential(
    db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: made.id },
    { name: 'token', value: `token-of-${who}` }
  )
}

/** An AI tool connection each person connects for themselves, its tools listed by the admin. */
async function addRemote(w: World, v: Vendors, slug = 'tracker') {
  const { id } = await addMcpServerAs(answering(as(w, 'admin')), {
    slug,
    title: 'Tracker',
    url: MCP_URL,
    auth: { kind: 'none' },
    ownership: 'both',
  })
  await refreshMcpToolsAs(as(w, 'admin', v.fetch), id)
  return id
}
const connectRemote = (w: World, v: Vendors, who: Who, id: string) =>
  startMcpConnectionAs(as(w, who, v.fetch), id, { owner: 'user' })

/** What `surface` is handed, through the kit's own list and every check it makes. */
async function on(w: World, surface: ToolSurface, who: Who | null, v: Vendors) {
  const contributes = {
    id: 'fixture-tools',
    kind: 'plugin',
    tools: (c: AgentToolContext) => integrationTools(c, { fetch: v.fetch }),
  }
  return toolsFor(surface, { ...ctx(w, who), units: [...units, contributes] as never })
}
const byName = (tools: Tool[], name: string) => {
  const found = tools.find(t => t.name === name)
  if (!found) throw new Error(`${name} was not offered`)
  return found
}
const names = (tools: Tool[], prefix: string) =>
  tools.map(t => t.name).filter(n => n.startsWith(`${prefix}_`))
async function call(tool: Tool, surface: ToolSurface = 'chat') {
  return String(await tool.handler?.({ n: 1 }, { toolCallId: crypto.randomUUID(), surface }))
}
const refusal = async (tool: Tool, surface: ToolSurface = 'chat') =>
  JSON.parse(await call(tool, surface)) as { error: string; hint: string }

/** Nobody is asked, no card can be worked out, and the call shows Connect. */
async function expectConnect(tool: Tool, surface: ToolSurface = 'chat') {
  expect(callNeedsApproval(tool, { n: 1 }), tool.name).toBe(false)
  expect(tool.approvalCard, tool.name).toBeUndefined()
  const answer = await call(tool, surface)
  expect(JSON.parse(answer), tool.name).toMatchObject({ error: 'not_connected' })
  expect(tool.cards?.(answer, {}), tool.name).toHaveLength(1)
}

/** Each kind: how it is set up, how a person connects, and its tools that ask with an account. */
const KINDS = [
  {
    kind: 'an ordinary tool',
    prefix: 'post',
    asks: ['post_send', 'post_move'],
    setUp: async (w: World, _v: Vendors) => {
      await enable(w, 'post')
      return (who: Who, at = w) => connect(at, who, 'post')
    },
  },
  {
    kind: 'a tool of a product',
    prefix: 'suite',
    asks: ['suite_mail_send', 'suite_mail_move'],
    setUp: async (w: World, _v: Vendors) => {
      await enable(w, 'suite')
      return (who: Who, at = w) => connect(at, who, 'suite')
    },
  },
  {
    kind: 'a tool of a declared MCP integration',
    prefix: 'acme',
    asks: ['acme_create'],
    setUp: async (w: World, _v: Vendors) => {
      await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
      await enable(w, 'acme')
      return (who: Who, at = w) => connect(at, who, 'acme')
    },
  },
  {
    kind: 'a tool of an AI tool connection',
    prefix: 'tracker',
    asks: ['tracker_create'],
    setUp: async (w: World, v: Vendors) => {
      await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
      const id = await addRemote(w, v)
      return (who: Who, at = w) => connectRemote(at, v, who, id)
    },
  },
]

describe.each(KINDS)('$kind, for a person with no account', ({ prefix, asks, setUp }) => {
  it('asks them to connect in chat and in a run, whatever the tool does, and calls nothing', async () => {
    const w = await world(db)
    const v = vendors()
    await setUp(w, v)
    cards.mockClear()
    for (const surface of ['chat', 'agents'] as const) {
      const tools = await on(w, surface, 'member', v)
      const offered = names(tools, prefix)
      expect(offered).toEqual(expect.arrayContaining(asks))
      for (const name of offered) await expectConnect(byName(tools, name), surface)
    }
    expect(cards).not.toHaveBeenCalled()
    expect(v.ran()).toBe(0)
  })

  it('runs nothing they were not asked about once they connect, and asks from the next message', async () => {
    const w = await world(db)
    const v = vendors()
    const join = await setUp(w, v)
    const before = await on(w, 'chat', 'member', v)
    await join('member')
    for (const name of names(before, prefix)) {
      expect((await refusal(byName(before, name))).hint, name).toContain('nothing was done')
    }
    expect(v.ran()).toBe(0)
    const after = await on(w, 'chat', 'member', v)
    for (const name of asks) {
      expect(callNeedsApproval(byName(after, name), { n: 1 }), name).toBe(true)
    }
    await call(byName(after, asks[0] as string))
    expect(v.ran()).toBe(1)
  })

  it('is their own state: neither a colleague’s account nor another organisation’s counts', async () => {
    const w = await world(db)
    const other = await world(db)
    const v = vendors()
    const join = await setUp(w, v)
    const joinOther = await setUp(other, v)
    await join('member')
    const name = asks[0] as string
    expect(callNeedsApproval(byName(await on(w, 'chat', 'member', v), name), { n: 1 })).toBe(true)
    await expectConnect(byName(await on(w, 'chat', 'member2', v), name))
    await expectConnect(byName(await on(other, 'chat', 'member', v), name))
    // Nor their own in another organisation they belong to.
    const { member2 } = w.people
    await linkUserToTenant(db, member2.id, other.tenant.id, 'member')
    const there = { ...other, people: { ...other.people, member2 } }
    await joinOther('member2', there)
    expect(callNeedsApproval(byName(await on(there, 'chat', 'member2', v), name), { n: 1 })).toBe(
      true
    )
    await expectConnect(byName(await on(w, 'chat', 'member2', v), name))
    expect(v.ran()).toBe(0)
  })

  it('and once theirs needs reconnecting; work nobody asked for keeps the tool as it is', async () => {
    const w = await world(db)
    const v = vendors()
    const join = await setUp(w, v)
    await join('member')
    await db
      .update(integrationConnections)
      .set({ state: 'needs_reconnect' })
      .where(eq(integrationConnections.tenantId, w.tenant.id))
    const name = asks[0] as string
    await expectConnect(byName(await on(w, 'chat', 'member', v), name))
    const nobody = byName(await on(w, 'agents', null, v), name)
    expect(callNeedsApproval(nobody, { n: 1 })).toBe(true)
    expect((await refusal(nobody, 'agents')).error).toBe('not_connected')
    expect(v.ran()).toBe(0)
  })
})

describe('what is not offered stays that way with nobody connected', () => {
  it('a tool turned Off, and those of a product that is off', async () => {
    const w = await world(db)
    const v = vendors()
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    await enable(w, 'post', { tools: { send: { approval: 'off' } } })
    await enable(w, 'suite')
    const id = await addRemote(w, v)
    await updateMcpToolsAs(as(w, 'admin'), id, { tools: [{ name: 'purge', approval: 'off' }] })
    const tools = await on(w, 'chat', 'member', v)
    expect(names(tools, 'post')).not.toContain('post_send')
    expect(names(tools, 'post')).toContain('post_move')
    expect(names(tools, 'suite_files')).toEqual([])
    expect(names(tools, 'suite_mail')).toContain('suite_mail_send')
    expect(names(tools, 'tracker')).toEqual(['tracker_search', 'tracker_create'])
  })
})

describe('an approval asked for while they had an account', () => {
  it('says to connect once that account is gone: no card is worked out and nothing is sent', async () => {
    const w = await world(db)
    const v = vendors()
    await enable(w, 'post')
    await connect(w, 'member', 'post')
    const tool = byName(await on(w, 'chat', 'member', v), 'post_send')
    const tenantId = w.tenant.id
    const [conversation] = await db
      .insert(conversations)
      .values({ tenantId, userId: w.people.member.id, provider: 'anthropic', model: 'm' })
      .returning()
    if (!conversation) throw new Error('no conversation')
    const input = { n: 1, url: 'https://a.example.com' }
    const card = await makeApprovalCard(tool, input)
    expect(card).not.toBeNull()
    const asked = await askChatApproval(db as never, {
      tenantId,
      conversationId: conversation.id,
      requestedByUserId: w.people.member.id,
      tool,
      unit: 'fixture-post',
      toolCallId: 'call-1',
      input,
      card,
      ttlSeconds: 600,
    })
    await db
      .update(integrationConnections)
      .set({ state: 'needs_reconnect' })
      .where(eq(integrationConnections.tenantId, tenantId))
    cards.mockClear()
    await answerChatApproval(
      {
        db: db as never,
        tenantId,
        auth: as(w, 'member').auth,
        cfg: {},
        logger: { info: () => {}, warn: () => {}, error: () => {} } as never,
        tracer: noopTracer,
        buildTools: () => on(w, 'chat', 'member', v),
      },
      conversation.id,
      asked.id,
      { status: 'resolved', cardDigest: (await shownDigest(asked)) ?? undefined }
    )
    const [row] = await db
      .select()
      .from(chatToolApprovals)
      .where(eq(chatToolApprovals.id, asked.id))
    expect(JSON.stringify(row)).toContain('not_connected')
    expect(cards).not.toHaveBeenCalled()
    expect(v.ran()).toBe(0)
    // The record says what the tool does, not what stood in for it.
    const [called] = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, 'tool.called')))
    expect(called?.data).toMatchObject({ tool: 'post_send', egress: true, sideEffects: true })
  })
})

describe('what judges a tool still reads what it really does', () => {
  const limit = (w: World, maxAutonomy: 'suggest' | 'approve') =>
    db
      .insert(autonomyLimits)
      .values({ tenantId: w.tenant.id, scope: 'domain', key: 'fixture-tools', maxAutonomy })
  const logger = { warn: () => {}, error: () => {} }

  it('an organisation’s limit refuses in chat what it would refuse with an account', async () => {
    const w = await world(db)
    const v = vendors()
    await enable(w, 'post')
    await limit(w, 'approve')
    const tools = await on(w, 'chat', 'member', v)
    // It asks every time, which meets the limit; the other asks only sometimes, which does not.
    await expectConnect(byName(tools, 'post_send'))
    expect((await refusal(byName(tools, 'post_move'))).error).toBe('autonomy_limited')
  })

  it('a run is held to its limit by the real tools, and nobody is asked under it', async () => {
    const w = await world(db)
    const v = vendors()
    await enable(w, 'post')
    const tools = (await on(w, 'agents', 'member', v)).filter(t => t.name.startsWith('post_'))
    const meta = { key: 'fixture' }
    expect(() => admitAgentTools(meta, tools, logger, 'suggest')).toThrow(/post_send/)
    expect(admitAgentTools(meta, tools, logger, 'approve').tier).toBe('approve')
    const { answered } = admitAgentTools(meta, tools, logger).trifecta
    expect(answered).toContain('post_move')
    // The inventory judges the same list by itself.
    expect(assessToolSet(tools)).toMatchObject({ tier: 'act' })
    expect(assessToolSet(tools).trifecta.answered).toEqual(answered)
    // It asks in a run, so a person answers for it and nobody else has to.
    expect(answered).not.toContain('post_file')
    for (const tool of tightenTools(tools, 'approve')) await expectConnect(tool, 'agents')
  })

  it('the app’s /mcp lists what it would with an account, and says the same of each', async () => {
    const w = await world(db)
    const v = vendors()
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    await enable(w, 'post')
    await addRemote(w, v)
    const listed = async () =>
      (await on(w, 'mcp', 'member', v))
        .filter(t => /^(post|tracker)_/.test(t.name))
        .map(t => [t.name, mcpToolProfile(t)])
    const without = await listed()
    // A URL cannot be traced there, account or none, so its source rule refuses it.
    await expect(
      call(byName(await on(w, 'mcp', 'member', v), 'post_open'), 'mcp')
    ).rejects.toMatchObject({ code: 'egress_refused' })
    await expectConnect(byName(await on(w, 'mcp', 'member', v), 'post_publish'), 'mcp')
    await connect(w, 'member', 'post')
    expect(without).toEqual(await listed())
    expect(without.map(([name]) => name)).toEqual([
      'post_list',
      'post_file',
      'post_open',
      'post_publish',
    ])
  })
})

describe('what a chat turn reads', () => {
  /** The queries building the list makes, with `n` integrations of each kind. */
  async function reads(n: number, connected: boolean): Promise<number> {
    const w = await world(db)
    const v = vendors()
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    for (const i of ids.slice(0, n)) {
      await enable(w, `post${i}`)
      await enable(w, `acme${i}`)
      const id = await addRemote(w, v, `tracker${i}`)
      if (!connected) continue
      await connect(w, 'member', `post${i}`)
      await connect(w, 'member', `acme${i}`)
      await connectRemote(w, v, 'member', id)
    }
    // The servers' lists are kept from here on.
    await integrationTools(ctx(w, 'member'), { fetch: v.fetch })
    let count = 0
    const counted = new Proxy(db as object, {
      get(target, key) {
        if (key === 'select' || key === 'execute') count++
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const tools = await integrationTools(ctx(w, 'member', counted), { fetch: v.fetch })
    expect(tools.length).toBeGreaterThanOrEqual(n * 8)
    return count
  }

  it('does not grow with the integrations it has', async () => {
    for (const connected of [true, false]) {
      const one = await reads(1, connected)
      expect(await reads(5, connected)).toBe(one)
      expect(one).toBeLessThanOrEqual(9)
    }
  })
})
