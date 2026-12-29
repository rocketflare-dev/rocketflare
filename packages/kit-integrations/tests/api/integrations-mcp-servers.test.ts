/**
 * Remote MCP servers end to end, against the in-process fake (`integrations-mcp-fake.ts`, shaped
 * like the kit's own MCP server): the organisation's policy, an admin adding, refreshing, choosing
 * how each tool may be used and removing a server, connecting by API key and by OAuth (discovery, the app's client
 * metadata document as its client id, PKCE, the resource indicator, a registration only when the
 * server requires one), a 401 refreshed once, the URL guard on everything discovered, health, the
 * abilities and tenant isolation.
 */
import {
  activityEvents,
  integrationConnections,
  integrationCredentials,
  integrationDailyCounters,
  integrationMcpConnectionToolChoices,
  integrationMcpServers,
  integrationMcpToolExposures,
} from '@kit-app/db/schema'
import type { AddIntegrationMcpServerRequest } from '@rocketflare/kit-contracts/integrations'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { finishCallback } from '../../src/callback'
import { accessTokenFor } from '../../src/client/tokens'
import type { IntegrationsScope } from '../../src/connections'
import { readCredentials } from '../../src/internal/credentials'
import { testConnectionAs } from '../../src/management'
import {
  addMcpServerAs,
  clientMetadataDocument,
  getMcpPolicyAs,
  listMcpServersAs,
  listMcpToolsAs,
  mcpRegistered,
  mcpSessionFor,
  refreshMcpToolsAs,
  removeMcpServerAs,
  resolveMcpConnection,
  updateMcpPolicyAs,
  updateMcpServerAs,
  updateMcpToolsAs,
  withFreshMcpTools,
} from '../../src/mcp'
import { completeMcpConnectAs, startMcpConnectionAs } from '../../src/mcp-connect'
import { updateMyMcpToolsAs } from '../../src/mcp-personal'
import { probeConnection } from '../../src/probe'
import {
  answering,
  fakeMcpServer,
  ISSUER,
  ISSUER_2,
  MCP_URL,
  REGISTER_URL,
  REGISTER_URL_2,
  TOKEN_URL,
  TOKEN_URL_2,
} from './integrations-mcp-fake'
import { recordingTracer } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

/** A public https address, so the app's client metadata document can be its client id. */
const APP = { ...cfgZ, APP_URL: 'https://app.example.com' } as IntegrationsScope['cfg']
const CLIENT_ID = 'https://app.example.com/api/integrations/client-metadata.json'
const REDIRECT = 'https://app.example.com/api/integrations/callback'

type Fake = ReturnType<typeof fakeMcpServer>
type Who = keyof World['people']

function as(w: World, who: Who, server?: Fake, extra: Partial<IntegrationsScope> = {}) {
  return scopeIn(w, who, [], {
    cfg: APP,
    ...(server ? { client: { fetch: server.fetch } } : {}),
    ...extra,
  })
}

async function allow(w: World, mcpServers: 'off' | 'trusted_only' | 'any' = 'any') {
  await updateMcpPolicyAs(as(w, 'admin'), { mcpServers })
}

function body(over: Partial<AddIntegrationMcpServerRequest> = {}): AddIntegrationMcpServerRequest {
  return {
    slug: 'acme',
    title: 'Acme',
    url: MCP_URL,
    auth: { kind: 'none' },
    ownership: 'org',
    ...over,
  }
}

/** The requests to the MCP endpoint itself (not its sign-in or its logo). */
const mcpCalls = (server: Fake) => server.calls.filter(c => c.url.href === MCP_URL)

async function code(run: () => Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await run()
  } catch (error) {
    const e = error as { statusCode?: number; code?: string }
    return { status: e.statusCode ?? 0, code: e.code }
  }
  return { status: 200 }
}

async function s256(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

async function connectionsOf(w: World, serverId: string) {
  return db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, w.tenant.id),
        eq(integrationConnections.mcpServerId, serverId)
      )
    )
}

/** An OAuth server connected for the organisation, through the start and the callback. */
async function oauthConnected(w: World, server: Fake) {
  await allow(w)
  const added = await addMcpServerAs(answering(as(w, 'admin')), body({ auth: { kind: 'oauth2' } }))
  const started = await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
  if (started.kind !== 'redirect') throw new Error('expected a redirect')
  const url = new URL(started.url)
  const where = await finishCallback(
    as(w, 'admin', server),
    { state: url.searchParams.get('state') as string, code: 'code-1', iss: ISSUER },
    APP
  )
  return { added, url, where }
}

describe('the organisation’s policy', () => {
  it('defaults to off, and off refuses every server; every tool asks first adds one', async () => {
    const w = await world(db)
    expect((await getMcpPolicyAs(as(w, 'member'))).mcpServers).toBe('off')
    expect(await code(() => addMcpServerAs(answering(as(w, 'admin')), body()))).toEqual({
      status: 409,
      code: 'mcp_policy_refused',
    })
    await allow(w, 'trusted_only')
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    expect(added).toMatchObject({ slug: 'acme', logo: null, exposedToolCount: 0 })
    expect((await getMcpPolicyAs(as(w, 'member'))).mcpServers).toBe('trusted_only')
  })
})

