/**
 * Remote MCP servers end to end, against the in-process fake (`integrations-mcp-fake.ts`, shaped
 * like the kit's own MCP server): the organisation's policy, an admin adding, refreshing, exposing,
 * trusting and removing a server, connecting by API key and by OAuth (discovery, the app's client
 * metadata document as its client id, PKCE, the resource indicator, a registration only when the
 * server requires one), a 401 refreshed once, the URL guard on everything discovered, health, the
 * abilities and tenant isolation.
 */
import {
  activityEvents,
  integrationConnections,
  integrationCredentials,
  integrationDailyCounters,
  integrationMcpServers,
} from '@kit-app/db/schema'
import type { AddIntegrationMcpServerRequest } from '@rocketflare/kit-contracts/integrations'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { finishCallback } from '../../src/callback'
import type { IntegrationsScope } from '../../src/connections'
import { readCredentials } from '../../src/internal/credentials'
import { testConnectionAs } from '../../src/management'
import {
  addMcpServerAs,
  clientMetadataDocument,
  getMcpPolicyAs,
  listMcpServersAs,
  listMcpToolsAs,
  refreshMcpToolsAs,
  removeMcpServerAs,
  updateMcpPolicyAs,
  updateMcpToolsAs,
  updateMcpTrustAs,
} from '../../src/mcp'
import { completeMcpConnectAs, startMcpConnectionAs } from '../../src/mcp-connect'
import { probeConnection } from '../../src/probe'
import { fakeMcpServer, ISSUER, MCP_URL, REGISTER_URL, TOKEN_URL } from './integrations-mcp-fake'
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
    trust: 'untrusted',
    ...over,
  }
}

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
  const added = await addMcpServerAs(as(w, 'admin'), body({ auth: { kind: 'oauth2' } }))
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
  it('defaults to off, and off refuses every server; trusted_only refuses an untrusted one', async () => {
    const w = await world(db)
    expect((await getMcpPolicyAs(as(w, 'member'))).mcpServers).toBe('off')
    expect(await code(() => addMcpServerAs(as(w, 'admin'), body()))).toEqual({
      status: 409,
      code: 'mcp_policy_refused',
    })
    await allow(w, 'trusted_only')
    expect(await code(() => addMcpServerAs(as(w, 'admin'), body()))).toEqual({
      status: 409,
      code: 'mcp_policy_refused',
    })
    const added = await addMcpServerAs(as(w, 'admin'), body({ trust: 'trusted' }))
    expect(added.trust).toBe('trusted')
    expect((await getMcpPolicyAs(as(w, 'member'))).mcpServers).toBe('trusted_only')
  })
})

describe('who may manage a server', () => {
  it('a member cannot add a server, change its trust, its tools or the policy, nor see its picker', async () => {
    const w = await world(db)
    await allow(w)
    const added = await addMcpServerAs(as(w, 'admin'), body())
    expect(added.trust).toBe('untrusted')
    const member = as(w, 'member')
    for (const run of [
      // A server that would connect nobody: only the ability to add stands in the way.
      () =>
        addMcpServerAs(member, body({ slug: 'other', auth: { kind: 'api_key', place: 'bearer' } })),
      () => updateMcpTrustAs(member, added.id, { trust: 'trusted' }),
      () =>
        updateMcpToolsAs(member, added.id, {
          tools: [{ name: 'tool_1', exposed: true, sideEffects: null }],
        }),
      () => updateMcpPolicyAs(member, { mcpServers: 'off' }),
      () => listMcpToolsAs(member, added.id),
      () => refreshMcpToolsAs(member, added.id),
      () => removeMcpServerAs(member, added.id),
    ]) {
      expect((await code(run)).status).toBe(403)
    }
    const [row] = await db
      .select()
      .from(integrationMcpServers)
      .where(eq(integrationMcpServers.id, added.id))
    expect(row?.trust).toBe('untrusted')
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
      expect((await code(() => addMcpServerAs(as(w, 'admin'), body({ url })))).status).toBe(400)
    }
    await addMcpServerAs(as(w, 'admin'), body())
    expect(await code(() => addMcpServerAs(as(w, 'admin'), body()))).toEqual({
      status: 409,
      code: 'mcp_slug_taken',
    })
    // An integration the app declares names its tools with its id: a server may not take it.
    expect(await code(() => addMcpServerAs(as(w, 'admin'), body({ slug: 'zed' })))).toEqual({
      status: 409,
      code: 'mcp_slug_taken',
    })
  })

  it('a member lists only servers the policy admits with a tool exposed; an admin lists all', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    await allow(w)
    const added = await addMcpServerAs(as(w, 'admin'), body())
    expect((await listMcpServersAs(as(w, 'member'))).items).toEqual([])
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect((await listMcpServersAs(as(w, 'member'))).items).toEqual([])
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_1', exposed: true, sideEffects: null }],
    })
    expect((await listMcpServersAs(as(w, 'member'))).items.map(s => s.slug)).toEqual(['acme'])
    await allow(w, 'trusted_only')
    expect((await listMcpServersAs(as(w, 'member'))).items).toEqual([])
    expect((await listMcpServersAs(as(w, 'admin'))).items.map(s => s.exposedToolCount)).toEqual([1])
  })
})

