/**
 * How often a kept list of tools is asked for again (`src/client/tool-lists.ts`), and what one piece
 * of work costs: an answer uses the list it has whatever its age and queues one fetch for the
 * workspace, the hourly check fetches it once, and the credential is read and refreshed once for the
 * calls that share a client. Eight servers behind one sign-in, as Google's are. Queries are counted
 * on the real database, requests at the fake.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { integrationConnections, integrationInstallations } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { MCP_TOOLS_CACHE_MINUTES } from '@rocketflare/kit-contracts/integrations'
import { personActor } from '@rocketflare/kit-core/permissions/internal/actor'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { statementRecorder } from '@rocketflare/kit-testkit/fixtures/statements'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ClientEnv } from '../../src/client/env'
import { failureTypeOf } from '../../src/client/mcp-tools'
import { RELIST_CLAIM_MS } from '../../src/client/tool-lists'
import { integrationTools } from '../../src/client/tools'
import { defineIntegration, oauth2Auth } from '../../src/define'
import { probeIdleConnections } from '../../src/health'
import { updateInstallationAs } from '../../src/installations'
import { putCredential } from '../../src/internal/credentials'
import { getMcpPolicyAs, updateMcpPolicyAs } from '../../src/mcp'
import { probeConnection } from '../../src/probe'
import type { IntegrationUnit } from '../../src/registry'
import { fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { json, recordingTracer } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()
const KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const host = (key: string) => `${key}.octo.example.com`
const octo = defineIntegration({
  kind: 'mcp',
  id: 'octo',
  title: 'Octo',
  description: 'Eight products.',
  hosts: [...KEYS.map(host), 'login.octo.example.com'],
  ownership: 'user',
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.octo.example.com/authorize',
      tokenUrl: 'https://login.octo.example.com/token',
      scopes: ['openid'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    }),
  ],
  servers: Object.fromEntries(
    KEYS.map(key => [
      key,
      {
        title: key.toUpperCase(),
        url: `https://${host(key)}/mcp`,
        tools: [{ name: 'list', approval: 'never' as const, reads: true }],
      },
    ])
  ),
})
const units = [
  { id: 'fixture-octo', kind: 'plugin', integrations: [octo] },
] as unknown as readonly IntegrationUnit[]

/** The vendor: how often each server listed its tools and the sign-in was refreshed. */
function vendor() {
  // `ttlMs: 0` is what Google says of its own: the workspace's setting is what counts.
  const server = fakeMcpServer({
    ttlMs: 0,
    tools: [{ name: 'list', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }],
  })
  const state = { refreshes: 0, answers: null as null | ((key: string) => Response | null) }
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.pathname === '/token') {
      state.refreshes++
      return json({ access_token: `access-${state.refreshes}`, expires_in: 3600 })
    }
    return state.answers?.(url.host.split('.')[0] as string) ?? server.fetch(MCP_URL, init)
  }) as typeof fetch
  const count = (rpc: string) => server.calls.filter(c => c.rpc === rpc).length
  return {
    fetch: fetchImpl,
    state,
    listings: () => count('tools/list'),
    calls: () => count('tools/call'),
  }
}

const hours = (n: number) => new Date(Date.now() + n * 3_600_000)

async function signedIn(w: World, who: 'member' | 'member2', expiresAt: Date) {
  const [installation] = await db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, w.tenant.id),
        eq(integrationInstallations.integrationId, 'octo')
      )
    )
  const [row] = await db
    .insert(integrationConnections)
    .values({
      tenantId: w.tenant.id,
      installationId: installation?.id as string,
      integrationId: 'octo',
      ownerType: 'user',
      ownerUserId: w.people[who].id,
      label: who,
      state: 'healthy',
      scopes: ['openid'],
    })
    .returning()
  if (!row) throw new Error('not connected')
  const at = { tenantId: w.tenant.id, connectionId: row.id }
  for (const [name, value, ends] of [
    ['access', 'access-0', expiresAt],
    ['refresh', 'refresh-0', null],
    ['grant', 'auth_code', null],
  ] as const) {
    await putCredential(db as never, cfgZ, at, { name, value, expiresAt: ends })
  }
  return row
}

async function setUp() {
  const w = await world(db)
  const admin = scopeIn(w, 'admin', [], { units })
  await updateMcpPolicyAs(admin, { mcpServers: 'any' })
  await updateInstallationAs(admin, 'octo', { enabled: true, policy: {} })
  return { w, admin }
}

function queue() {
  const sent: { type: string; payload: never }[] = []
  const jobs = {
    contracts: kit.contracts.jobs,
    send: async (body: never) => {
      sent.push(body)
      return body
    },
    sendBatch: async () => [],
  } as unknown as NonNullable<ClientEnv['jobs']>
  return { jobs, sent }
}

