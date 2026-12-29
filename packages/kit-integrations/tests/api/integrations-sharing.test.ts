/**
 * The organisation's account is not lent (`policy.shareOrganisationAccount`, and a server's own): a
 * model's tool for a person with no account of theirs answers Connect until an admin shares it, for an
 * ordinary integration, a declared MCP one and a server an admin added. The app's own code, work nobody
 * asked for and an integration only the organisation connects are as they were.
 */
import { activityEvents } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { grantActAsAs } from '../../src/client/acting'
import { contextIntegrations } from '../../src/client/context'
import { integrationTools } from '../../src/client/tools'
import { createConnectionAs, type IntegrationsScope } from '../../src/connections'
import { apiKeyAuth, defineIntegration, type IntegrationClient } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import {
  addMcpServerAs,
  listMcpServersAs,
  refreshMcpToolsAs,
  updateMcpPolicyAs,
  updateMcpServerAs,
  updateMcpToolsAs,
} from '../../src/mcp'
import { startMcpConnectionAs } from '../../src/mcp-connect'
import type { IntegrationUnit } from '../../src/registry'
import { answering, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { fakeVendor, json, toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
type Who = keyof World['people']

const auth = [
  apiKeyAuth({ fields: [{ name: 'token', label: 'Token', secret: true }], place: 'bearer' }),
]
const native = (id: string, ownership: 'org' | 'both') =>
  defineIntegration({
    id,
    title: id === 'desk' ? 'Desk' : 'Ledger',
    description: 'Things.',
    hosts: ['api.desk.example.com'],
    auth,
    ownership,
    tools: (_ctx, client: IntegrationClient) => [
      {
        name: 'list',
        description: 'List things',
        schema: z.object({}),
        egress: true,
        handler: async () => {
          await client.fetch('https://api.desk.example.com/list')
          return JSON.stringify({ owner: client.connection.ownerType, as: client.actingAs })
        },
      },
    ],
  })
const tracker = defineIntegration({
  kind: 'mcp',
  id: 'tracker',
  title: 'Tracker',
  description: 'The tracker’s own MCP server.',
  hosts: ['mcp.acme.example.com'],
  url: MCP_URL,
  auth,
  ownership: 'both',
  tools: [{ name: 'search', reads: true }],
})
const units = [
  ...toolUnits,
  {
    id: 'fixture-desk',
    kind: 'plugin',
    integrations: [native('desk', 'both'), native('ledger', 'org'), tracker],
  },
] as unknown as readonly IntegrationUnit[]

const as = (w: World, who: Who, extra: Partial<IntegrationsScope> = {}) =>
  scopeIn(w, who, [], { units, ...extra })
const SEARCH = {
  name: 'search',
  description: 'Search.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true },
}

async function account(w: World, integrationId: string, owner: 'org' | 'user', who: Who = 'admin') {
  await updateInstallationAs(as(w, 'admin'), integrationId, { enabled: true })
  const made = await createConnectionAs(as(w, who), { integrationId, owner, label: owner })
  await putCredential(
    w.db as never,
    cfgZ,
    { tenantId: w.tenant.id, connectionId: made.id },
    { name: 'token', value: `${owner}-token` }
  )
  return made
}
const share = (w: World, on: boolean, id = 'desk') =>
  updateInstallationAs(as(w, 'admin'), id, { policy: { shareOrganisationAccount: on } })

function ctx(w: World, who: Who | null, extra: Partial<AgentToolContext> = {}): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const tenantId = w.tenant.id
  const ability = who ? as(w, who).auth.ability : null
  return {
    db: db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: units as never,
    contracts: kit.contracts,
    scope: { tenantId, userId, groupIds: [], bypass: true },
    actor: userId
      ? personActor('session', { userId, tenantId, role: 'member', groupIds: [] })
      : systemActor('fixture-desk'),
    features: ['integrations'],
    ...(ability && { can: (action, subject) => ability.can(action, subject) }),
    ...(userId && { requester: { userId, role: 'member', isAdmin: false, groups: [] } }),
    ...extra,
  } as AgentToolContext
}
const offered = async (
  w: World,
  who: Who | null,
  name: string,
  vendor: { fetch: typeof fetch },
  extra: Partial<AgentToolContext> = {}
) => {
  const tools = await integrationTools(ctx(w, who, extra), { fetch: vendor.fetch })
  return tools.find(t => t.name === name) as Tool
}
const run = async (tool: Tool) => String(await tool.handler?.({}, { toolCallId: 'c' }))
/** Every token a vendor was shown. */
const tokens = (calls: readonly { headers: Headers }[]) =>
  calls.map(c => c.headers.get('authorization'))

describe('an integration that takes either kind of account', () => {
  it('starts unshared: a person with none gets Connect, and the organisation’s token goes nowhere', async () => {
    const w = await world(db)
    await account(w, 'desk', 'org')
    const vendor = fakeVendor(() => json({}))
    const tool = await offered(w, 'member', 'desk_list', vendor)
    const text = await run(tool)
    expect(JSON.parse(text)).toMatchObject({
      error: 'not_connected',
      hint: expect.stringContaining('their own Desk account'),
    })
    expect(tool.cards?.(text, {})).toMatchObject([{ value: { integrationId: 'desk' } }])
    expect(vendor.calls).toHaveLength(0)
    // With their own it is theirs, and a colleague's is no help to anybody else.
    await account(w, 'desk', 'user', 'member')
    const theirs = await offered(w, 'member', 'desk_list', vendor)
    expect(JSON.parse(await run(theirs))).toEqual({ owner: 'user', as: 'person' })
    expect(JSON.parse(await run(await offered(w, 'member2', 'desk_list', vendor)))).toMatchObject({
      error: 'not_connected',
    })
    expect(tokens(vendor.calls)).toEqual(['Bearer user-token'])
  })

  it('is shared while an admin says so, and stops at the next call', async () => {
    const w = await world(db)
    await account(w, 'desk', 'org')
    await share(w, true)
    const tool = await offered(
      w,
      'member',
      'desk_list',
      fakeVendor(() => json({}))
    )
    expect(JSON.parse(await run(tool))).toEqual({ owner: 'org', as: 'person' })
    await share(w, false)
    expect(JSON.parse(await run(tool))).toMatchObject({ error: 'not_connected' })
  })

  it('acts as a person who consented on their own account alone', async () => {
    const w = await world(db)
    await account(w, 'desk', 'org')
    await grantActAsAs(as(w, 'member'), { integrationId: 'desk' })
    const vendor = fakeVendor(() => json({}))
    const actAs = { userId: w.people.member.id, triggerKey: 'agent' }
    const tool = await offered(w, null, 'desk_list', vendor, { actAs })
    expect(JSON.parse(await run(tool))).toMatchObject({ error: 'not_connected' })
    expect(vendor.calls).toHaveLength(0)
  })

  it('leaves the app’s own code, and work nobody asked for, the organisation’s account', async () => {
    const w = await world(db)
    await account(w, 'desk', 'org')
    const vendor = fakeVendor(() => json({}))
    const code = contextIntegrations(
      {
        env: { db: db as never, cfg: cfgZ, units, fetch: vendor.fetch },
        who: { actor: ctx(w, 'member').actor, requesterUserId: w.people.member.id },
        features: async () => ['integrations'],
      },
      w.tenant.id
    )
    const client = await code.client({ integration: 'desk' })
    expect(client.connection.ownerType).toBe('org')
    await client.fetch('https://api.desk.example.com/list')
    expect(tokens(vendor.calls)).toEqual(['Bearer org-token'])
    const nobody = await offered(w, null, 'desk_list', vendor)
    expect(JSON.parse(await run(nobody))).toMatchObject({ owner: 'org' })
  })

  it('says plainly when nobody may connect their own and it is not shared', async () => {
    const w = await world(db)
    await account(w, 'desk', 'org')
    await updateInstallationAs(as(w, 'admin'), 'desk', { policy: { allowUserConnections: false } })
    const tool = await offered(
      w,
      'member',
      'desk_list',
      fakeVendor(() => json({}))
    )
    expect(JSON.parse(await run(tool))).toMatchObject({
      error: 'not_connected',
      hint: expect.stringContaining('Ask an admin'),
    })
  })

  it('a declared MCP integration goes by the same switch, its tool list included', async () => {
    const w = await world(db)
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    await account(w, 'tracker', 'org')
    const fake = fakeMcpServer({ tools: [SEARCH] })
    const tool = await offered(w, 'member', 'tracker_search', fake)
    expect(JSON.parse(await run(tool))).toMatchObject({ error: 'not_connected' })
    expect(fake.calls).toHaveLength(0)
    await share(w, true, 'tracker')
    // What it does is not known until the account that may now be used lists it.
    expect(await run(tool)).toContain('nothing was done')
    expect(fake.calls).toHaveLength(0)
    expect(await run(await offered(w, 'member', 'tracker_search', fake))).toContain(
      'Data returned by tracker_search'
    )
  })
})

describe('who shares', () => {
  it('an admin, never a member, in their own organisation, and it is on the record', async () => {
    const w = await world(db)
    const other = await world(db)
    await account(w, 'desk', 'org')
    await account(other, 'desk', 'org')
    await expect(
      updateInstallationAs(as(w, 'member'), 'desk', { policy: { shareOrganisationAccount: true } })
    ).rejects.toMatchObject({ statusCode: 403 })
    const pending: Promise<unknown>[] = []
    await updateInstallationAs(scopeIn(w, 'admin', pending, { units }), 'desk', {
      policy: { shareOrganisationAccount: true },
    })
    await Promise.all(pending)
    const rows = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.updated')
        )
      )
    expect(rows.map(r => r.metadata)).toContainEqual(
      expect.objectContaining({ integrationId: 'desk', shareOrganisationAccount: true })
    )
    const theirs = await offered(
      other,
      'member',
      'desk_list',
      fakeVendor(() => json({}))
    )
    expect(JSON.parse(await run(theirs))).toMatchObject({ error: 'not_connected' })
  })

  it('nothing is shared of an integration only the organisation connects, which works as before', async () => {
    const w = await world(db)
    await account(w, 'ledger', 'org')
    const tool = await offered(
      w,
      'member',
      'ledger_list',
      fakeVendor(() => json({}))
    )
    expect(JSON.parse(await run(tool))).toEqual({ owner: 'org', as: 'person' })
    await expect(share(w, true, 'ledger')).rejects.toMatchObject({ code: 'nothing_to_share' })
  })
})

