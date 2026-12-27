/**
 * One declared integration over several MCP servers (`servers`, `src/mcp-servers.ts`): one sign-in,
 * a product an admin turns on or off, and an account that may permit some and not others. In-process
 * fakes, one per product, behind one `fetch`.
 */
import { auditEvents, integrationConnections, integrationInstallations } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { readToolEgress } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { offeredOn } from '@rocketflare/kit-ai/tool-loop/internal/surfaces'
import { type PersonActor, personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { linkUserToTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { finishCallback } from '../../src/callback'
import { contextIntegrations } from '../../src/client/context'
import { integrationTools } from '../../src/client/tools'
import { startConnectAs } from '../../src/connect'
import type { IntegrationsScope } from '../../src/connections'
import { recentTotals } from '../../src/counters'
import { defineIntegration, noAuth, oauth2Auth } from '../../src/define'
import { homeConnections } from '../../src/home-connections'
import { integrationOverviewAs, updateInstallationAs } from '../../src/installations'
import { testConnectionAs } from '../../src/management'
import { updateMcpPolicyAs } from '../../src/mcp'
import { alwaysAllowOwnTool, updateMyDeclaredToolsAs } from '../../src/mcp-personal'
import type { IntegrationUnit } from '../../src/registry'
import { type FakeTool, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { json, toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
type Who = keyof World['people']

const REDIRECT = 'https://app.example.com/api/integrations/callback'
const HOSTS = { calendar: 'calendar.suite.example.com', files: 'files.suite.example.com' }

const suite = defineIntegration({
  kind: 'mcp',
  id: 'suite',
  title: 'Suite',
  description: 'Calendar and files of the suite.',
  hosts: [...Object.values(HOSTS), 'login.suite.example.com'],
  ownership: 'user',
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.suite.example.com/authorize',
      tokenUrl: 'https://login.suite.example.com/token',
      scopes: ['openid'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    }),
  ],
  // The fake's id_token is JSON: what is in it is the vendor's business, not the kit's.
  account: ({ idToken }) => JSON.parse(idToken) as { id: string; label: string; domain?: string },
  servers: {
    calendar: {
      title: 'Calendar',
      url: `https://${HOSTS.calendar}/mcp`,
      scopes: ['calendar.all'],
      permissions: ['Read and change calendars'],
      tools: [
        { name: 'list', reads: true },
        {
          name: 'create',
          approval: 'never',
          surfaces: ['chat', 'agents', 'mcp'],
          alwaysAllowWarning: 'It invites people.',
        },
      ],
    },
    files: {
      title: 'Files',
      url: `https://${HOSTS.files}/mcp`,
      scopes: ['files.read'],
      tools: [{ name: 'list' }],
      startsOn: false,
    },
  },
})

const units = [
  ...toolUnits,
  { id: 'fixture-suite', kind: 'plugin', integrations: [suite] },
] as unknown as readonly IntegrationUnit[]

const tool = (name: string, description: string, read = true): FakeTool => ({
  name,
  description,
  inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
  annotations: { readOnlyHint: read },
})

const ACME = { id: 'a-1', label: 'ada@acme.com', domain: 'acme.com' }

/** Both products and the sign-in behind one `fetch`; `grants` and `account` may change between calls. */
function fakeSuite({ listReads = true } = {}) {
  const calendar = fakeMcpServer({
    tools: [tool('list', 'List events', listReads), tool('create', 'Create an event', false)],
  })
  const files = fakeMcpServer({ tools: [tool('list', 'List files')] })
  const state = {
    scope: 'openid calendar.all files.read' as string | undefined,
    account: ACME as object | null,
    down: null as 'calendar' | 'files' | null,
    refuses: [] as ('calendar' | 'files')[],
  }
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.pathname === '/token') {
      return json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 3600,
        ...(state.scope !== undefined && { scope: state.scope }),
        ...(state.account && { id_token: JSON.stringify(state.account) }),
      })
    }
    const product = url.host === HOSTS.calendar ? 'calendar' : 'files'
    if (state.down === product) return new Response('no', { status: 500 })
    if (state.refuses.includes(product)) return new Response('no', { status: 401 })
    return (product === 'calendar' ? calendar : files).fetch(MCP_URL, init)
  }) as typeof fetch
  return { fetch: fetchImpl, calendar, files, state }
}
type Suite = ReturnType<typeof fakeSuite>