function answerCtx(w: World, on: unknown = db): AgentToolContext {
  const userId = w.people.member.id
  const { ability } = scopeIn(w, 'member', [], { units }).auth
  return {
    db: on,
    cfg: cfgZ,
    env: {},
    platform: {},
    units,
    contracts: kit.contracts,
    scope: { tenantId: w.tenant.id, userId, groupIds: [], bypass: true },
    actor: personActor('session', { userId, tenantId: w.tenant.id, role: 'member', groupIds: [] }),
    features: ['integrations'],
    can: (action: never, subject: never) => ability.can(action, subject),
    requester: { userId, role: 'member', isAdmin: false, groups: [] },
  } as unknown as AgentToolContext
}
const use = (tools: Tool[], name = 'octo_a_list') =>
  Promise.resolve(tools.find(t => t.name === name)?.handler?.({}, { toolCallId: 'c' })).then(String)

/** The statements `work` sends about the integrations' tables, on a handle of its own. */
async function counted(work: (on: unknown) => Promise<unknown>): Promise<string[]> {
  const env = createTestEnv()
  const { instrument, statements } = statementRecorder()
  const handle = cloudflareDatabase(env, loadConfig(env), registeredSchema, { instrument })
  try {
    await work(handle.db)
  } finally {
    await handle.close()
  }
  return statements.filter(s => s.includes('integration_'))
}
const about = (statements: string[], verb: string, table: string) =>
  statements.filter(s => s.startsWith(verb) && s.includes(`"${table}"`)).length

describe('an answer never waits for a list it has', () => {
  it('uses one of any age, and queues a single fetch for the workspace when it is older than the setting', async () => {
    const { w, admin } = await setUp()
    const octoFake = vendor()
    await signedIn(w, 'member', hours(200))
    // Nothing kept yet: this one is waited for.
    await integrationTools(answerCtx(w), { fetch: octoFake.fetch })
    expect(octoFake.listings()).toBe(8)
    const [installation] = await db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, w.tenant.id))
    const kept = installation?.mcpTools ?? null

    for (const minutes of MCP_TOOLS_CACHE_MINUTES) {
      await updateMcpPolicyAs(admin, { toolsCacheMinutes: minutes })
      const { jobs, sent } = queue()
      const at = (extra: number) => () => new Date(Date.now() + minutes * 60_000 + extra)
      const answer = (now: () => Date) =>
        integrationTools(answerCtx(w), { fetch: octoFake.fetch, now, jobs })
      expect(await answer(at(-30_000))).toHaveLength(8)
      expect(sent, `${minutes} minutes: still fresh`).toHaveLength(0)
      expect(await answer(at(30_000))).toHaveLength(8)
      await Promise.all([answer(at(31_000)), answer(at(32_000))])
      expect(sent, `${minutes} minutes: once, however many ask`).toHaveLength(1)
      await answer(at(30_000 + RELIST_CLAIM_MS + 1000))
      expect(sent, `${minutes} minutes: again once the claim lapses`).toHaveLength(2)
      expect(octoFake.listings(), 'no answer asked a server').toBe(8)
      await db
        .update(integrationInstallations)
        .set({ mcpTools: kept })
        .where(eq(integrationInstallations.tenantId, w.tenant.id))
    }
  })

  it('makes fewer than 10 integration queries, and none by request, with the lists kept', async () => {
    const { w } = await setUp()
    const octoFake = vendor()
    await signedIn(w, 'member', hours(200))
    await integrationTools(answerCtx(w), { fetch: octoFake.fetch })
    const late = () => new Date(Date.now() + 90 * 60_000)
    const statements = await counted(on =>
      integrationTools(answerCtx(w, on), { fetch: octoFake.fetch, now: late, jobs: queue().jobs })
    )
    expect(statements.length).toBeLessThan(10)
    expect(octoFake.listings()).toBe(8)
  })

  it('is refused at the call when the sign-in was withdrawn, and at the next one when it was removed', async () => {
    const { w } = await setUp()
    const octoFake = vendor()
    const row = await signedIn(w, 'member', hours(200))
    const tools = await integrationTools(answerCtx(w), { fetch: octoFake.fetch })
    expect(await use(tools)).not.toContain('not_connected')
    octoFake.state.answers = () => new Response('no', { status: 401 })
    const refused = await use(tools)
    expect(JSON.parse(refused)).toMatchObject({ error: 'not_connected' })
    expect(failureTypeOf('Octo A')(refused)).toBe('credential_refused')

    octoFake.state.answers = null
    const before = octoFake.calls()
    await db.delete(integrationConnections).where(eq(integrationConnections.id, row.id))
    const gone = await use(tools)
    expect(JSON.parse(gone)).toMatchObject({ error: 'not_connected' })
    expect(failureTypeOf('Octo A')(gone), 'nobody connected is no failure').toBeNull()
    expect(octoFake.calls()).toBe(before)
  })
})

