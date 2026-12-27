/**
 * A person makes the tools of their OWN AI tool connection stricter or looser (`mcp-personal.ts`): the
 * admin's choice for a tool is the floor, the person may only go to Needs approval or Off, and
 * what applies is the strictest of the organisation's setting, the admin's choice and theirs,
 * computed for the connection that acts and read again before each call.
 */
import { integrationConnections, integrationMcpConnectionToolChoices } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { callNeedsApproval } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { surfaceToolSet } from '@rocketflare/kit-ai/tool-loop/internal/governance'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  actorRef,
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { integrationTools } from '../../src/client/tools'
import type { IntegrationsScope } from '../../src/connections'
import {
  addMcpServerAs,
  listMcpToolsAs,
  refreshMcpToolsAs,
  updateMcpPolicyAs,
  updateMcpToolsAs,
} from '../../src/mcp'
import { startMcpConnectionAs } from '../../src/mcp-connect'
import { listMyMcpToolsAs, resetMyMcpToolsAs, updateMyMcpToolsAs } from '../../src/mcp-personal'
import { authFor, scopeFor } from './integrations-fixture'
import { answering, type FakeTool, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

type Fake = ReturnType<typeof fakeMcpServer>
type Who = keyof World['people']

const TOOLS: FakeTool[] = [
  {
    name: 'search',
    description: 'Search the tracker.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list',
    description: 'List the tracker.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create',
    description: 'Create an issue.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
    annotations: { readOnlyHint: false },
  },
  {
    name: 'purge',
    description: 'Purge everything.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: false },
  },
]

function as(w: World, who: Who, fetching?: typeof fetch) {
  return scopeIn(w, who, [], fetching ? { client: { fetch: fetching } } : {})
}

/**
 * A server both the organisation and each person can connect to, under the policy `any`: search
 * and list start on Always allow, create on Needs approval, and the admin turns purge Off.
 */
async function setup(w: World, people: Who[] = ['member']) {
  await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
  const fake = fakeMcpServer({ tools: TOOLS })
  const added = await addMcpServerAs(answering(as(w, 'admin')), {
    slug: 'acme',
    title: 'Acme',
    url: MCP_URL,
    auth: { kind: 'none' },
    ownership: 'both',
  })
  await refreshMcpToolsAs(as(w, 'admin', fake.fetch), added.id)
  await updateMcpToolsAs(as(w, 'admin'), added.id, { tools: [{ name: 'purge', approval: 'off' }] })
  const connections: Partial<Record<Who, string>> = {}
  for (const who of people) {
    await startMcpConnectionAs(as(w, who, fake.fetch), added.id, { owner: 'user' })
    connections[who] = await connectionOf(w, who, added.id)
  }
  return { id: added.id, fake, connections }
}

async function connectionOf(w: World, who: Who, serverId: string) {
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, w.tenant.id),
        eq(integrationConnections.mcpServerId, serverId),
        eq(integrationConnections.ownerUserId, w.people[who].id)
      )
    )
  if (!row) throw new Error('no such connection')
  return row.id
}

async function orgConnectionOf(w: World, serverId: string) {
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, w.tenant.id),
        eq(integrationConnections.mcpServerId, serverId),
        eq(integrationConnections.ownerType, 'org')
      )
    )
  if (!row) throw new Error('no organisation connection')
  return row.id
}

function toolCtx(w: World, who: Who | null): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const ability = who ? scopeIn(w, who).auth.ability : null
  return {
    db: w.db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: toolUnits as never,
    contracts: kit.contracts,
    scope: { tenantId: w.tenant.id, userId, groupIds: [], bypass: true },
    actor: userId
      ? personActor('runRequester', { userId, tenantId: w.tenant.id, role: 'member', groupIds: [] })
      : systemActor('fixture-zed'),
    features: ['integrations'],
    // The requester's grant, as a chat or a run hands it: tools follow the ability.
    ...(ability ? { can: (action, subject) => ability.can(action, subject) } : {}),
    ...(userId ? { requester: { userId, role: 'member', isAdmin: false, groups: [] } } : {}),
  } as AgentToolContext
}

