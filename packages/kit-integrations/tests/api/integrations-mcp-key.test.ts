/**
 * A key given to an integration the code declares over MCP servers is checked before it is kept: the
 * vendor refusing it refuses the connection, and nothing else does.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { IntegrationsScope } from '../../src/connections'
import { apiKeyAuth, defineIntegration } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { startConnectionAs } from '../../src/management'
import type { IntegrationUnit } from '../../src/registry'
import { fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { rowOf, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

const HOSTS = { issues: 'issues.forge.example.com', pulls: 'pulls.forge.example.com' }
const started: string[] = []
const forge = defineIntegration({
  kind: 'mcp',
  id: 'forge',
  title: 'Forge',
  description: 'Issues and pull requests.',
  hosts: Object.values(HOSTS),
  ownership: 'both',
  auth: [apiKeyAuth({ fields: [{ name: 'token', label: 'Key', secret: true }], place: 'bearer' })],
  servers: {
    issues: { title: 'Issues', url: `https://${HOSTS.issues}/mcp`, tools: [{ name: 'list' }] },
    pulls: { title: 'Pulls', url: `https://${HOSTS.pulls}/mcp`, tools: [{ name: 'list' }] },
  },
  onConnected: async (_ctx, connection) => void started.push(connection.id),
})
const units = [
  { id: 'fixture-forge', kind: 'plugin', integrations: [forge] },
] as unknown as readonly IntegrationUnit[]

/** Both products, which take the key `good`; either may be down, or refuse every key. */
function fakeForge() {
  const state = { down: [] as string[], refuses: [] as string[] }
  const server = fakeMcpServer({
    tools: [{ name: 'list', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }],
  })
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const { host } = new URL(String(input instanceof Request ? input.url : input))
    const product = host === HOSTS.issues ? 'issues' : 'pulls'
    if (state.down.includes(product)) return new Response('no', { status: 503 })
    const key = new Headers(init?.headers).get('authorization')
    if (key !== 'Bearer good' || state.refuses.includes(product)) {
      return new Response('no', { status: 401 })
    }
    return server.fetch(MCP_URL, init)
  }) as typeof fetch
  return { fetch: fetchImpl, state }
}
type Forge = ReturnType<typeof fakeForge>

type Who = keyof World['people']
const pending: Promise<unknown>[] = []
const as = (w: World, who: Who, fake: Forge): IntegrationsScope =>
  scopeIn(w, who, pending, { units, client: { fetch: fake.fetch } })
const setUp = (w: World) =>
  updateInstallationAs(as(w, 'admin', fakeForge()), 'forge', { enabled: true })

async function give(w: World, fake: Forge, token: string, who: Who = 'member') {
  const answer = await startConnectionAs(as(w, who, fake), 'forge', {
    method: 'api_key',
    owner: who === 'admin' ? 'org' : 'user',
    fields: { token },
  })
  if (answer.kind !== 'connected') throw new Error('expected a connection')
  return answer.connection
}
const rows = (w: World) =>
  db.select().from(integrationConnections).where(eq(integrationConnections.tenantId, w.tenant.id))
const refusal = { statusCode: 422, code: 'credential_refused' }

describe('a key for a declared MCP integration', () => {
  it.each(['admin', 'member'] as const)(
    'of the %s is kept, checked, when the vendor takes it',
    async who => {
      const w = await world(db)
      await setUp(w)
      const made = await give(w, fakeForge(), 'good', who)
      expect(made).toMatchObject({ state: 'healthy', lastProblem: null })
      expect((await rowOf(w, made.id)).healthCheckedAt).not.toBeNull()
    }
  )

  it.each(['admin', 'member'] as const)(
    'of the %s is refused, and nothing kept or started, when the vendor refuses it',
    async who => {
      const w = await world(db)
      await setUp(w)
      started.length = 0
      await expect(give(w, fakeForge(), 'wrong', who)).rejects.toMatchObject(refusal)
      expect(await rows(w)).toEqual([])
      await Promise.all(pending.splice(0))
      expect(started).toEqual([])
    }
  )

  it('is kept, with what is wrong said, when the vendor does not answer or one product fails', async () => {
    for (const [change, code] of [
      [{ down: ['issues', 'pulls'] }, 'mcp_unreachable'],
      [{ down: ['pulls'] }, 'mcp_unreachable'],
      [{ refuses: ['pulls'] }, 'credential_refused'],
      // One refuses and the other did not answer: nobody said the key itself is wrong.
      [{ refuses: ['pulls'], down: ['issues'] }, 'mcp_unreachable'],
    ] as const) {
      const w = await world(db)
      await setUp(w)
      const fake = fakeForge()
      Object.assign(fake.state, change)
      const made = await give(w, fake, 'good')
      expect(made, JSON.stringify(change)).toMatchObject({ state: 'error', lastProblem: { code } })
    }
  })

  it('that is wrong never replaces a working one silently, and touches nobody else’s', async () => {
    const w = await world(db)
    const other = await world(db)
    const fake = fakeForge()
    await setUp(w)
    await setUp(other)
    const mine = await give(w, fake, 'good')
    const colleague = await give(w, fake, 'good', 'member2')
    const elsewhere = await give(other, fake, 'good')
    const renew = (who: Who, token: string) =>
      startConnectionAs(as(w, who, fake), 'forge', {
        method: 'api_key',
        owner: 'user',
        fields: { token },
        connectionId: mine.id,
      })
    await expect(renew('member2', 'good')).rejects.toMatchObject({ statusCode: 404 })
    await expect(renew('member', 'wrong')).rejects.toMatchObject(refusal)
    expect((await rowOf(w, mine.id)).state).toBe('needs_reconnect')
    expect((await rowOf(w, colleague.id)).state).toBe('healthy')
    expect((await rowOf(other, elsewhere.id)).state).toBe('healthy')
    expect(await renew('member', 'good')).toMatchObject({ connection: { state: 'healthy' } })
  })

  it('for the organisation is an admin’s to give, and a member’s is refused before any call', async () => {
    const w = await world(db)
    await setUp(w)
    const fake = fakeForge()
    await expect(
      startConnectionAs(as(w, 'member', fake), 'forge', {
        method: 'api_key',
        owner: 'org',
        fields: { token: 'good' },
      })
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(await rows(w)).toEqual([])
  })
})