describe('tools', () => {
  it('a refresh caches every page; exposure and overrides are kept across refreshes and audited', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ pageSize: 2 })
    await allow(w)
    const added = await addMcpServerAs(as(w, 'admin'), body())
    const listed = await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect(listed.tools.map(t => [t.name, t.exposed, t.effectiveSideEffects])).toEqual([
      ['tool_1', false, 'read'],
      ['tool_2', false, 'write'],
      ['tool_3', false, 'read'],
    ])
    const after = await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [
        { name: 'tool_1', exposed: true, sideEffects: 'write' },
        { name: 'tool_2', exposed: true, sideEffects: null },
      ],
    })
    expect(after.tools.map(t => [t.name, t.exposed, t.effectiveSideEffects])).toEqual([
      ['tool_1', true, 'write'],
      ['tool_2', true, 'write'],
      ['tool_3', false, 'read'],
    ])
    expect(
      await code(() =>
        updateMcpToolsAs(as(w, 'admin'), added.id, {
          tools: [{ name: 'never_listed', exposed: true, sideEffects: null }],
        })
      )
    ).toEqual({ status: 400, code: 'unknown_tool' })
    // The server drops a tool: the decision is kept, and named as missing.
    server.options.tools = server.options.tools?.filter(t => t.name !== 'tool_2')
    const again = await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    expect(again.missing).toEqual(['tool_2'])
    expect(again.server.exposedToolCount).toBe(1)

    await updateMcpTrustAs(as(w, 'admin'), added.id, { trust: 'trusted' })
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
    expect(audit.map(a => (a.metadata as { trust: unknown }).trust)).toEqual([
      { before: null, after: 'untrusted' },
      { before: 'untrusted', after: 'untrusted' },
      { before: 'untrusted', after: 'trusted' },
    ])
    expect((audit[1]?.metadata as { tools?: unknown } | undefined)?.tools).toEqual([
      { name: 'tool_1', before: null, after: { exposed: true, sideEffects: 'write' } },
      { name: 'tool_2', before: null, after: { exposed: true, sideEffects: null } },
    ])
  })

  it('removing a server removes its connections, their credentials and its decisions, and says what was exposed', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['k-1']) } })
    await allow(w)
    const added = await addMcpServerAs(
      as(w, 'admin'),
      body({ auth: { kind: 'api_key', place: 'bearer' }, apiKey: 'k-1' })
    )
    await refreshMcpToolsAs(as(w, 'admin', server), added.id)
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_1', exposed: true, sideEffects: null }],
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
    expect(last?.metadata).toMatchObject({
      trust: { before: 'untrusted', after: null },
      tools: [{ name: 'tool_1', before: { exposed: true, sideEffects: null }, after: null }],
    })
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
      as(w, 'admin'),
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
    expect(server.calls.at(-1)?.headers.get('x-acme-key')).toBe('acme-key-1')
    const [counted] = await db
      .select()
      .from(integrationDailyCounters)
      .where(eq(integrationDailyCounters.connectionId, connection?.id as string))
    // initialize, notifications/initialized, tools/list: each a call of the connection.
    expect(counted?.calls).toBe(3)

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
      as(w, 'admin'),
      body({
        slug: 'personal',
        ownership: 'both',
        auth: { kind: 'api_key', place: 'header', headerName: 'X-Acme-Key' },
        apiKey: 'org-key',
      })
    )
    await refreshMcpToolsAs(as(w, 'admin', server), personal.id)
    await updateMcpToolsAs(as(w, 'admin'), personal.id, {
      tools: [{ name: 'tool_1', exposed: true, sideEffects: null }],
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
    const added = await addMcpServerAs(as(w, 'admin'), body())
    await refreshMcpToolsAs(
      as(w, 'admin', server, { client: { fetch: server.fetch, tracer } }),
      added.id
    )
    const fetches = spans.filter(s => s.name === 'integration.fetch mcp')
    expect(fetches.length).toBeGreaterThanOrEqual(3)
    for (const span of fetches) {
      expect(span.attributes).toMatchObject({
        'user.id': w.people.admin.id,
        'rocketflare.tenant_id': w.tenant.id,
        'rocketflare.integration.id': 'mcp',
        'rocketflare.integration.acting_as': 'person',
      })
    }
    await updateMcpToolsAs(as(w, 'admin'), added.id, {
      tools: [{ name: 'tool_1', exposed: true, sideEffects: null }],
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
    expect(server.calls.at(-1)?.headers.get('authorization')).toBe('Bearer access-1')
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
      clientMetadataDocument({ ...APP, FEATURES_ENABLED: [] } as IntegrationsScope['cfg'], [])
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
    const inits = after.filter(c => c.rpc === 'initialize')
    expect(inits.map(c => c.headers.get('authorization'))).toEqual([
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
    const plain = await addMcpServerAs(as(w3, 'admin'), body({ auth: { kind: 'oauth2' } }))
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
    const added = await addMcpServerAs(as(w, 'admin'), body({ auth: { kind: 'oauth2' } }))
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
      as(w, 'admin'),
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
    const added = await addMcpServerAs(as(a, 'admin'), body())
    await refreshMcpToolsAs(as(a, 'admin', server), added.id)
    await updateMcpToolsAs(as(a, 'admin'), added.id, {
      tools: [{ name: 'tool_1', exposed: true, sideEffects: null }],
    })
    expect((await listMcpServersAs(as(b, 'admin'))).items).toEqual([])
    expect((await listMcpServersAs(as(b, 'member'))).items).toEqual([])
    const theirs = as(b, 'admin', server)
    for (const run of [
      () => listMcpToolsAs(theirs, added.id),
      () => refreshMcpToolsAs(theirs, added.id),
      () =>
        updateMcpToolsAs(theirs, added.id, {
          tools: [{ name: 'tool_1', exposed: false, sideEffects: null }],
        }),
      () => updateMcpTrustAs(theirs, added.id, { trust: 'trusted' }),
      () => startMcpConnectionAs(theirs, added.id, { owner: 'org' }),
      () => removeMcpServerAs(theirs, added.id),
    ]) {
      expect((await code(run)).status).toBe(404)
    }
    // B's own server may take the same slug: slugs are unique per organisation.
    expect((await addMcpServerAs(as(b, 'admin'), body())).slug).toBe('acme')
    expect((await listMcpToolsAs(as(a, 'admin'), added.id)).server.exposedToolCount).toBe(1)
  })
})

describe('health', () => {
  it('the scheduled probe is initialize, run as the system and never as the connection’s owner', async () => {
    const w = await world(db)
    const server = fakeMcpServer()
    const { tracer, spans } = recordingTracer()
    await allow(w)
    const added = await addMcpServerAs(as(w, 'admin'), body())
    const [row] = await connectionsOf(w, added.id)
    const env = { db: db as never, cfg: APP, units: [], fetch: server.fetch, tracer }
    const actor = systemActor('kit-integrations')
    expect(await probeConnection(env, row as never, { scheduled: actor })).toEqual({ ok: true })
    expect(server.rpcs()).toEqual(['initialize', 'notifications/initialized'])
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