/** The remote tools offered to `who` (null: a run nobody requested), by name. */
async function offered(w: World, who: Who | null, fake: Fake) {
  const tools = (await integrationTools(toolCtx(w, who), { fetch: fake.fetch })).filter(
    t => t.remoteMcp
  )
  return new Map(tools.map(t => [t.name, t]))
}

const call = (tool: Tool, input: unknown) =>
  (tool.handler as NonNullable<Tool['handler']>)(input, { toolCallId: 'call-1' })

/** What a tool does on each surface: not offered, runs, or asks a person first. */
function behaviour(tools: Map<string, Tool>, name: string) {
  const tool = tools.get(name)
  if (!tool) return { chat: 'not offered', agents: 'not offered' }
  const on = (surface: 'chat' | 'agents') =>
    surfaceToolSet([tool], surface).length === 0
      ? 'not offered'
      : callNeedsApproval(tool, {})
        ? 'asks'
        : 'runs'
  return { chat: on('chat'), agents: on('agents') }
}

const status = async (run: () => Promise<unknown>) =>
  run().then(
    () => 200,
    (e: { statusCode?: number }) => e.statusCode ?? 0
  )

/** The personal choices kept in `w`'s organisation. */
const saved = (w: World) =>
  db
    .select()
    .from(integrationMcpConnectionToolChoices)
    .where(eq(integrationMcpConnectionToolChoices.tenantId, w.tenant.id))

const mine = (name: string, tools: { name: string; mine: string | null }[]) =>
  tools.find(t => t.name === name)?.mine

describe('a person makes a tool stricter', () => {
  it('their chat and runs then ask, or do not offer it: Always allow becomes Needs approval or Off, Needs approval becomes Off', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w)
    const own = connections.member as string
    const before = await offered(w, 'member', fake)
    expect(behaviour(before, 'acme_search')).toEqual({ chat: 'runs', agents: 'runs' })
    expect(behaviour(before, 'acme_create')).toEqual({ chat: 'asks', agents: 'asks' })

    await updateMyMcpToolsAs(as(w, 'member'), own, {
      tools: [
        { name: 'search', approval: 'ask' },
        { name: 'list', approval: 'off' },
        { name: 'create', approval: 'off' },
      ],
    })
    const after = await offered(w, 'member', fake)
    expect(behaviour(after, 'acme_search')).toEqual({ chat: 'asks', agents: 'asks' })
    expect(behaviour(after, 'acme_list')).toEqual({ chat: 'not offered', agents: 'not offered' })
    expect(behaviour(after, 'acme_create')).toEqual({
      chat: 'not offered',
      agents: 'not offered',
    })
    // The organisation's choices are as the admin left them.
    const admin = await listMcpToolsAs(
      as(w, 'admin'),
      (await listMyMcpToolsAs(as(w, 'member'), own)).server.id
    )
    expect(admin.tools.find(t => t.name === 'search')?.approval).toBe('allow')
  })

  it('a choice is read again before each call: a tool built as Always allow, then made stricter by its person, never reaches the server', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w)
    const search = (await offered(w, 'member', fake)).get('acme_search') as Tool
    expect(callNeedsApproval(search, {})).toBe(false)
    await updateMyMcpToolsAs(as(w, 'member'), connections.member as string, {
      tools: [{ name: 'search', approval: 'ask' }],
    })
    fake.calls.length = 0
    expect(JSON.parse(await call(search, { q: 'x' }))).toMatchObject({
      error: 'mcp_tool_unavailable',
    })
    expect(fake.calls).toHaveLength(0)
  })
})

describe('a person makes a tool looser', () => {
  it('Needs approval becomes Always allow for them alone, until every tool must ask first', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w, ['member', 'admin'])
    const { tools } = await updateMyMcpToolsAs(as(w, 'member'), connections.member as string, {
      tools: [{ name: 'create', approval: 'allow' }],
    })
    expect(tools.find(t => t.name === 'create')).toMatchObject({
      approval: 'ask',
      mine: 'allow',
      effective: 'allow',
    })
    const mineNow = await offered(w, 'member', fake)
    expect(behaviour(mineNow, 'acme_create')).toEqual({ chat: 'runs', agents: 'runs' })
    expect(behaviour(await offered(w, 'admin', fake), 'acme_create').chat).toBe('asks')
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'trusted_only' })
    expect(behaviour(await offered(w, 'member', fake), 'acme_create').chat).toBe('asks')
  })
})