describe('who may manage a server', () => {
  it('a member cannot add a server, change its tools or the policy, nor see its picker', async () => {
    const w = await world(db)
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    const member = as(w, 'member')
    for (const run of [
      // A server that would connect nobody: only the ability to add stands in the way.
      () =>
        addMcpServerAs(member, body({ slug: 'other', auth: { kind: 'api_key', place: 'bearer' } })),
      () => updateMcpToolsAs(member, added.id, { tools: [{ name: 'tool_1', approval: 'allow' }] }),
      () => updateMcpPolicyAs(member, { mcpServers: 'off' }),
      () => listMcpToolsAs(member, added.id),
      () => refreshMcpToolsAs(member, added.id),
      () => removeMcpServerAs(member, added.id),
    ]) {
      expect((await code(run)).status).toBe(403)
    }
    expect((await listMcpServersAs(as(w, 'admin'))).items.map(s => s.slug)).toEqual(['acme'])
  })

  it('the service checks the address and the slug again, whatever the route did', async () => {
    const w = await world(db)
    await allow(w)
    for (const url of [
      'http://mcp.acme.example.com/mcp',
      'https://10.0.0.1/mcp',
      'https://localhost/mcp',
      'https://mcp.acme.example.com:8443/mcp',
    ]) {
      expect(
        (await code(() => addMcpServerAs(answering(as(w, 'admin')), body({ url })))).status
      ).toBe(400)
    }
    await addMcpServerAs(answering(as(w, 'admin')), body())
    expect(await code(() => addMcpServerAs(answering(as(w, 'admin')), body()))).toEqual({
      status: 409,
      code: 'mcp_slug_taken',
    })
    // An integration the app declares names its tools with its id: a server may not take it.
    expect(
      await code(() => addMcpServerAs(answering(as(w, 'admin')), body({ slug: 'zed' })))
    ).toEqual({
      status: 409,
      code: 'mcp_slug_taken',
    })
  })

  it('a member lists only servers with a tool on while the policy is on; an admin lists all', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    expect((await listMcpServersAs(as(w, 'member'))).items).toEqual([])
    // Listed, its tools start on: the member may use it.
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect((await listMcpServersAs(as(w, 'member'))).items.map(s => s.slug)).toEqual(['acme'])
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: ['tool_1', 'tool_2', 'tool_3'].map(name => ({ name, approval: 'off' as const })),
    })
    expect((await listMcpServersAs(as(w, 'member'))).items).toEqual([])
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_1', approval: 'ask' }],
    })
    expect((await listMcpServersAs(as(w, 'member'))).items.map(s => s.slug)).toEqual(['acme'])
    await allow(w, 'trusted_only')
    expect((await listMcpServersAs(as(w, 'member'))).items.map(s => s.slug)).toEqual(['acme'])
    await allow(w, 'off')
    expect((await listMcpServersAs(as(w, 'member'))).items).toEqual([])
    expect((await listMcpServersAs(as(w, 'admin'))).items.map(s => s.exposedToolCount)).toEqual([1])
  })
})

describe('tools', () => {
  it('a refresh caches every page; choices and overrides are kept across refreshes and audited', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ pageSize: 2 })
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    const listed = await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect(listed.tools.map(t => [t.name, t.approval, t.effectiveSideEffects])).toEqual([
      ['tool_1', 'allow', 'read'],
      ['tool_2', 'ask', 'write'],
      ['tool_3', 'allow', 'read'],
    ])
    const after = await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [
        { name: 'tool_1', sideEffects: 'write' },
        { name: 'tool_2', approval: 'off' },
      ],
    })
    // tool_1 now writes, and nobody chose to let that run unasked: it asks.
    expect(after.tools.map(t => [t.name, t.approval, t.effectiveSideEffects])).toEqual([
      ['tool_1', 'ask', 'write'],
      ['tool_2', 'off', 'write'],
      ['tool_3', 'allow', 'read'],
    ])
    expect(
      await code(() =>
        updateMcpToolsAs(as(w, 'admin'), added.id, {
          tools: [{ name: 'never_listed', approval: 'allow' }],
        })
      )
    ).toEqual({ status: 400, code: 'unknown_tool' })
    // The server drops a tool: the decision is kept, and named as missing.
    server.options.tools = server.options.tools?.filter(t => t.name !== 'tool_3')
    const again = await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect(again.missing).toEqual(['tool_3'])
    expect(again.server.exposedToolCount).toBe(1)

    const audit = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.mcp_exposure_changed')
        )
      )
      .orderBy(activityEvents.createdAt)
    expect(audit.map(a => (a.metadata as { server: unknown }).server)).toEqual(['added', null])
    expect((audit[1]?.metadata as { tools?: unknown } | undefined)?.tools).toEqual([
      {
        name: 'tool_1',
        before: { approval: 'allow', sideEffects: null },
        after: { approval: 'ask', sideEffects: 'write' },
      },
      {
        name: 'tool_2',
        before: { approval: 'ask', sideEffects: null },
        after: { approval: 'off', sideEffects: null },
      },
    ])
  })

  it('removing a server removes its connections, their credentials and its decisions, and says what they were', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['k-1']) } })
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'api_key', place: 'bearer' }, apiKey: 'k-1' })
    )
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_2', approval: 'off' }],
    })
    const [connection] = await connectionsOf(w, added.id)
    await removeMcpServerAs(as(w, 'admin'), added.id)
    expect(await connectionsOf(w, added.id)).toEqual([])
    expect(
      await db
        .select()
        .from(integrationCredentials)
        .where(eq(integrationCredentials.connectionId, connection?.id as string))
    ).toEqual([])
    const [last] = (
      await db
        .select()
        .from(activityEvents)
        .where(
          and(
            eq(activityEvents.tenantId, w.tenant.id),
            eq(activityEvents.type, 'integration.mcp_exposure_changed')
          )
        )
        .orderBy(activityEvents.createdAt)
    ).slice(-1)
    expect(last?.metadata).toMatchObject({ server: 'removed' })
    expect(
      Object.fromEntries(
        (
          (last as { metadata: unknown }).metadata as {
            tools: { name: string; before: { approval: string } }[]
          }
        ).tools.map(t => [t.name, t.before.approval])
      )
    ).toEqual({ tool_1: 'allow', tool_2: 'off', tool_3: 'allow' })
  })
})