const as = (w: World, who: Who, fake?: Suite): IntegrationsScope =>
  scopeIn(w, who, [], { units, ...(fake ? { client: { fetch: fake.fetch } } : {}) })

const setUp = async (w: World, policy: object = {}) => {
  await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
  await updateInstallationAs(as(w, 'admin'), 'suite', { enabled: true, policy })
}

/** `who` signs in: the scopes asked for, and where the callback sent the browser. */
async function connect(w: World, fake: Suite, who: Who = 'member') {
  const { url } = await startConnectAs(as(w, who, fake), {
    integrationId: 'suite',
    owner: 'user',
    flow: 'auth_code',
    redirectUri: REDIRECT,
    ...(await mine(w, who).then(row => (row ? { reconnectId: row.id } : {}))),
  })
  const asked = new URL(url).searchParams
  const to = await finishCallback(
    as(w, who, fake),
    { state: asked.get('state') as string, code: 'c' },
    cfgZ as never
  )
  return { asked: asked.get('scope')?.split(' '), to }
}

const mine = async (w: World, who: Who = 'member') =>
  (
    await db
      .select()
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, w.tenant.id),
          eq(integrationConnections.ownerUserId, w.people[who].id)
        )
      )
  )[0]

function ctx(w: World, who: Who): AgentToolContext {
  const userId = w.people[who].id
  return {
    db: db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: units as never,
    contracts: kit.contracts,
    scope: { tenantId: w.tenant.id, userId, groupIds: [], bypass: true },
    actor: personActor('session', { userId, tenantId: w.tenant.id, role: 'member', groupIds: [] }),
    features: ['integrations'],
    can: (action: string, subject: unknown) =>
      as(w, who).auth.ability.can(action as never, subject as never),
    requester: { userId, role: 'member', isAdmin: false, groups: [] },
  } as AgentToolContext
}

const offered = async (w: World, fake: Suite, who: Who = 'member') =>
  (await integrationTools(ctx(w, who), { fetch: fake.fetch })).filter(t =>
    t.name.startsWith('suite_')
  )
const byName = (tools: Tool[], name: string) => tools.find(t => t.name === name) as Tool
const names = (tools: Tool[]) => tools.map(t => t.name)
const call = async (tools: Tool[], name: string) => {
  const found = tools.find(t => t.name === name) as Tool
  return String(await found.handler?.({ q: 'x' }, { toolCallId: 'c1' }))
}
const code = (w: World, fake: Suite, who: Who, target: string) =>
  contextIntegrations(
    {
      env: { db: db as never, cfg: cfgZ, units, fetch: fake.fetch },
      who: { actor: ctx(w, who).actor, requesterUserId: w.people[who].id },
      features: async () => ['integrations'],
    },
    w.tenant.id
  ).mcp(target)
const item = async (w: World, who: Who) => {
  const found = (await integrationOverviewAs(as(w, who))).items.find(
    i => i.integration.id === 'suite'
  )
  if (!found) throw new Error('not listed')
  return found
}