describe('a choice for a tool the organisation turned off is refused', () => {
  it('a plain 400, naming nothing but the tools, and nothing is saved', async () => {
    const w = await world(db)
    const { connections } = await setup(w)
    const own = connections.member as string
    await expect(
      updateMyMcpToolsAs(as(w, 'member'), own, {
        tools: [
          { name: 'search', approval: 'ask' },
          // The admin's own choice is no choice: nothing is kept.
          { name: 'create', approval: 'ask' },
        ],
      })
    ).resolves.toBeDefined()
    const refused = await updateMyMcpToolsAs(as(w, 'member'), own, {
      tools: [
        { name: 'list', approval: 'off' },
        { name: 'purge', approval: 'ask' },
      ],
    }).catch(e => e)
    expect(refused).toMatchObject({ statusCode: 400, code: 'looser_than_organisation' })
    const kept = await saved(w)
    expect(kept.map(r => [r.toolName, r.approval])).toEqual([['search', 'ask']])
  })

  it('a tool the admin turned off after the person chose is off, whatever they chose', async () => {
    const w = await world(db)
    const { id, fake, connections } = await setup(w)
    await updateMyMcpToolsAs(as(w, 'member'), connections.member as string, {
      tools: [{ name: 'search', approval: 'ask' }],
    })
    await updateMcpToolsAs(as(w, 'admin'), id, { tools: [{ name: 'search', approval: 'off' }] })
    expect(behaviour(await offered(w, 'member', fake), 'acme_search').chat).toBe('not offered')
    const shown = await listMyMcpToolsAs(as(w, 'member'), connections.member as string)
    expect(shown.tools.find(t => t.name === 'search')).toMatchObject({
      approval: 'off',
      effective: 'off',
    })
  })
})

describe('a tool the admin turned Off', () => {
  it('stays off: it is not offered, a stricter-or-equal choice changes nothing and a looser one is refused, and the list says it is off', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w)
    const own = connections.member as string
    expect(behaviour(await offered(w, 'member', fake), 'acme_purge').chat).toBe('not offered')
    await updateMyMcpToolsAs(as(w, 'member'), own, { tools: [{ name: 'purge', approval: 'off' }] })
    const shown = await listMyMcpToolsAs(as(w, 'member'), own)
    expect(shown.tools.find(t => t.name === 'purge')).toMatchObject({
      approval: 'off',
      mine: null,
      effective: 'off',
    })
    expect(
      await status(() =>
        updateMyMcpToolsAs(as(w, 'member'), own, { tools: [{ name: 'purge', approval: 'ask' }] })
      )
    ).toBe(400)
    expect(behaviour(await offered(w, 'member', fake), 'acme_purge').chat).toBe('not offered')
  })
})

describe('R7 the organisation’s setting still limits', () => {
  it('R7 Off offers nothing whatever a person chose; every tool asks first turns each choice into Needs approval, and a person’s Off stays Off', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w)
    const own = connections.member as string
    await updateMyMcpToolsAs(as(w, 'member'), own, { tools: [{ name: 'list', approval: 'off' }] })

    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'trusted_only' })
    const asking = await offered(w, 'member', fake)
    expect(behaviour(asking, 'acme_search')).toEqual({ chat: 'asks', agents: 'asks' })
    expect(behaviour(asking, 'acme_list').chat).toBe('not offered')
    const shown = await listMyMcpToolsAs(as(w, 'member'), own)
    expect(shown.policy).toBe('trusted_only')
    expect(shown.tools.find(t => t.name === 'search')).toMatchObject({
      approval: 'allow',
      effective: 'ask',
    })

    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'off' })
    expect((await offered(w, 'member', fake)).size).toBe(0)
  })

  it('R7 the setting is read again before each call: a tool built under On, then the organisation sets every tool to ask or Off, never reaches the server', async () => {
    const w = await world(db)
    const { fake } = await setup(w)
    const search = (await offered(w, 'member', fake)).get('acme_search') as Tool
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'off' })
    fake.calls.length = 0
    expect(JSON.parse(await call(search, { q: 'x' }))).toMatchObject({
      error: 'mcp_tool_unavailable',
    })
    expect(fake.calls).toHaveLength(0)
  })
})