describe('editing a server', () => {
  async function serverRow(id: string) {
    const [row] = await db
      .select()
      .from(integrationMcpServers)
      .where(eq(integrationMcpServers.id, id))
    return row as typeof integrationMcpServers.$inferSelect
  }

  async function lastEdit(w: World) {
    const rows = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.mcp_exposure_changed')
        )
      )
      .orderBy(activityEvents.createdAt)
    return rows.filter(r => (r.metadata as { server?: string }).server === 'edited').at(-1)
  }

  /** A server the organisation and a member are both connected to, its tools listed and chosen. */
  async function connectedServer(w: World, server: Fake) {
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body({ ownership: 'both' }))
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_2', approval: 'off' }],
    })
    await startMcpConnectionAs(as(w, 'member', server), added.id, { owner: 'user' })
    const own = (await connectionsOf(w, added.id)).find(c => c.ownerType === 'user')
    await updateMyMcpToolsAs(as(w, 'member'), own?.id as string, {
      tools: [{ name: 'tool_1', approval: 'off' }],
    })
    return added
  }

  async function choicesOf(w: World, connectionIds: string[]) {
    const rows = await db
      .select()
      .from(integrationMcpConnectionToolChoices)
      .where(eq(integrationMcpConnectionToolChoices.tenantId, w.tenant.id))
    return rows.filter(r => connectionIds.includes(r.connectionId))
  }

  it('a new name keeps its connections, its tools and every choice, and keeps its slug', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    const added = await connectedServer(w, server)
    const before = await connectionsOf(w, added.id)
    const calls = server.calls.length
    const edited = await updateMcpServerAs(as(w, 'admin', server), added.id, { title: 'Acme CRM' })
    expect(edited).toMatchObject({ title: 'Acme CRM', slug: 'acme', url: MCP_URL, toolCount: 3 })
    expect(server.calls.length).toBe(calls)
    expect((await connectionsOf(w, added.id)).map(c => c.id).sort()).toEqual(
      before.map(c => c.id).sort()
    )
    expect(
      await choicesOf(
        w,
        before.map(c => c.id)
      )
    ).toHaveLength(1)
    const tools = await listMcpToolsAs(as(w, 'admin'), added.id)
    expect(tools.tools.find(t => t.name === 'tool_2')?.approval).toBe('off')
    expect((await lastEdit(w))?.metadata).toMatchObject({ fields: ['title'], tools: [] })
  })

  it('a new address signs everyone out: connections, credentials, choices and what was found go', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    const added = await connectedServer(w, server)
    const before = await connectionsOf(w, added.id)
    expect(before.length).toBe(2)
    const other = 'https://mcp.acme.example.dev/mcp'
    const edited = await updateMcpServerAs(as(w, 'admin', server), added.id, { url: `${other}/` })
    expect(edited).toMatchObject({ url: other, slug: 'acme', toolCount: 0, toolsFetchedAt: null })
    // Something answered the new address first: the fake's 404 is an answer.
    expect(server.calls.some(c => c.url.href === other && c.method === 'HEAD')).toBe(true)
    const after = await connectionsOf(w, added.id)
    // An organisation server with no sign-in is connected again at once, as the add does.
    expect(after.map(c => c.ownerType)).toEqual(['org'])
    expect(before.map(c => c.id)).not.toContain(after[0]?.id)
    const creds = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.tenantId, w.tenant.id))
    expect(creds.filter(c => before.some(b => b.id === c.connectionId))).toEqual([])
    expect(
      await choicesOf(
        w,
        before.map(c => c.id)
      )
    ).toEqual([])
    const exposures = await db
      .select()
      .from(integrationMcpToolExposures)
      .where(
        and(
          eq(integrationMcpToolExposures.tenantId, w.tenant.id),
          eq(integrationMcpToolExposures.serverId, added.id)
        )
      )
    expect(exposures).toEqual([])
    const row = await serverRow(added.id)
    expect(row).toMatchObject({
      tools: [],
      toolsCache: null,
      protocol: null,
      oauth: null,
      oauthClientEnc: null,
      logo: null,
    })
    const audit = (await lastEdit(w))?.metadata as {
      fields: string[]
      tools: { name: string; after: unknown }[]
    }
    expect(audit.fields).toEqual(['url'])
    expect(audit.tools.map(t => t.name).sort()).toEqual(['tool_1', 'tool_2', 'tool_3'])
    expect(audit.tools.every(t => t.after === null)).toBe(true)
  })

  it('a new kind of sign-in clears the OAuth discovery and its connections; a key’s place alone does not', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['access-1']) } })
    const { added } = await oauthConnected(w, server)
    expect((await serverRow(added.id)).oauth).not.toBeNull()
    await updateMcpServerAs(as(w, 'admin', server), added.id, {
      auth: { kind: 'api_key', place: 'bearer' },
    })
    expect(await connectionsOf(w, added.id)).toEqual([])
    expect((await serverRow(added.id)).oauth).toBeNull()
    // The old sign-in was revoked at the server it was made with, best effort.
    expect(server.calls.some(c => c.url.pathname === '/oauth/revoke')).toBe(true)

    const keyed = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ slug: 'keyed', auth: { kind: 'api_key', place: 'bearer' }, apiKey: 'k-1' })
    )
    await updateMcpServerAs(as(w, 'admin'), keyed.id, {
      auth: { kind: 'api_key', place: 'header', headerName: 'X-Acme-Key' },
    })
    expect(await connectionsOf(w, keyed.id)).toHaveLength(1)
  })

  it('a revocation that fails never blocks the change', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['access-1']) } })
    const { added } = await oauthConnected(w, server)
    const failing = (async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname === '/oauth/revoke') throw new TypeError('refused')
      return server.fetch(input, init)
    }) as typeof fetch
    await updateMcpServerAs(as(w, 'admin', undefined, { client: { fetch: failing } }), added.id, {
      url: 'https://mcp.acme.example.dev/mcp',
    })
    expect(await connectionsOf(w, added.id)).toEqual([])
  })

  it('an address nothing answers is refused, on add and on edit, and changes nothing', async () => {
    const w = await world(db)
    await allow(w)
    const refused = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const failing = as(w, 'admin', undefined, { client: { fetch: refused } })
    const attempt = await code(() => addMcpServerAs(failing, body()))
    expect(attempt).toEqual({ status: 422, code: 'mcp_server_unreachable' })
    expect((await listMcpServersAs(as(w, 'admin'))).items).toEqual([])
    try {
      await addMcpServerAs(failing, body())
    } catch (error) {
      expect((error as Error).message).toBe(
        'Nothing answered at mcp.acme.example.com. Check the address.'
      )
    }
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    expect(
      await code(() => updateMcpServerAs(failing, added.id, { url: 'https://crm.example.com/mcp' }))
    ).toEqual({ status: 422, code: 'mcp_server_unreachable' })
    expect((await serverRow(added.id)).url).toBe(MCP_URL)
    expect(await connectionsOf(w, added.id)).toHaveLength(1)
    // A name alone asks nothing of the server.
    expect((await updateMcpServerAs(failing, added.id, { title: 'Acme 2' })).title).toBe('Acme 2')
  })

  it('an address that answers 401 is accepted', async () => {
    const w = await world(db)
    await allow(w)
    const unauthorised = (async () =>
      new Response('{"error":"invalid_token"}', { status: 401 })) as unknown as typeof fetch
    const added = await addMcpServerAs(
      as(w, 'admin', undefined, { client: { fetch: unauthorised } }),
      body({ auth: { kind: 'oauth2' } })
    )
    expect(added.url).toBe(MCP_URL)
  })

  it('a member is refused 403, another organisation 404, and a bad address 400', async () => {
    const a = await world(db)
    const b = await world(db)
    await allow(a)
    await allow(b)
    const added = await addMcpServerAs(answering(as(a, 'admin')), body())
    expect(
      (await code(() => updateMcpServerAs(as(a, 'member'), added.id, { title: 'x' }))).status
    ).toBe(403)
    const theirs = answering(as(b, 'admin'))
    const missing = await code(() => updateMcpServerAs(theirs, added.id, { title: 'x' }))
    expect(missing.status).toBe(404)
    expect(
      (
        await code(() =>
          updateMcpServerAs(answering(as(a, 'admin')), added.id, { url: 'http://x.com' })
        )
      ).status
    ).toBe(400)
    expect((await serverRow(added.id)).title).toBe('Acme')
  })
})