describe('one sign-in for several MCP servers', () => {
  it('asks only for the products that are on, and offers their tools under the product', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    const { asked, to } = await connect(w, fake)
    expect(to).toContain('connected=suite')
    expect(asked).toEqual(['openid', 'calendar.all'])
    const tools = await offered(w, fake)
    expect(names(tools)).toEqual(['suite_calendar_list', 'suite_calendar_create'])
    expect(await call(tools, 'suite_calendar_create')).toContain('"q":"x"')
    expect(fake.files.calls).toHaveLength(0)
    const body = JSON.parse(fake.calendar.calls.at(-1)?.body ?? '{}')
    expect(body.params.name).toBe('create')
  })

  it('offers nobody a tool while the organisation has AI tool connections off, and says so', async () => {
    const [w, other] = [await world(db), await world(db)]
    const fake = fakeSuite()
    for (const each of [w, other]) {
      await setUp(each)
      await connect(each, fake)
    }
    // Another organisation's setting is its own.
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'off' })
    expect(await offered(w, fake)).toEqual([])
    expect((await item(w, 'admin')).declaredTools?.policy).toBe('off')
    expect(await offered(other, fake)).toHaveLength(2)
    expect((await item(other, 'admin')).declaredTools?.policy).toBe('any')
    await expect(updateMcpPolicyAs(as(w, 'member'), { mcpServers: 'any' })).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(await offered(w, fake)).toEqual([])
    // Turning it back on is all it takes: the connection was there all along.
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    expect(await offered(w, fake)).toHaveLength(2)
  })

  it('lists the tools the code names, and lets an admin set up, before anyone connects', async () => {
    const w = await world(db)
    await setUp(w, { servers: { files: true }, tools: { 'files.list': { approval: 'ask' } } })
    const seen = await item(w, 'admin')
    expect(seen.declaredTools?.tools.map(t => [t.name, t.approval])).toEqual([
      ['calendar.list', 'allow'],
      ['calendar.create', 'allow'],
      ['files.list', 'ask'],
    ])
    expect(seen.products?.map(p => [p.key, p.on])).toEqual([
      ['calendar', true],
      ['files', true],
    ])
    const tools = await offered(w, fakeSuite())
    expect(names(tools)).toHaveLength(3)
    expect(JSON.parse(await call(tools, 'suite_files_list'))).toMatchObject({
      error: 'not_connected',
    })
  })

  it('a person who connected their account chooses for its tools, except one an admin turned off', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, {
      servers: { files: true },
      tools: { 'calendar.create': { approval: 'ask' }, 'files.list': { approval: 'off' } },
    })
    const choose = (tools: object[], who: Who = 'member') =>
      updateMyDeclaredToolsAs(as(w, who), 'suite', { tools } as never)
    const create = async (who: Who = 'member') => {
      const tool = (await offered(w, fake, who)).find(t => t.name === 'suite_calendar_create')
      return tool ? Boolean(tool.requiresApproval) : 'not offered'
    }
    // Nothing to see or choose before.
    expect((await item(w, 'member')).declaredTools).toBeUndefined()
    await expect(choose([{ name: 'calendar.create', approval: 'off' }])).rejects.toMatchObject({
      statusCode: 404,
    })
    await connect(w, fake)
    expect(await create()).toBe(true)

    await choose([{ name: 'calendar.create', approval: 'allow' }])
    const shown = (await item(w, 'member')).declaredTools?.tools
    expect(shown?.find(t => t.name === 'calendar.create')).toMatchObject({
      approval: 'ask',
      mine: 'allow',
    })
    const tools = await offered(w, fake)
    expect(tools.find(t => t.name === 'suite_calendar_create')?.ownChoice).toEqual({
      integrationId: 'suite',
      mcpServerId: null,
      toolName: 'calendar.create',
      warning: 'It invites people.',
    })
    expect(await create()).toBe(false)
    expect(await call(tools, 'suite_calendar_create')).toContain('"q":"x"')
    // For nobody else.
    await connect(w, fake, 'admin')
    expect(await create('admin')).toBe(true)
    // Read again at each call: one built to run no longer does once they choose otherwise.
    await choose([{ name: 'calendar.create', approval: 'off' }])
    expect(await call(tools, 'suite_calendar_create')).toContain('mcp_tool_unavailable')
    expect(await create()).toBe('not offered')
    await choose([{ name: 'calendar.create', approval: null }])
    expect(await create()).toBe(true)

    await expect(choose([{ name: 'files.list', approval: 'allow' }])).rejects.toMatchObject({
      statusCode: 400,
      code: 'looser_than_organisation',
    })
    await expect(choose([{ name: 'nope', approval: 'ask' }])).rejects.toMatchObject({
      statusCode: 400,
      code: 'unknown_tool',
    })
    // And what they chose does not outlast an admin's Off, or a setting that every tool asks.
    await choose([{ name: 'calendar.create', approval: 'allow' }])
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'trusted_only' })
    expect(await create()).toBe(true)
    await setUp(w, { tools: { 'calendar.create': { approval: 'off' } } })
    expect(await create()).toBe('not offered')
  })

  it('keeps Always allow from an approval as that person’s choice, where their role lets them change it', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, { tools: { 'calendar.create': { approval: 'ask' } } })
    await connect(w, fake)
    const own = { integrationId: 'suite', mcpServerId: null, toolName: 'calendar.create' }
    const { auth } = as(w, 'member')
    const person = {
      db: as(w, 'member').db,
      tenantId: w.tenant.id,
      userId: auth.user.id,
      actor: auth.actor as PersonActor,
    }
    const choice = async () =>
      (await item(w, 'member')).declaredTools?.tools.find(t => t.name === 'calendar.create')?.mine
    await expect(alwaysAllowOwnTool({ ...person, can: () => false }, own)).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(await choice()).toBeNull()
    // Asked of the connection itself: a colleague's ability, which may change only their own, says no.
    const { ability } = as(w, 'member2').auth
    await expect(
      alwaysAllowOwnTool({ ...person, can: (a, s) => ability.can(a, s) }, own)
    ).rejects.toMatchObject({ statusCode: 403 })
    await alwaysAllowOwnTool({ ...person, can: (a, s) => auth.ability.can(a, s) }, own)
    expect(await choice()).toBe('allow')
  })

  it('shows what the code says a tool does until the server is asked, then the server’s word', async () => {
    const w = await world(db)
    await setUp(w)
    const shown = async () => {
      const { items } = await integrationOverviewAs(as(w, 'admin'))
      const found = items.find(i => i.integration.id === 'suite')?.declaredTools?.tools ?? []
      return Object.fromEntries(found.map(t => [t.name, `${t.effectiveSideEffects} ${t.approval}`]))
    }
    expect(await shown()).toMatchObject({
      'calendar.list': 'read allow',
      'calendar.create': 'write allow',
    })
    // The server says otherwise of `list`: its word is what is shown, and what runs.
    const fake = fakeSuite({ listReads: false })
    await connect(w, fake)
    const tools = await offered(w, fake)
    expect(await shown()).toMatchObject({
      'calendar.list': 'write ask',
    })
    // What runs is the server's word too: an approval, not a call.
    expect(tools.find(t => t.name === 'suite_calendar_list')?.requiresApproval).toBe(true)
  })

  it('keeps every product’s list when two arrive together', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, { servers: { files: true } })
    await connect(w, fake)
    await offered(w, fake)
    const [row] = await db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, w.tenant.id),
          eq(integrationInstallations.integrationId, 'suite')
        )
      )
    expect(row?.mcpTools).toMatchObject({ servers: { calendar: {}, files: {} } })
  })

  it('stops a product’s tools at once when an admin turns it off, those already offered too', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    await connect(w, fake)
    const before = await offered(w, fake)
    await updateInstallationAs(as(w, 'admin'), 'suite', {
      policy: { servers: { calendar: false } },
    })
    fake.calendar.calls.length = 0
    expect(JSON.parse(await call(before, 'suite_calendar_list')).error).toBeDefined()
    expect(await offered(w, fake)).toEqual([])
    await expect(code(w, fake, 'member', 'suite/calendar').callTool('list')).rejects.toMatchObject({
      code: 'not_connected',
    })
    expect(fake.calendar.calls).toHaveLength(0)
  })

  it('works for what the person permitted, and says which product to reconnect for', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    fake.state.scope = 'openid calendar.all'
    await connect(w, fake)
    await updateInstallationAs(as(w, 'admin'), 'suite', { policy: { servers: { files: true } } })
    const tools = await offered(w, fake)
    expect(await call(tools, 'suite_calendar_list')).toContain('"q":"x"')
    const refused = JSON.parse(await call(tools, 'suite_files_list'))
    expect(refused).toMatchObject({ error: 'not_connected' })
    expect(refused.hint).toContain('Suite Files')
    expect(fake.files.calls).toHaveLength(0)
    expect((await item(w, 'member')).myConnections[0]?.needsPermission).toEqual(['Files'])
    // Health is of what they permitted.
    const row = await mine(w)
    expect((await testConnectionAs(as(w, 'member', fake), row?.id as string)).state).toBe('healthy')

    fake.state.scope = 'openid calendar.all files.read'
    expect((await connect(w, fake)).asked).toEqual(['openid', 'calendar.all', 'files.read'])
    expect(await call(await offered(w, fake), 'suite_files_list')).toContain('"q":"x"')
    expect((await item(w, 'member')).myConnections[0]?.needsPermission).toBeUndefined()
  })

  it('takes a vendor that names no scope to have granted what was asked', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    fake.state.scope = undefined
    await connect(w, fake)
    expect((await mine(w))?.scopes).toEqual(['calendar.all'])
  })

  it('keeps the rest working when one product fails, and reconnects only when all refuse', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, { servers: { files: true } })
    await connect(w, fake)
    const id = (await mine(w))?.id as string
    fake.state.down = 'files'
    const tools = await offered(w, fake)
    expect(await call(tools, 'suite_calendar_list')).toContain('"q":"x"')
    // Its failures are its own: they do not count against the sign-in the calendar works with.
    for (let i = 0; i < 6; i++) await offered(w, fake)
    expect((await recentTotals(db as never, (await mine(w)) as never, new Date())).errors).toBe(0)
    await testConnectionAs(as(w, 'member', fake), id)
    expect(await mine(w)).toMatchObject({
      state: 'error',
      lastProblem: { message: 'Suite Files did not answer. Try again in a moment.' },
    })
    fake.state.down = null
    fake.state.refuses = ['files']
    await testConnectionAs(as(w, 'member', fake), id)
    expect((await mine(w))?.state).toBe('error')
    fake.state.refuses = ['files', 'calendar']
    await testConnectionAs(as(w, 'member', fake), id)
    expect((await mine(w))?.state).toBe('needs_reconnect')
  })

  it('carries the warning written for a tool to the list and to an approval’s own choice', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    await connect(w, fake)
    const tools = await offered(w, fake)
    expect(byName(tools, 'suite_calendar_create').ownChoice?.warning).toBe('It invites people.')
    expect(byName(tools, 'suite_calendar_list').ownChoice?.warning).toBeUndefined()
    const { items } = await integrationOverviewAs(as(w, 'member'))
    const listed = items.find(i => i.integration.id === 'suite')?.declaredTools?.tools
    expect(listed?.filter(t => t.warning)).toMatchObject([
      { name: 'calendar.create', warning: 'It invites people.' },
    ])
  })

  it('is reached from code by product, on one row naming it', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    await connect(w, fake)
    await code(w, fake, 'member', 'suite/calendar').callTool('create', { q: 'y' })
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, w.tenant.id), eq(auditEvents.type, 'tool.called')))
    expect(rows.map(r => r.data)).toMatchObject([
      { tool: 'suite_calendar_create', mcpServer: 'suite/calendar', mcpTool: 'create' },
    ])
    for (const target of ['suite', 'suite/nothing']) {
      await expect(code(w, fake, 'member', target).listTools()).rejects.toMatchObject({
        code: 'mcp_not_allowed',
      })
    }
  })
})