describe('whose choices count', () => {
  it('another person’s choices never affect mine', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w, ['member', 'member2'])
    await updateMyMcpToolsAs(as(w, 'member'), connections.member as string, {
      tools: [
        { name: 'search', approval: 'off' },
        { name: 'create', approval: 'off' },
      ],
    })
    const theirs = await offered(w, 'member2', fake)
    expect(behaviour(theirs, 'acme_search')).toEqual({ chat: 'runs', agents: 'runs' })
    expect(behaviour(theirs, 'acme_create')).toEqual({ chat: 'asks', agents: 'asks' })
    const list = await listMyMcpToolsAs(as(w, 'member2'), connections.member2 as string)
    expect(list.tools.every(t => t.mine === null)).toBe(true)
    expect(behaviour(await offered(w, 'member', fake), 'acme_search').chat).toBe('not offered')
  })

  it('the organisation’s connection ignores personal choices: a person with none of their own, and a run nobody requested, use the organisation’s tools as the admin set them', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w, ['member'])
    await updateMyMcpToolsAs(as(w, 'member'), connections.member as string, {
      tools: [{ name: 'search', approval: 'off' }],
    })
    // Even a row somehow kept against the organisation's connection counts for nobody.
    const orgId = await orgConnectionOf(
      w,
      (await listMyMcpToolsAs(as(w, 'member'), connections.member as string)).server.id
    )
    await db.insert(integrationMcpConnectionToolChoices).values({
      tenantId: w.tenant.id,
      connectionId: orgId,
      toolName: 'search',
      approval: 'off',
    })
    // member2 has no connection of their own, so the organisation's acts for them.
    for (const who of ['member2', null] as const) {
      const tools = await offered(w, who, fake)
      expect(behaviour(tools, 'acme_search')).toEqual({ chat: 'runs', agents: 'runs' })
    }
    // And no route lets anyone set a choice on the organisation's connection.
    const org = await orgConnectionOf(
      w,
      (await listMyMcpToolsAs(as(w, 'member'), connections.member as string)).server.id
    )
    for (const who of ['admin', 'member'] as const) {
      expect(
        await status(() =>
          updateMyMcpToolsAs(as(w, who), org, { tools: [{ name: 'search', approval: 'off' }] })
        )
      ).toBe(404)
    }
    expect(await saved(w)).toHaveLength(2)
  })
})

describe('R2 back to the organisation’s setting', () => {
  it('R2 one tool, or every tool, goes back to what the organisation chose, and the tools are offered as before', async () => {
    const w = await world(db)
    const { fake, connections } = await setup(w)
    const own = connections.member as string
    await updateMyMcpToolsAs(as(w, 'member'), own, {
      tools: [
        { name: 'search', approval: 'off' },
        { name: 'list', approval: 'ask' },
        { name: 'create', approval: 'off' },
      ],
    })
    const one = await updateMyMcpToolsAs(as(w, 'member'), own, {
      tools: [{ name: 'search', approval: null }],
    })
    expect(mine('search', one.tools)).toBeNull()
    expect(mine('list', one.tools)).toBe('ask')
    expect(behaviour(await offered(w, 'member', fake), 'acme_search').chat).toBe('runs')
    expect(behaviour(await offered(w, 'member', fake), 'acme_list').chat).toBe('asks')

    const all = await resetMyMcpToolsAs(as(w, 'member'), own)
    expect(all.tools.every(t => t.mine === null)).toBe(true)
    expect(await saved(w)).toHaveLength(0)
    const back = await offered(w, 'member', fake)
    expect(behaviour(back, 'acme_list').chat).toBe('runs')
    expect(behaviour(back, 'acme_create').chat).toBe('asks')
  })

  it('R2 the choices go with the connection when it is removed', async () => {
    const w = await world(db)
    const { connections } = await setup(w)
    await updateMyMcpToolsAs(as(w, 'member'), connections.member as string, {
      tools: [{ name: 'search', approval: 'off' }],
    })
    await db
      .delete(integrationConnections)
      .where(eq(integrationConnections.id, connections.member as string))
    expect(await saved(w)).toHaveLength(0)
  })
})