describe('a server an admin added', () => {
  const add = async (w: World, ownership: 'org' | 'both') => {
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
    const fake = fakeMcpServer({ tools: [SEARCH] })
    const server = await addMcpServerAs(answering(as(w, 'admin')), {
      slug: 'acme',
      title: 'Acme',
      url: MCP_URL,
      auth: { kind: 'none' },
      ownership,
    })
    await refreshMcpToolsAs(as(w, 'admin', { client: { fetch: fake.fetch } }), server.id)
    fake.calls.length = 0
    return { fake, server }
  }

  it('starts unshared, and is shared while an admin says so', async () => {
    const w = await world(db)
    const { fake, server } = await add(w, 'both')
    expect(server.shareOrganisationAccount).toBe(false)
    const tool = await offered(w, 'member', 'acme_search', fake)
    const text = await run(tool)
    expect(JSON.parse(text)).toMatchObject({ error: 'not_connected' })
    expect(tool.cards?.(text, {})).toMatchObject([{ value: { mcpServerId: server.id } }])
    expect(fake.calls).toHaveLength(0)
    const shared = await updateMcpServerAs(as(w, 'admin'), server.id, {
      shareOrganisationAccount: true,
    })
    // Its tools and its connections are as they were: only the name and the sharing leave them.
    expect(shared).toMatchObject({ shareOrganisationAccount: true, toolCount: 1 })
    const lent = await offered(w, 'member', 'acme_search', fake)
    expect(await run(lent)).toContain('Data returned by acme_search')
    await updateMcpServerAs(as(w, 'admin'), server.id, { shareOrganisationAccount: false })
    expect(JSON.parse(await run(lent))).toMatchObject({ error: 'not_connected' })
    await startMcpConnectionAs(as(w, 'member', { client: { fetch: fake.fetch } }), server.id, {
      owner: 'user',
    })
    expect(await run(await offered(w, 'member', 'acme_search', fake))).toContain(
      'Data returned by acme_search'
    )
  })

  it('is not asked to list its tools again, nor called connected, for a person it is not shared with', async () => {
    const w = await world(db)
    const { fake, server } = await add(w, 'both')
    const asked: { payload: unknown }[] = []
    const jobs = {
      contracts: kit.contracts.jobs,
      send: async (body: never) => void asked.push(body),
      sendBatch: async () => [],
    } as never
    const later = { fetch: fake.fetch, jobs, now: () => new Date(Date.now() + 90 * 86_400_000) }
    await integrationTools(ctx(w, 'member'), later)
    expect(fake.calls).toHaveLength(0)
    expect(asked).toHaveLength(0)
    // With every tool off, whoever manages it is told whether they are connected: they are not.
    await updateMcpToolsAs(as(w, 'admin'), server.id, {
      tools: [{ name: 'search', approval: 'off' }],
    })
    const connect = () => offered(w, 'admin', 'acme_connect', fake)
    expect(JSON.parse(await run(await connect()))).toMatchObject({ error: 'not_connected' })
    await updateMcpServerAs(as(w, 'admin'), server.id, { shareOrganisationAccount: true })
    expect(JSON.parse(await run(await connect()))).toMatchObject({ error: 'mcp_tools_off' })
    await integrationTools(ctx(w, 'member'), later)
    expect(asked).toMatchObject([{ payload: { mcpServerId: server.id } }])
  })

  it('leaves the app’s own code, and work nobody asked for, the organisation’s connection', async () => {
    const w = await world(db)
    const { fake } = await add(w, 'both')
    const code = contextIntegrations(
      {
        env: { db: db as never, cfg: cfgZ, units, fetch: fake.fetch },
        who: { actor: ctx(w, 'member').actor, requesterUserId: w.people.member.id },
        features: async () => ['integrations'],
      },
      w.tenant.id
    )
    await expect(code.mcp('acme').callTool('search', {})).resolves.toMatchObject({ isError: false })
    expect(await run(await offered(w, null, 'acme_search', fake))).toContain('Data returned by')
  })

  it('is shared by an admin alone, only where it takes either kind, and by no other organisation', async () => {
    const w = await world(db)
    const other = await world(db)
    const { server } = await add(w, 'both')
    const change = { shareOrganisationAccount: true }
    await expect(updateMcpServerAs(as(w, 'member'), server.id, change)).rejects.toMatchObject({
      statusCode: 403,
    })
    await expect(updateMcpServerAs(as(other, 'admin'), server.id, change)).rejects.toMatchObject({
      statusCode: 404,
    })
    expect((await listMcpServersAs(as(w, 'admin'))).items[0]).toMatchObject({
      shareOrganisationAccount: false,
    })
    const { server: orgOnly } = await add(other, 'org')
    await expect(updateMcpServerAs(as(other, 'admin'), orgOnly.id, change)).rejects.toMatchObject({
      code: 'nothing_to_share',
    })
  })

  it('is not shared once its address changes: that is another account', async () => {
    const w = await world(db)
    const { server } = await add(w, 'both')
    await updateMcpServerAs(as(w, 'admin'), server.id, { shareOrganisationAccount: true })
    const moved = await updateMcpServerAs(answering(as(w, 'admin')), server.id, {
      url: `${MCP_URL}/v2`,
    })
    expect(moved.shareOrganisationAccount).toBe(false)
  })
})