describe('whoever has no account to use is asked to connect, not to approve', () => {
  const ASKING = { servers: { files: true }, tools: { 'calendar.create': { approval: 'ask' } } }
  /** How many calls of a tool reached either product. */
  const ran = (fake: Suite) =>
    [...fake.calendar.calls, ...fake.files.calls].filter(c => c.rpc === 'tools/call').length

  it('for a read the code marks, one it does not, and a change, before anyone has connected', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, ASKING)
    const tools = await offered(w, fake)
    expect(names(tools)).toEqual([
      'suite_calendar_list',
      'suite_calendar_create',
      'suite_files_list',
    ])
    for (const tool of tools) {
      expect(tool.requiresApproval, tool.name).toBe(false)
      const answer = await call(tools, tool.name)
      expect(JSON.parse(answer), tool.name).toMatchObject({ error: 'not_connected' })
      expect(tool.cards?.(answer, {}), tool.name).toHaveLength(1)
    }
  })

  it('and one that turns out to change things never runs unasked, the first call after connecting included', async () => {
    const w = await world(db)
    const fake = fakeSuite({ listReads: false })
    await setUp(w, ASKING)
    const before = await offered(w, fake)
    await connect(w, fake)
    // Offered while there was no account: nobody was asked, so nothing is sent, listed since or not.
    for (const name of ['suite_calendar_list', 'suite_calendar_create', 'suite_files_list']) {
      expect(await call(before, name), name).toContain('nothing was done')
    }
    const after = await offered(w, fake)
    for (const name of ['suite_calendar_list', 'suite_calendar_create', 'suite_files_list']) {
      expect(await call(before, name), name).toContain('nothing was done')
    }
    expect(ran(fake)).toBe(0)
    expect(byName(after, 'suite_calendar_list').requiresApproval).toBe(true)
    expect(byName(after, 'suite_calendar_create').requiresApproval).toBe(true)
    expect(byName(after, 'suite_files_list').requiresApproval).toBe(false)
  })

  it('asks first while a server that has just been connected cannot say what its tools do', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    await connect(w, fake)
    fake.state.down = 'calendar'
    expect(byName(await offered(w, fake), 'suite_calendar_list').requiresApproval).toBe(true)
  })

  it('for a colleague and another organisation, whatever somebody else connected and listed', async () => {
    const w = await world(db)
    const other = await world(db)
    const fake = fakeSuite()
    await setUp(w, ASKING)
    await setUp(other, ASKING)
    await connect(w, fake)
    expect(byName(await offered(w, fake), 'suite_calendar_create').requiresApproval).toBe(true)
    for (const [where, who] of [
      [w, 'member2'],
      [w, 'admin'],
      [other, 'member'],
    ] as const) {
      const tools = await offered(where, fake, who)
      expect(byName(tools, 'suite_calendar_create').requiresApproval).toBe(false)
      expect(JSON.parse(await call(tools, 'suite_calendar_create')).error).toBe('not_connected')
    }
    expect(ran(fake)).toBe(0)
  })

  it('for a product the account did not permit, and once the vendor refuses the sign-in', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, { ...ASKING, servers: { files: false } })
    fake.state.scope = 'openid calendar.all'
    await connect(w, fake)
    await updateInstallationAs(as(w, 'admin'), 'suite', {
      policy: { servers: { files: true }, tools: { 'files.list': { approval: 'ask' } } },
    })
    const some = await offered(w, fake)
    expect(byName(some, 'suite_calendar_create').requiresApproval).toBe(true)
    expect(byName(some, 'suite_files_list').requiresApproval).toBe(false)
    expect(JSON.parse(await call(some, 'suite_files_list')).hint).toContain('Suite Files')

    await db
      .update(integrationConnections)
      .set({ state: 'needs_reconnect' })
      .where(eq(integrationConnections.id, (await mine(w))?.id as string))
    const refused = await offered(w, fake)
    expect(byName(refused, 'suite_calendar_create').requiresApproval).toBe(false)
    expect(JSON.parse(await call(refused, 'suite_calendar_create')).error).toBe('not_connected')
  })

  it('at once when the vendor refuses the sign-in as its tools are listed', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, ASKING)
    await connect(w, fake)
    fake.state.refuses = ['calendar', 'files']
    const tools = await offered(w, fake)
    expect(byName(tools, 'suite_calendar_create').requiresApproval).toBe(false)
    expect(JSON.parse(await call(tools, 'suite_calendar_create')).error).toBe('not_connected')
  })

  it('and the inventory still says what the tool does, and no other app is offered it', async () => {
    const w = await world(db)
    await setUp(w, ASKING)
    const tools = async () => await offered(w, fakeSuite())
    expect(offeredOn(byName(await tools(), 'suite_calendar_create'), 'mcp')).toBe(false)
    const report = await readToolEgress([{ kind: 'core', id: 'core', tools }], ctx(w, 'member'))
    expect(report.tools.find(t => t.tool === 'suite_calendar_create')).toMatchObject({
      egress: true,
      requiresApproval: true,
    })
  })
})