describe('foundation', () => {
  it('R1 a remote MCP server is an ordinary connection of the foundation: its key sealed in the vault, its calls counted, its health the Test button', async () => {
    const w = await world(db)
    const server = fakeMcpServer({
      accepts: { kind: 'header', name: 'x-acme-key', keys: new Set(['acme-key-1']) },
    })
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({
        auth: { kind: 'api_key', place: 'header', headerName: 'X-Acme-Key' },
        apiKey: 'acme-key-1',
      })
    )
    const [connection] = await connectionsOf(w, added.id)
    expect(connection).toMatchObject({ integrationId: 'mcp', ownerType: 'org', slot: added.id })
    // The key is in the vault, sealed; no column of the server or the connection holds it.
    const stored = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, connection?.id as string))
    expect(stored.map(c => c.name)).toEqual(['apiKey'])
    const [serverRow] = await db
      .select()
      .from(integrationMcpServers)
      .where(eq(integrationMcpServers.id, added.id))
    expect(JSON.stringify([stored, serverRow, connection])).not.toContain('acme-key-1')

    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect(mcpCalls(server).at(-1)?.headers.get('x-acme-key')).toBe('acme-key-1')
    const [counted] = await db
      .select()
      .from(integrationDailyCounters)
      .where(eq(integrationDailyCounters.connectionId, connection?.id as string))
    // server/discover, tools/list: each a call of the connection.
    expect(counted?.calls).toBe(2)

    expect((await testConnectionAs(as(w, 'admin', server), connection?.id as string)).state).toBe(
      'healthy'
    )
    server.options.accepts = { kind: 'header', name: 'x-acme-key', keys: new Set(['rotated']) }
    expect((await testConnectionAs(as(w, 'admin', server), connection?.id as string)).state).toBe(
      'needs_reconnect'
    )
    // A member connecting their own key, which the server refuses, gets no connection.
    server.options.accepts = { kind: 'header', name: 'x-acme-key', keys: new Set(['org-key']) }
    const personal = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({
        slug: 'personal',
        ownership: 'both',
        auth: { kind: 'api_key', place: 'header', headerName: 'X-Acme-Key' },
        apiKey: 'org-key',
      })
    )
    await refreshMcpToolsAs(as(w, 'admin', server), personal.id)
    await updateMcpToolsAs(as(w, 'admin'), personal.id, {
      tools: [{ name: 'tool_1', approval: 'allow' }],
    })
    expect(
      await code(() =>
        startMcpConnectionAs(as(w, 'member', server), personal.id, {
          owner: 'user',
          apiKey: 'wrong',
        })
      )
    ).toEqual({ status: 422, code: 'credential_refused' })
    expect((await connectionsOf(w, personal.id)).map(c => c.ownerType)).toEqual(['org'])
  })

  it('R3 a server’s calls record who they ran as, on every span, and every change names who made it', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    const { tracer, spans } = recordingTracer()
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    await refreshMcpToolsAs(
      as(w, 'admin', server, { client: { fetch: server.fetch, tracer } }),
      added.id
    )
    const fetches = spans.filter(s => s.name === 'integration.fetch mcp')
    expect(fetches.length).toBeGreaterThanOrEqual(2)
    for (const span of fetches) {
      expect(span.attributes).toMatchObject({
        'user.id': w.people.admin.id,
        'rocketflare.tenant_id': w.tenant.id,
        'rocketflare.integration.id': 'mcp',
        'rocketflare.integration.acting_as': 'person',
      })
    }
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_1', approval: 'off' }],
    })
    const rows = await db
      .select()
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.tenantId, w.tenant.id),
          eq(activityEvents.type, 'integration.mcp_exposure_changed')
        )
      )
      .orderBy(activityEvents.createdAt)
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row).toMatchObject({ userId: w.people.admin.id, actorKind: 'person' })
    }
  })
})

