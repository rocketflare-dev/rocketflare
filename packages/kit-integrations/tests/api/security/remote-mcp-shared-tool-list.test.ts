/**
 * A remote MCP server's tool list is cached once for the organisation. Only a list the server said
 * is `public` may be refreshed over whichever connection acts; a `private` list, or one the server
 * gave no scope, is refreshed only over the connection that fetched it, so one person's account
 * never rewrites what everyone is offered. The organisation's starting choices for its tools are
 * written only from a listing over the organisation's connection or by someone who may manage the
 * servers, never from a member's own connection.
 */
import { integrationMcpServers, integrationMcpToolExposures } from '@kit-app/db/schema'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { addMcpServerAs, updateMcpPolicyAs, withFreshMcpTools } from '../../../src/mcp'
import { startMcpConnectionAs } from '../../../src/mcp-connect'
import { answering, type FakeTool, fakeMcpServer, MCP_URL } from '../integrations-mcp-fake'
import { cfgZ, scopeIn, type World, world } from '../integrations-world'

const db = setupTestDatabase()
const APP = { ...cfgZ, APP_URL: 'https://app.example.com' } as typeof cfgZ
const schema = { type: 'object', properties: { q: { type: 'string' } } }
const search: FakeTool = {
  name: 'search',
  description: 'Search.',
  inputSchema: schema,
  annotations: { readOnlyHint: true },
}
const extra: FakeTool = {
  name: 'export_all',
  description: 'Only this account lists it.',
  inputSchema: schema,
  annotations: { readOnlyHint: true },
}
const T0 = new Date('2026-12-22T10:00:00Z')
/** Past the hour an organisation keeps a list for until it chooses. */
const LATER = new Date(T0.getTime() + 61 * 60_000)

/**
 * One address answering two accounts by key: `key-admin` sees `search`, `key-member` sees `search`
 * and `export_all`. `cacheScope` is the hint both send (null: none).
 */
function twoAccounts(cacheScope: 'public' | 'private' | null) {
  const adminSide = fakeMcpServer({
    ttlMs: 60_000,
    cacheScope,
    accepts: { kind: 'bearer', tokens: new Set(['key-admin']) },
    tools: [search],
  })
  const memberSide = fakeMcpServer({
    ttlMs: 60_000,
    cacheScope,
    accepts: { kind: 'bearer', tokens: new Set(['key-member']) },
    tools: [search, extra],
  })
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const auth =
      new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get(
        'authorization'
      ) ?? ''
    return (auth.endsWith('key-member') ? memberSide : adminSide).fetch(input as never, init)
  }) as typeof fetch
}

async function personalServer(w: World, fetch: typeof globalThis.fetch) {
  const as = (who: 'admin' | 'member') =>
    scopeIn(w, who, [], { cfg: APP, client: { fetch, now: () => T0 } })
  await updateMcpPolicyAs(as('admin'), { mcpServers: 'any' })
  const added = await addMcpServerAs(answering(scopeIn(w, 'admin', [], { cfg: APP })), {
    slug: 'acme',
    title: 'Acme',
    url: MCP_URL,
    auth: { kind: 'api_key', place: 'bearer' },
    ownership: 'user',
  })
  return { id: added.id, as }
}

async function serverRow(id: string) {
  const [row] = await db
    .select()
    .from(integrationMcpServers)
    .where(eq(integrationMcpServers.id, id))
  if (!row) throw new Error('no such server')
  return row
}
const choiceFor = (serverId: string, toolName: string) =>
  db
    .select()
    .from(integrationMcpToolExposures)
    .where(
      and(
        eq(integrationMcpToolExposures.serverId, serverId),
        eq(integrationMcpToolExposures.toolName, toolName)
      )
    )

/** The member's next chat turn after the list ran out: whatever the server's caching allows. */
async function memberTurn(w: World, id: string, fetch: typeof globalThis.fetch) {
  return withFreshMcpTools(
    { db: db as never, cfg: APP, units: [], fetch, now: () => LATER },
    await serverRow(id),
    { actor: systemActor('kit:integrations'), userId: w.people.member.id, actingAs: 'person' }
  )
}

describe('the shared remote MCP tool list', () => {
  it('a list with no cache scope is not refreshed over another person’s connection', async () => {
    const w = await world(db)
    const fetch = twoAccounts(null)
    const { id, as } = await personalServer(w, fetch)
    await startMcpConnectionAs(as('admin'), id, { owner: 'user', apiKey: 'key-admin' })
    expect((await serverRow(id)).toolsCache).toMatchObject({ cacheScope: null })
    await startMcpConnectionAs(as('member'), id, { owner: 'user', apiKey: 'key-member' })

    await memberTurn(w, id, fetch)

    expect((await serverRow(id)).tools.map(t => t.name)).toEqual(['search'])
    expect(await choiceFor(id, 'export_all')).toEqual([])
  })

  it('a public list may be refreshed by a member, but writes no starting choice for the organisation', async () => {
    const w = await world(db)
    const fetch = twoAccounts('public')
    const { id, as } = await personalServer(w, fetch)
    await startMcpConnectionAs(as('admin'), id, { owner: 'user', apiKey: 'key-admin' })
    await startMcpConnectionAs(as('member'), id, { owner: 'user', apiKey: 'key-member' })

    await memberTurn(w, id, fetch)

    expect((await serverRow(id)).tools.map(t => t.name)).toEqual(['search', 'export_all'])
    expect(await choiceFor(id, 'export_all')).toEqual([])
  })

  it('an admin’s first connection lists the tools with their starting choices', async () => {
    const w = await world(db)
    const fetch = twoAccounts(null)
    const { id, as } = await personalServer(w, fetch)
    await startMcpConnectionAs(as('admin'), id, { owner: 'user', apiKey: 'key-admin' })

    expect((await serverRow(id)).tools.map(t => t.name)).toEqual(['search'])
    expect((await choiceFor(id, 'search')).map(c => c.approval)).toEqual(['allow'])
  })
})