describe('only accounts the organisation allows', () => {
  it('names the account from the id_token, and never keeps the token', async () => {
    const w = await world(db)
    await setUp(w)
    await connect(w, fakeSuite())
    const row = await mine(w)
    expect(row).toMatchObject({
      label: 'ada@acme.com',
      externalAccountId: 'a-1',
      accountDomain: 'acme.com',
    })
  })

  it('refuses another domain, a personal account and one with no name, and stores nothing', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w, { allowedDomains: ['acme.com'] })
    // The address says acme.com, the vendor does not: only the vendor's word counts.
    for (const account of [{ ...ACME, domain: 'other.com' }, { label: 'x@acme.com' }, null]) {
      fake.state.account = account
      expect((await connect(w, fake)).to).toContain('integration_error=account_not_allowed')
      expect(await mine(w)).toBeUndefined()
    }
    fake.state.account = ACME
    expect((await connect(w, fake)).to).toContain('connected=suite')
  })

  it('stops an account connected before the list was narrowed, and lets it back when it widens', async () => {
    const w = await world(db)
    const fake = fakeSuite()
    await setUp(w)
    await connect(w, fake)
    const before = await offered(w, fake)
    const allow = (allowedDomains: string[]) =>
      updateInstallationAs(as(w, 'admin'), 'suite', { policy: { allowedDomains } })
    await allow(['other.com'])
    fake.calendar.calls.length = 0
    expect(JSON.parse(await call(before, 'suite_calendar_list'))).toMatchObject({
      error: 'not_connected',
      hint: expect.stringContaining('other.com'),
    })
    await expect(code(w, fake, 'member', 'suite/calendar').callTool('list')).rejects.toMatchObject({
      code: 'not_connected',
    })
    expect(fake.calendar.calls).toHaveLength(0)
    expect((await item(w, 'member')).myConnections[0]?.accountNotAllowed).toBe(true)
    const home = await homeConnections({
      db: db as never,
      cfg: cfgZ as never,
      units: units as never,
      auth: as(w, 'member').auth,
    } as never)
    expect(home?.items.find(i => i.integrationId === 'suite')).toMatchObject({
      status: 'reconnect_needed',
      reason: expect.stringContaining('does not allow'),
    })
    await allow([])
    expect(await call(before, 'suite_calendar_list')).toContain('"q":"x"')
  })
})