describe('OAuth', () => {
  it('discovers the sign-in, names the app by its metadata document, sends PKCE and the resource, and connects through the callback', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['access-1']) } })
    const { added, url, where } = await oauthConnected(w, server)
    expect(url.origin + url.pathname).toBe(`${ISSUER}/oauth/authorize`)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge_method: 'S256',
      resource: MCP_URL,
      scope: 'mcp:tools',
    })
    expect(where).toBe('/settings/integrations?connected=mcp')
    // Discovery: the 401's challenge, the resource metadata, the issuer's metadata. No registration.
    expect(server.calls.some(c => c.url.href === REGISTER_URL)).toBe(false)
    const token = server.calls.find(c => c.url.href === TOKEN_URL)
    const form = new URLSearchParams(token?.body ?? '')
    expect(Object.fromEntries(form)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      resource: MCP_URL,
    })
    expect(await s256(form.get('code_verifier') as string)).toBe(
      url.searchParams.get('code_challenge')
    )
    const [connection] = await connectionsOf(w, added.id)
    const opened = await readCredentials(db as never, APP, {
      tenantId: w.tenant.id,
      connectionId: connection?.id as string,
    })
    expect(opened.values.access).toBe('access-1')
    // The connection works: its token goes to the server, and only there.
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect(mcpCalls(server).at(-1)?.headers.get('authorization')).toBe('Bearer access-1')
  })

  it('the app’s client metadata document names the app’s own callback, and is dark without integrations', () => {
    const doc = clientMetadataDocument(
      { ...APP, FEATURES_ENABLED: ['integrations'] } as IntegrationsScope['cfg'],
      []
    )
    expect(doc).toEqual({
      client_id: CLIENT_ID,
      client_name: APP.APP_NAME,
      client_uri: 'https://app.example.com/',
      redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    })
    expect(() =>
      clientMetadataDocument(
        { ...APP, FEATURES_DISABLED: ['integrations'] } as IntegrationsScope['cfg'],
        []
      )
    ).toThrow(expect.objectContaining({ statusCode: 404, code: 'feature_disabled' }))
  })

  it('a 401 leads to one refresh, with the resource, and one retry', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['access-1']) } })
    const { added } = await oauthConnected(w, server)
    server.options.accepts = { kind: 'bearer', tokens: new Set(['access-2']) }
    server.options.token = form =>
      new Response(
        JSON.stringify(
          form.get('grant_type') === 'refresh_token'
            ? { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 }
            : { error: 'invalid_grant' }
        ),
        { headers: { 'content-type': 'application/json' } }
      )
    const before = server.calls.length
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    const after = server.calls.slice(before)
    const refreshes = after.filter(c => c.url.href === TOKEN_URL)
    expect(refreshes).toHaveLength(1)
    expect(Object.fromEntries(new URLSearchParams(refreshes[0]?.body ?? ''))).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: CLIENT_ID,
      resource: MCP_URL,
    })
    // The same request twice: refused with the old token, then retried once with the new one.
    // (Connecting already listed the tools, so the server's era is known and no probe comes first.)
    const first = after.filter(c => c.url.href === MCP_URL).slice(0, 2)
    expect(first[0]?.rpc).toBe(first[1]?.rpc)
    expect(first.map(c => c.headers.get('authorization'))).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])
  })

  it('registers the app only when the server takes no metadata document and requires a registration, and keeps the client sealed', async () => {
    const w = await world(db)
    // Takes both: the document wins and nothing is registered.
    const both = fakeMcpServer({ asMeta: { registration_endpoint: REGISTER_URL } })
    await oauthConnected(w, both)
    expect(both.calls.some(c => c.url.href === REGISTER_URL)).toBe(false)

    const w2 = await world(db)
    const dcr = fakeMcpServer({
      asMeta: { client_id_metadata_document_supported: false, registration_endpoint: REGISTER_URL },
    })
    const { added, url } = await oauthConnected(w2, dcr)
    expect(url.searchParams.get('client_id')).toBe('registered-client-1')
    const registrations = dcr.calls.filter(c => c.url.href === REGISTER_URL)
    expect(registrations).toHaveLength(1)
    expect(JSON.parse(registrations[0]?.body as string)).toMatchObject({
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
    })
    const [row] = await db
      .select()
      .from(integrationMcpServers)
      .where(eq(integrationMcpServers.id, added.id))
    expect(row?.oauthClientEnc).toBeTruthy()
    expect(row?.oauthClientEnc).not.toContain('registered-secret-1')
    expect(row?.oauthClientEnc).not.toContain('registered-client-1')
    const form = new URLSearchParams(dcr.calls.find(c => c.url.href === TOKEN_URL)?.body ?? '')
    expect(form.get('client_id')).toBe('registered-client-1')
    expect(form.get('client_secret')).toBe('registered-secret-1')
    // A second sign-in reuses the registration.
    await startMcpConnectionAs(as(w2, 'admin', dcr), added.id, { owner: 'org' })
    expect(dcr.calls.filter(c => c.url.href === REGISTER_URL)).toHaveLength(1)

    const w3 = await world(db)
    const neither = fakeMcpServer({ asMeta: { client_id_metadata_document_supported: false } })
    await allow(w3)
    const plain = await addMcpServerAs(
      answering(as(w3, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    expect(
      await code(() => startMcpConnectionAs(as(w3, 'admin', neither), plain.id, { owner: 'org' }))
    ).toEqual({ status: 502, code: 'mcp_sign_in_unavailable' })
  })

  it.each([
    [
      'an authorization server on a private address',
      { prm: { authorization_servers: ['https://10.0.0.1'] } },
      '10.0.0.1',
    ],
    [
      'resource metadata on another host',
      {
        challengeMetadataUrl: 'https://evil.example.net/.well-known/oauth-protected-resource',
        accepts: { kind: 'bearer', tokens: new Set(['t']) },
      },
      'evil.example.net',
    ],
    [
      'a token endpoint over http',
      { asMeta: { token_endpoint: 'http://auth.acme.example.com/oauth/token' } },
      null,
    ],
    [
      'a token endpoint on localhost',
      { asMeta: { token_endpoint: 'https://localhost/oauth/token' } },
      'localhost',
    ],
    ['metadata naming another issuer', { asMeta: { issuer: 'https://other.example.com' } }, null],
    ['a resource on another origin', { prm: { resource: 'https://other.example.com/mcp' } }, null],
  ])('a discovered URL off the guard is refused: %s', async (_name, options, host) => {
    const w = await world(db)
    const server = fakeMcpServer(options as never)
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    expect(
      await code(() => startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' }))
    ).toEqual({ status: 502, code: 'mcp_sign_in_unavailable' })
    if (host) expect(server.calls.some(c => c.url.hostname === host)).toBe(false)
    const [row] = await db
      .select()
      .from(integrationMcpServers)
      .where(eq(integrationMcpServers.id, added.id))
    expect(row?.oauth).toBeNull()
  })

  it('the callback refuses another person’s sign-in, and an issuer other than the one discovered', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' }, ownership: 'both' })
    )
    const started = await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
    const state = new URL((started as { url: string }).url).searchParams.get('state') as string
    expect(
      (
        await code(() =>
          completeMcpConnectAs(as(w, 'member', server), { state, params: { code: 'c' } })
        )
      ).status
    ).toBe(403)
    expect(
      await code(() =>
        completeMcpConnectAs(as(w, 'admin', server), {
          state,
          params: { code: 'c', iss: 'https://evil.example.net' },
        })
      )
    ).toEqual({ status: 400, code: 'invalid_state' })
    expect(server.calls.some(c => c.url.href === TOKEN_URL)).toBe(false)
  })
})