describe('one piece of work reads its credential once', () => {
  it('eight servers and one expired token: one read, one refresh, one claim', async () => {
    const { w } = await setUp()
    const octoFake = vendor()
    await signedIn(w, 'member', hours(-1))
    const statements = await counted(on =>
      integrationTools(answerCtx(w, on), { fetch: octoFake.fetch })
    )
    expect(octoFake.state.refreshes).toBe(1)
    expect(octoFake.listings()).toBe(8)
    // The first read, the winner's second look, and the write's own look at what is stored.
    expect(about(statements, 'select "id", "tenant_id"', 'integration_credentials')).toBe(2)
    expect(about(statements, 'insert', 'integration_refresh_claims')).toBe(1)
    expect(about(statements, 'update "integration_connections"', 'integration_connections')).toBe(1)
  })
})

describe('the hourly check', () => {
  it('fetches the lists once for the workspace, and proves each other connection by one server', async () => {
    const { w } = await setUp()
    const octoFake = vendor()
    const rows = [await signedIn(w, 'member', hours(-1)), await signedIn(w, 'member2', hours(-1))]
    const { tracer, spans } = recordingTracer()
    const check = (on: unknown, now?: () => Date) => {
      const env = { db: on as never, cfg: cfgZ, units, fetch: octoFake.fetch, tracer, now }
      const scheduled = systemActor('kit-integrations')
      return probeIdleConnections(
        { db: on as never, units, actor: scheduled, ...(now && { now }) },
        w.tenant.id,
        row => probeConnection(env as never, row, { scheduled })
      )
    }
    const statements = await counted(on => check(on))
    expect(octoFake.listings()).toBe(8)
    expect(octoFake.state.refreshes).toBe(2)
    expect(statements.length).toBeLessThan(60)
    const states = await db
      .select({ state: integrationConnections.state })
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, w.tenant.id))
    expect(states.map(s => s.state)).toEqual(rows.map(() => 'healthy'))
    const fetched = spans.filter(s => s.name === 'integration.fetch octo')
    expect(new Set(fetched.map(s => s.attributes['rocketflare.integration.product']))).toEqual(
      new Set(KEYS)
    )
  })
})

describe('a failure is seen by service and product', () => {
  it.each([
    [403, '403', 'credential_refused'],
    [500, '500', 'mcp_unavailable'],
  ])('a %i ends the request’s span as an error', async (status, type, said) => {
    const { w } = await setUp()
    const octoFake = vendor()
    await signedIn(w, 'member', hours(200))
    const tools = await integrationTools(answerCtx(w), { fetch: octoFake.fetch })
    const { tracer, spans } = recordingTracer()
    const again = await integrationTools(answerCtx(w), { fetch: octoFake.fetch, tracer })
    expect(again).toHaveLength(tools.length)
    octoFake.state.answers = key => (key === 'b' ? new Response('private words', { status }) : null)
    const text = await use(again, 'octo_b_list')
    expect(failureTypeOf('Octo B')(text)).toBe(said)
    const span = spans.filter(s => s.name === 'integration.fetch octo').at(-1)
    expect(span?.attributes).toMatchObject({
      'rocketflare.integration.id': 'octo',
      'rocketflare.integration.product': 'b',
      'http.response.status_code': status,
    })
    expect(span?.error).toMatchObject({ code: type })
    expect(JSON.stringify(span)).not.toContain('private words')
  })
})

describe('the setting', () => {
  it('starts at an hour, keeps the policy beside it, and takes only the four choices', async () => {
    const w = await world(db)
    const admin = scopeIn(w, 'admin', [], { units })
    expect(await getMcpPolicyAs(admin)).toMatchObject({ toolsCacheMinutes: 60 })
    await updateMcpPolicyAs(admin, { mcpServers: 'trusted_only' })
    expect(await updateMcpPolicyAs(admin, { toolsCacheMinutes: 360 })).toMatchObject({
      mcpServers: 'trusted_only',
      toolsCacheMinutes: 360,
    })
    expect(await updateMcpPolicyAs(admin, { mcpServers: 'any' })).toMatchObject({
      toolsCacheMinutes: 360,
    })
    await expect(updateMcpPolicyAs(admin, { toolsCacheMinutes: 7 as never })).rejects.toThrow()
    await expect(
      updateMcpPolicyAs(scopeIn(w, 'member', [], { units }), { toolsCacheMinutes: 15 })
    ).rejects.toThrow()
    const other = await world(db)
    expect(await getMcpPolicyAs(scopeIn(other, 'admin', [], { units }))).toMatchObject({
      toolsCacheMinutes: 60,
    })
  })
})