describe('who may set it, and whose it is', () => {
  it('is the admin’s alone, for products the code names', async () => {
    const w = await world(db)
    await setUp(w)
    for (const policy of [{ servers: { files: true } }, { allowedDomains: ['acme.com'] }]) {
      await expect(
        updateInstallationAs(as(w, 'member'), 'suite', { policy })
      ).rejects.toMatchObject({ statusCode: 403 })
    }
    await expect(
      updateInstallationAs(as(w, 'admin'), 'suite', { policy: { servers: { mail: true } } })
    ).rejects.toMatchObject({ code: 'unknown_server' })
    await expect(
      updateInstallationAs(as(w, 'admin'), 'zed', { policy: { allowedDomains: ['acme.com'] } })
    ).rejects.toMatchObject({ code: 'accounts_not_named' })
  })

  it('never uses another person’s account, and nothing crosses to another organisation', async () => {
    const w = await world(db)
    const other = await world(db)
    const fake = fakeSuite()
    await setUp(w, { servers: { files: true } })
    await setUp(other)
    await connect(w, fake)
    await offered(w, fake)
    fake.calendar.calls.length = 0
    for (const [where, who] of [
      [w, 'member2'],
      [other, 'member'],
    ] as const) {
      const tools = await offered(where, fake, who)
      expect(JSON.parse(await call(tools, 'suite_calendar_list')).error).toBe('not_connected')
    }
    expect(fake.calendar.calls).toHaveLength(0)
    // The other organisation's products and lists are its own.
    const theirs = await item(other, 'admin')
    expect(theirs.products?.map(p => [p.key, p.on, p.fetchedAt])).toEqual([
      ['calendar', true, null],
      ['files', false, null],
    ])
    expect(theirs.organisationConnections.concat(theirs.myConnections)).toEqual([])
  })

  it('never uses, in one organisation, the account the same person connected in another', async () => {
    const w = await world(db)
    const second = await world(db)
    const person = w.people.member
    await linkUserToTenant(db, person.id, second.tenant.id, 'member')
    const other = { ...second, people: { ...second.people, member: person } }
    const fake = fakeSuite()
    await setUp(w)
    await setUp(other)
    await connect(w, fake)
    fake.calendar.calls.length = 0
    const tools = await offered(other, fake)
    expect(JSON.parse(await call(tools, 'suite_calendar_list')).error).toBe('not_connected')
    await expect(
      code(other, fake, 'member', 'suite/calendar').callTool('list')
    ).rejects.toMatchObject({ code: 'not_connected' })
    expect(fake.calendar.calls).toHaveLength(0)
    expect((await item(other, 'member')).myConnections).toEqual([])
  })
})