describe('tenant isolation', () => {
  it('another organisation cannot see, use, change or remove a server, nor its tools', async () => {
    const a = await world(db)
    const b = await world(db)
    const server = fakeMcpServer()
    await allow(a)
    await allow(b)
    const added = await addMcpServerAs(answering(as(a, 'admin')), body())
    await refreshMcpToolsAs(as(a, 'admin', server), added.id)
    await updateMcpToolsAs(as(a, 'admin'), added.id, {
      tools: [{ name: 'tool_1', approval: 'allow' }],
    })
    expect((await listMcpServersAs(as(b, 'admin'))).items).toEqual([])
    expect((await listMcpServersAs(as(b, 'member'))).items).toEqual([])
    const theirs = as(b, 'admin', server)
    for (const run of [
      () => listMcpToolsAs(theirs, added.id),
      () => refreshMcpToolsAs(theirs, added.id),
      () =>
        updateMcpToolsAs(theirs, added.id, {
          tools: [{ name: 'tool_1', approval: 'off' }],
        }),
      () => startMcpConnectionAs(theirs, added.id, { owner: 'org' }),
      () => removeMcpServerAs(theirs, added.id),
    ]) {
      expect((await code(run)).status).toBe(404)
    }
    // B's own server may take the same slug: slugs are unique per organisation.
    expect((await addMcpServerAs(answering(as(b, 'admin')), body())).slug).toBe('acme')
    expect((await listMcpToolsAs(as(a, 'admin'), added.id)).server.exposedToolCount).toBe(3)
  })
})

describe('health', () => {
  it('the scheduled probe opens a session (server/discover; initialize on a 2025 server), run as the system and never as the connection’s owner', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ era: 'legacy' })
    const { tracer, spans } = recordingTracer()
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    const [row] = await connectionsOf(w, added.id)
    const env = { db: db as never, cfg: APP, units: [], fetch: server.fetch, tracer }
    const actor = systemActor('kit-integrations')
    expect(await probeConnection(env, row as never, { scheduled: actor })).toEqual({ ok: true })
    expect(server.rpcs()).toEqual(['server/discover', 'initialize', 'notifications/initialized'])
    for (const span of spans.filter(s => s.name === 'integration.fetch mcp')) {
      expect(span.attributes['rocketflare.integration.acting_as']).toBe('system:kit-integrations')
      expect(span.attributes['user.id']).toBeUndefined()
    }
    server.options.hang = true
    const verdict = await probeConnection({ ...env, mcpLimits: { timeoutMs: 50 } }, row as never, {
      scheduled: actor,
    })
    expect(verdict).toMatchObject({ ok: false, code: 'mcp_unreachable' })
  })
})

