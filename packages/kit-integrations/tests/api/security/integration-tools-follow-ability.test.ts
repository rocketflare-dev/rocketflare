/**
 * The tools an integration and the organisation's remote MCP servers give a model follow the
 * requester's ability, as the screens do. An app that narrows a role with `withCells` so it may not
 * `read` an integration gets none of its tools offered, and a tool built before the ability changed
 * refuses at call time without resolving a connection. A run whose scope still names a person who is
 * no longer its requester (they left, or were blocked) gets none of these tools. Work nobody asked
 * for keeps the organisation's connection.
 */
import { kit } from '@kit-app/kit'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { checkMatrix, kitRoles, withCells } from '@rocketflare/kit-core/permissions/internal'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { fakeVendor } from '@rocketflare/kit-testkit/integrations'
import { describe, expect, it } from 'vitest'
import { integrationTools } from '../../../src/client/tools'
import { addMcpServerAs, refreshMcpToolsAs, updateMcpPolicyAs } from '../../../src/mcp'
import { authFor } from '../integrations-fixture'
import { answering, fakeMcpServer, MCP_URL } from '../integrations-mcp-fake'
import { toolUnits } from '../integrations-vendor'
import { cfgZ, connectWith, scopeIn, type World, world } from '../integrations-world'

const db = setupTestDatabase()

/** The app's `kit.ts`: the member holds nothing on integrations. */
const narrowed = checkMatrix(
  withCells(kitRoles, 'member', { Integration: [], IntegrationConnection: [] } as never)
)

type Can = NonNullable<AgentToolContext['can']>

function toolCtx(
  w: World,
  who: 'member' | null,
  opts: { can?: Can; requester?: boolean } = {}
): AgentToolContext {
  const userId = who ? w.people[who].id : null
  const withRequester = opts.requester ?? userId !== null
  return {
    db: w.db as never,
    cfg: cfgZ as never,
    env: {},
    platform: {} as never,
    units: toolUnits as never,
    contracts: kit.contracts,
    scope: { tenantId: w.tenant.id, userId, groupIds: [], bypass: false },
    actor: userId
      ? personActor('runRequester', { userId, tenantId: w.tenant.id, role: 'member', groupIds: [] })
      : systemActor('fixture-zed'),
    features: ['integrations'],
    ...(opts.can ? { can: opts.can } : {}),
    ...(userId && withRequester
      ? { requester: { userId, role: 'member', isAdmin: false, groups: [] } }
      : {}),
  } as AgentToolContext
}

const memberCan = (w: World, matrix?: typeof narrowed): Can => {
  const { ability } = authFor(w.people.member, w.tenant, 'member', matrix ? { matrix } : {})
  return (action, subject) => ability.can(action, subject)
}

/** The organisation's `zed` connection with a token the vendor records. */
async function orgZed(w: World) {
  await connectWith(w, {
    integrationId: 'zed',
    owner: 'org',
    creds: [{ name: 'access_token', value: 'org-access-token' }],
  })
}

/** A remote MCP server with no sign-in, its tools listed by the admin. */
async function remoteServer(w: World) {
  const fake = fakeMcpServer({
    tools: [
      {
        name: 'search',
        description: 'Search.',
        inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
        annotations: { readOnlyHint: true },
      },
    ],
  })
  const admin = scopeIn(w, 'admin', [], { client: { fetch: fake.fetch } })
  await updateMcpPolicyAs(admin, { mcpServers: 'any' })
  const added = await addMcpServerAs(answering(scopeIn(w, 'admin')), {
    slug: 'acme',
    title: 'Acme',
    url: MCP_URL,
    auth: { kind: 'none' },
    ownership: 'org',
  })
  await refreshMcpToolsAs(admin, added.id)
  return fake
}

const names = (tools: readonly Tool[]) => tools.map(t => t.name).sort()
async function call(tool: Tool | undefined): Promise<string> {
  if (!tool?.handler) throw new Error('the tool was not offered')
  return tool.handler({}, { toolCallId: 'call-1' })
}

describe('integration tools and the requester’s ability', () => {
  it('a member the app narrowed to no Integration cell is offered none of an integration’s tools', async () => {
    const w = await world(db)
    await orgZed(w)
    const allowed = await integrationTools(toolCtx(w, 'member', { can: memberCan(w) }))
    expect(names(allowed)).toContain('zed_list_things')

    const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes: { '/things': [] } })
    const denied = await integrationTools(toolCtx(w, 'member', { can: memberCan(w, narrowed) }), {
      fetch: vendor.fetch,
    })
    expect(names(denied).filter(n => n.startsWith('zed_'))).toEqual([])
    expect(vendor.calls).toHaveLength(0)
  })

  it('a tool built while the member could read the integration refuses once they cannot, and calls nothing', async () => {
    const w = await world(db)
    await orgZed(w)
    let narrow = false
    const open = memberCan(w)
    const closed = memberCan(w, narrowed)
    const vendor = fakeVendor({ hosts: ['api.zed.example.com'], routes: { '/things': [] } })
    const tools = await integrationTools(
      toolCtx(w, 'member', { can: (a, s) => (narrow ? closed(a, s) : open(a, s)) }),
      { fetch: vendor.fetch }
    )
    narrow = true
    const answer = JSON.parse(await call(tools.find(t => t.name === 'zed_list_things')))
    expect(answer.error).toBe('integration_unavailable')
    expect(vendor.calls).toHaveLength(0)
  })

  it('a requester with no ability check at all is offered nothing', async () => {
    const w = await world(db)
    await orgZed(w)
    expect(names(await integrationTools(toolCtx(w, 'member')))).toEqual([])
  })

  it('a member the app narrowed is offered none of the organisation’s remote MCP tools', async () => {
    const w = await world(db)
    const fake = await remoteServer(w)
    const allowed = await integrationTools(toolCtx(w, 'member', { can: memberCan(w) }), {
      fetch: fake.fetch,
    })
    expect(names(allowed)).toContain('acme_search')
    const denied = await integrationTools(toolCtx(w, 'member', { can: memberCan(w, narrowed) }), {
      fetch: fake.fetch,
    })
    expect(names(denied)).toEqual([])
  })

  it('a remote MCP tool built while the member could read refuses once they cannot', async () => {
    const w = await world(db)
    const fake = await remoteServer(w)
    let narrow = false
    const open = memberCan(w)
    const closed = memberCan(w, narrowed)
    const tools = await integrationTools(
      toolCtx(w, 'member', { can: (a, s) => (narrow ? closed(a, s) : open(a, s)) }),
      { fetch: fake.fetch }
    )
    narrow = true
    const answer = JSON.parse(await call(tools.find(t => t.name === 'acme_search')))
    expect(answer.error).toBe('mcp_tool_unavailable')
  })
})

describe('a run whose scope names a person who is no longer its requester', () => {
  it('is offered neither an integration’s tools nor the remote MCP tools', async () => {
    const w = await world(db)
    await orgZed(w)
    const fake = await remoteServer(w)
    const tools = await integrationTools(
      toolCtx(w, 'member', { requester: false, can: () => false }),
      { fetch: fake.fetch }
    )
    expect(names(tools)).toEqual([])
  })

  it('while a run nobody requested still has both, on the organisation’s connection', async () => {
    const w = await world(db)
    await orgZed(w)
    const fake = await remoteServer(w)
    const tools = await integrationTools(toolCtx(w, null), { fetch: fake.fetch })
    expect(names(tools)).toEqual(expect.arrayContaining(['zed_list_things', 'acme_search']))
  })
})