it('a declaration that would not work is refused, naming every problem', () => {
  const server = { title: 'One', url: 'https://one.example.com/mcp', tools: [{ name: 'a' }] }
  const declare = (over: object) => () =>
    defineIntegration({
      kind: 'mcp',
      id: 'bad',
      title: 'Bad',
      description: 'Bad.',
      hosts: ['one.example.com'],
      ownership: 'org',
      auth: [noAuth],
      servers: { one: server },
      ...over,
    } as never)
  expect(declare({})).not.toThrow()
  expect(declare({ servers: { 'one.two': server } })).toThrow(/not a key/)
  expect(declare({ servers: {} })).toThrow(/servers is empty/)
  expect(declare({ servers: { one: { ...server, tools: [] } } })).toThrow(/names no tools/)
  expect(declare({ servers: { one: { ...server, url: 'https://two.example.com' } } })).toThrow(
    /not in hosts/
  )
  expect(declare({ servers: { one: { ...server, scopes: ['x'] } } })).toThrow(/no oauth2Auth/)
  expect(declare({ servers: { one: { ...server, tools: [{ name: 'a'.repeat(60) }] } } })).toThrow(
    /too long a name/
  )
  expect(declare({ url: 'https://one.example.com/mcp' })).toThrow(/not both/)
  expect(declare({ account: () => ({}) })).toThrow(/account needs/)
})