describe('only the owner of the connection', () => {
  it('a person cannot read, change or reset another person’s connection, and neither can an admin: 404, nothing changes', async () => {
    const w = await world(db)
    const { connections } = await setup(w, ['member', 'member2'])
    const theirs = connections.member2 as string
    for (const who of ['member', 'admin'] as const) {
      for (const run of [
        () => listMyMcpToolsAs(as(w, who), theirs),
        () =>
          updateMyMcpToolsAs(as(w, who), theirs, { tools: [{ name: 'search', approval: 'off' }] }),
        () => resetMyMcpToolsAs(as(w, who), theirs),
      ]) {
        expect(await status(run)).toBe(404)
      }
    }
    expect(await saved(w)).toHaveLength(0)
    // The owner may.
    await expect(listMyMcpToolsAs(as(w, 'member2'), theirs)).resolves.toBeDefined()
  })

  it('a connection id that is not an AI tool connection, or not a uuid, is a 404 or a 400', async () => {
    const w = await world(db)
    await setup(w)
    expect(
      await status(() => listMyMcpToolsAs(as(w, 'member'), '00000000-0000-4000-8000-000000000000'))
    ).toBe(404)
    expect(await status(() => listMyMcpToolsAs(as(w, 'member'), 'nope'))).toBeGreaterThanOrEqual(
      400
    )
  })

  it('R5 the role matrix decides, not a role name: a member the app narrowed to reading their connections may not change a tool; a role the app gave the cell may', async () => {
    const w = await world(db)
    const { connections } = await setup(w, ['member', 'member2'])
    const narrowed = checkMatrix(
      withCells(kitRoles, 'member', {
        IntegrationConnection: [
          { actions: ['read'], when: { ownerType: 'user', ownerUserId: actorRef('userId') } },
        ],
      } as never)
    )
    const ROLES = buildRoleContracts({ steward: { label: 'Steward', rank: 40, like: 'member' } })
    const steward = checkMatrix(
      withCells(
        withAppRoles(kitRoles, ROLES),
        'steward' as never,
        {
          Integration: [{ actions: ['read'], when: { integrationId: 'mcp' } }],
          IntegrationConnection: [
            {
              actions: ['read', 'update'],
              when: { ownerType: 'user', ownerUserId: actorRef('userId') },
            },
          ],
        } as never
      )
    )
    const scopeAs = (who: Who, role: string, matrix: RoleMatrix<string>) =>
      ({
        ...scopeFor(db as never, authFor(w.people[who], w.tenant, role, { matrix })),
        cfg: cfgZ,
        units: toolUnits,
      }) as IntegrationsScope
    const set = { tools: [{ name: 'search', approval: 'off' as const }] }
    expect(
      await status(() =>
        updateMyMcpToolsAs(scopeAs('member', 'member', narrowed), connections.member as string, set)
      )
    ).toBe(403)
    // It may still read its own.
    await expect(
      listMyMcpToolsAs(scopeAs('member', 'member', narrowed), connections.member as string)
    ).resolves.toBeDefined()
    await expect(
      updateMyMcpToolsAs(scopeAs('member2', 'steward', steward), connections.member2 as string, set)
    ).resolves.toBeDefined()
  })
})

describe('tenant isolation', () => {
  it('another organisation cannot read or change a person’s choices, and its own setting and choices change nothing here', async () => {
    const a = await world(db)
    const b = await world(db)
    const { fake, connections } = await setup(a)
    await setup(b)
    const own = connections.member as string
    await updateMyMcpToolsAs(as(a, 'member'), own, { tools: [{ name: 'search', approval: 'off' }] })
    for (const run of [
      () => listMyMcpToolsAs(as(b, 'member'), own),
      () => listMyMcpToolsAs(as(b, 'admin'), own),
      () =>
        updateMyMcpToolsAs(as(b, 'member'), own, { tools: [{ name: 'list', approval: 'off' }] }),
      () => resetMyMcpToolsAs(as(b, 'member'), own),
    ]) {
      expect(await status(run)).toBe(404)
    }
    await updateMcpPolicyAs(as(b, 'admin'), { mcpServers: 'off' })
    const kept = await saved(a)
    expect(await saved(b)).toHaveLength(0)
    expect(kept.map(r => [r.tenantId, r.toolName, r.approval])).toEqual([
      [a.tenant.id, 'search', 'off'],
    ])
    expect(behaviour(await offered(a, 'member', fake), 'acme_search').chat).toBe('not offered')
  })
})