describe('MCP 2026-07-28', () => {
  async function serverRow(id: string) {
    const [row] = await db
      .select()
      .from(integrationMcpServers)
      .where(eq(integrationMcpServers.id, id))
    return row as typeof integrationMcpServers.$inferSelect
  }

  it('the era a server answered in is kept on its row, so a later call does not probe again', async () => {
    for (const era of ['modern', 'legacy'] as const) {
      const w = await world(db)
      const server = fakeMcpServer({ era })
      await allow(w)
      const added = await addMcpServerAs(answering(as(w, 'admin')), body())
      await refreshMcpToolsAs(as(w, 'admin', server), added.id)
      expect((await serverRow(added.id)).protocol).toMatchObject({
        era,
        version: era === 'modern' ? '2026-07-28' : '2025-11-25',
      })
      // A later call over a new session (Check for new tools asks the server who it is again, for
      // its icons; a call does not).
      const row = await serverRow(added.id)
      const env = { db: db as never, cfg: APP, units: [], fetch: server.fetch }
      const acting = { actor: systemActor('kit-integrations'), userId: null, actingAs: 'system' }
      const connection = await resolveMcpConnection(env, row, acting as never)
      const before = server.rpcs().length
      await mcpSessionFor(env as never, row, connection as never, acting as never).listTools()
      expect(server.rpcs().slice(before)).toEqual(
        era === 'modern'
          ? ['tools/list']
          : ['initialize', 'notifications/initialized', 'tools/list']
      )
    }
  })

  it('RFC 9207: the redirect’s iss is checked against the issuer the sign-in recorded, before the code goes anywhere', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    const start = async () => {
      const started = await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
      return new URL((started as { url: string }).url).searchParams.get('state') as string
    }
    const tokenCalls = () => server.calls.filter(c => c.url.href === TOKEN_URL).length
    // The server advertises iss: a redirect without it, or with it changed in any way, is refused.
    for (const iss of [undefined, `${ISSUER}/`, ISSUER.toUpperCase(), 'https://evil.example.net']) {
      const state = await start()
      expect(
        await code(() =>
          completeMcpConnectAs(as(w, 'admin', server), {
            state,
            params: { code: 'c', ...(iss === undefined ? {} : { iss }) },
          })
        )
      ).toEqual({ status: 400, code: 'invalid_state' })
    }
    // An error from the wrong issuer is not acted on: not shown as the person declining.
    const errored = await finishCallback(
      as(w, 'admin', server),
      { state: await start(), error: 'access_denied', iss: 'https://evil.example.net' },
      APP
    )
    expect(errored).toContain('integration_error=invalid_state')
    expect(tokenCalls()).toBe(0)

    // A server that does not advertise it: no iss proceeds, a wrong one is still refused.
    server.options.asMeta = { authorization_response_iss_parameter_supported: false }
    const quiet = await start()
    const wrong = await start()
    expect(
      await code(() =>
        completeMcpConnectAs(as(w, 'admin', server), {
          state: wrong,
          params: { code: 'c', iss: 'https://evil.example.net' },
        })
      )
    ).toEqual({ status: 400, code: 'invalid_state' })
    expect(tokenCalls()).toBe(0)
    await completeMcpConnectAs(as(w, 'admin', server), { state: quiet, params: { code: 'c' } })
    expect(tokenCalls()).toBe(1)
  })

  it('registered clients and grants are kept per issuer, and never reused with another authorization server', async () => {
    const w = await world(db)
    // Each authorization server takes no metadata document, and registers clients of its own.
    const withRegistration = (issuer: string) => ({
      client_id_metadata_document_supported: false,
      registration_endpoint: `${issuer}/oauth/register`,
    })
    const server = fakeMcpServer({
      accepts: { kind: 'bearer', tokens: new Set(['access-1']) },
      asMeta: withRegistration(ISSUER),
    })
    const { added, url } = await oauthConnected(w, server)
    expect(url.searchParams.get('client_id')).toBe('registered-client-1')
    const registration = JSON.parse(
      server.calls.find(c => c.url.href === REGISTER_URL)?.body as string
    )
    // OpenID registration's application_type: a web app on a public host.
    expect(registration.application_type).toBe('web')

    // The resource now names another authorization server.
    server.options.prm = { authorization_servers: [ISSUER_2] }
    server.options.asMeta = withRegistration(ISSUER_2)
    const moved = await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
    const movedUrl = new URL((moved as { url: string }).url)
    expect(movedUrl.origin).toBe(ISSUER_2)
    expect(movedUrl.searchParams.get('client_id')).toBe('registered-client-2')
    expect(server.calls.filter(c => c.url.href === REGISTER_URL_2)).toHaveLength(1)
    // Nothing of the first authorization server's client reached the second.
    for (const call of server.calls.filter(c => c.url.origin === ISSUER_2)) {
      expect(`${call.url.href} ${call.body ?? ''}`).not.toContain('registered-client-1')
      expect(`${call.url.href} ${call.body ?? ''}`).not.toContain('registered-secret-1')
    }

    // The organisation's grant came from the first issuer: a refresh never takes it to the second.
    const row = await serverRow(added.id)
    const [connection] = await connectionsOf(w, added.id)
    await expect(
      accessTokenFor(
        { db: db as never, cfg: APP, units: [], fetch: server.fetch },
        mcpRegistered(APP, row),
        connection as never,
        { force: true }
      )
    ).rejects.toMatchObject({ code: 'needs_reconnect' })
    expect(server.calls.some(c => c.url.href === TOKEN_URL_2)).toBe(false)
    const [flagged] = await connectionsOf(w, added.id)
    expect(flagged?.lastProblem).toMatchObject({ code: 'issuer_changed' })

    // Back to the first: its own registration is used again, not a new one.
    server.options.prm = {}
    server.options.asMeta = withRegistration(ISSUER)
    const back = await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
    expect(new URL((back as { url: string }).url).searchParams.get('client_id')).toBe(
      'registered-client-1'
    )
    expect(server.calls.filter(c => c.url.href === REGISTER_URL)).toHaveLength(1)
  })

  it('a sign-in started with one issuer is refused at the callback once the server names another', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    const first = await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
    const state = new URL((first as { url: string }).url).searchParams.get('state') as string
    server.options.prm = { authorization_servers: [ISSUER_2] }
    await startMcpConnectionAs(as(w, 'admin', server), added.id, { owner: 'org' })
    expect(
      await code(() =>
        completeMcpConnectAs(as(w, 'admin', server), { state, params: { code: 'c', iss: ISSUER } })
      )
    ).toEqual({ status: 400, code: 'invalid_state' })
    expect(server.calls.some(c => c.url.href === TOKEN_URL || c.url.href === TOKEN_URL_2)).toBe(
      false
    )
  })

  it('a registration from a local address says it is native', async () => {
    const w = await world(db)
    const server = fakeMcpServer({
      asMeta: { client_id_metadata_document_supported: false, registration_endpoint: REGISTER_URL },
    })
    await allow(w)
    const local = { ...APP, APP_URL: 'http://localhost:3000' } as IntegrationsScope['cfg']
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    await startMcpConnectionAs(as(w, 'admin', server, { cfg: local }), added.id, { owner: 'org' })
    const registration = JSON.parse(
      server.calls.find(c => c.url.href === REGISTER_URL)?.body as string
    )
    expect(registration).toMatchObject({
      application_type: 'native',
      redirect_uris: ['http://localhost:3000/api/integrations/callback'],
    })
  })

  it('a server that takes only the metadata document, from a local address, says the app needs a public one', async () => {
    const w = await world(db)
    await allow(w)
    const local = { ...APP, APP_URL: 'http://localhost:3000' } as IntegrationsScope['cfg']
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    const error = await startMcpConnectionAs(
      as(w, 'admin', fakeMcpServer(), { cfg: local }),
      added.id,
      { owner: 'org' }
    ).catch((e: unknown) => e)
    expect(error).toMatchObject({ statusCode: 502, code: 'mcp_sign_in_unavailable' })
    expect((error as Error).message).toContain('public https address')
    expect((error as Error).message).toContain('http://localhost:3000')
  })

  it('a sign-in to an address that does not answer says so, not that the server has no sign-in', async () => {
    const w = await world(db)
    await allow(w)
    const added = await addMcpServerAs(
      answering(as(w, 'admin')),
      body({ auth: { kind: 'oauth2' } })
    )
    const nowhere = {
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    }
    const error = await startMcpConnectionAs(as(w, 'admin', nowhere as never), added.id, {
      owner: 'org',
    }).catch((e: unknown) => e)
    expect(error).toMatchObject({ statusCode: 502, code: 'mcp_server_unreachable' })
    expect((error as Error).message).toContain('could not be reached')
  })

  it('a list is fetched again when the organisation’s time for it is up, whatever its ttlMs, over a connection its cacheScope allows', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ ttlMs: 300_000 })
    await allow(w)
    const added = await addMcpServerAs(answering(as(w, 'admin')), body())
    const t0 = new Date('2026-12-22T10:00:00Z')
    const at = (ms: number) => ({
      client: { fetch: server.fetch, now: () => new Date(t0.getTime() + ms) },
    })
    await refreshMcpToolsAs(as(w, 'admin', server, at(0)), added.id)
    expect((await serverRow(added.id)).toolsCache).toMatchObject({
      ttlMs: 300_000,
      cacheScope: 'public',
    })
    const acting = {
      actor: systemActor('kit-integrations'),
      userId: null,
      actingAs: 'system:kit-integrations',
    } as const
    const env = (ms: number) => ({
      db: db as never,
      cfg: APP,
      units: [],
      fetch: server.fetch,
      now: () => new Date(t0.getTime() + ms),
    })
    const lists = () => server.rpcs().filter(r => r === 'tools/list').length

    // The server's own five minutes are up and the organisation's hour is not: the cache is used.
    await withFreshMcpTools(env(301_000), await serverRow(added.id), acting)
    expect(lists()).toBe(1)
    // Past the hour: fetched again on this access, and what the server dropped is gone.
    server.options.tools = server.options.tools?.slice(0, 1)
    const fresh = await withFreshMcpTools(env(3_601_000), await serverRow(added.id), acting)
    expect(lists()).toBe(2)
    expect(fresh.tools.map(t => t.name)).toEqual(['tool_1'])

    // A failed re-fetch keeps the list, and is not tried again at once.
    server.options.hang = true
    const kept = await withFreshMcpTools(
      { ...env(7_300_000), mcpLimits: { timeoutMs: 20 } },
      await serverRow(added.id),
      acting
    )
    expect(kept.tools.map(t => t.name)).toEqual(['tool_1'])
    const tried = server.calls.length
    await withFreshMcpTools(env(7_301_000), await serverRow(added.id), acting)
    expect(server.calls.length).toBe(tried)
    server.options.hang = false

    // A private list is fetched again only over the connection that fetched it.
    await db
      .update(integrationMcpServers)
      .set({
        toolsFetchedAt: t0,
        toolsCache: {
          ttlMs: 1000,
          cacheScope: 'private',
          connectionId: crypto.randomUUID(),
          retryAt: null,
        },
      })
      .where(eq(integrationMcpServers.id, added.id))
    await withFreshMcpTools(env(10_000_000), await serverRow(added.id), acting)
    expect(server.calls.length).toBe(tried)

    // A legacy server gives no hint: only the connection that fetched its list fetches it again.
    const w2 = await world(db)
    const legacy = fakeMcpServer({ era: 'legacy' })
    await allow(w2)
    const old = await addMcpServerAs(answering(as(w2, 'admin')), body())
    await refreshMcpToolsAs(as(w2, 'admin', legacy), old.id)
    expect((await serverRow(old.id)).toolsCache).toMatchObject({ ttlMs: null })
    const calls = legacy.calls.length
    const day = {
      db: db as never,
      cfg: APP,
      units: [],
      fetch: legacy.fetch,
      now: () => new Date(Date.now() + 86_400_000),
    }
    const row = await serverRow(old.id)
    const elsewhere = { ...(row.toolsCache as object), connectionId: crypto.randomUUID() }
    await withFreshMcpTools(day, { ...row, toolsCache: elsewhere } as never, acting)
    expect(legacy.calls.length).toBe(calls)
    await withFreshMcpTools(day, row, acting)
    expect(legacy.rpcs().filter(r => r === 'tools/list')).toHaveLength(2)
  })
})
