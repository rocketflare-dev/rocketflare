/**
 * The remote MCP servers' tables and the organisation's integration settings (`src/tables/mcp.ts`,
 * and the columns they add to `integration_installations` and `integration_connections`), at the
 * DATABASE layer, before any service writes them:
 *
 * - tenant isolation: under the app role another organisation reads none of the rows, and cannot
 *   point a row of its own at another's server (composite foreign keys);
 * - the slug is unique per organisation, the defaults fail closed (a decision row asks, the policy `off`),
 *   and removing a server removes its connections, their credentials and its tool decisions;
 * - R1, R2, R7: the rule's words are in the test names.
 */
import {
  integrationConnections,
  integrationCredentials,
  integrationInstallations,
  integrationMcpServers,
  integrationMcpToolExposures,
  integrationOrgSettings,
} from '@kit-app/db/schema'
import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import { isUniqueViolation, pgErrorCode } from '@rocketflare/kit-core/db/client'
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { defineIntegration, IntegrationDefinitionError, noAuth } from '../../src/define'
import { twoOrganisations } from './integrations-fixture'

const db = setupTestDatabase()

let orgs: Awaited<ReturnType<typeof twoOrganisations>>
beforeAll(async () => {
  orgs = await twoOrganisations(db)
})

class RollBack extends Error {}

/** Run `fn` as the app's database role in one organisation, then roll back. */
async function asTenant<T>(tenantId: string, fn: (tx: typeof db) => Promise<T>): Promise<T> {
  let out: T | undefined
  await db
    .transaction(async tx => {
      await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`)
      out = await fn(tx as typeof db)
      throw new RollBack()
    })
    .catch(err => {
      if (!(err instanceof RollBack)) throw err
    })
  return out as T
}

/** The error a statement fails with, or null. */
async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
    return null
  } catch (err) {
    return err
  }
}

let n = 0
async function addServer(
  tenantId: string,
  over: Partial<typeof integrationMcpServers.$inferInsert> = {}
) {
  n += 1
  const [row] = await db
    .insert(integrationMcpServers)
    .values({
      tenantId,
      slug: `server-${n}`,
      title: `Server ${n}`,
      url: `https://mcp${n}.example.com/mcp`,
      auth: { kind: 'api_key', place: 'bearer' },
      ...over,
    })
    .returning()
  if (!row) throw new Error('no server row')
  return row
}

async function mcpInstallation(tenantId: string) {
  const [row] = await db
    .insert(integrationInstallations)
    .values({
      tenantId,
      integrationId: MCP_INTEGRATION_ID,
      enabled: true,
      policy: { allowUserConnections: true, extraScopes: [] },
    })
    .onConflictDoUpdate({
      target: [integrationInstallations.tenantId, integrationInstallations.integrationId],
      set: { enabled: true },
    })
    .returning()
  if (!row) throw new Error('no installation row')
  return row
}

async function connectServer(tenantId: string, serverId: string) {
  const installation = await mcpInstallation(tenantId)
  const [row] = await db
    .insert(integrationConnections)
    .values({
      tenantId,
      installationId: installation.id,
      integrationId: MCP_INTEGRATION_ID,
      ownerType: 'org',
      slot: serverId,
      label: 'Organisation account',
      mcpServerId: serverId,
    })
    .returning()
  if (!row) throw new Error('no connection row')
  return row
}

describe('tenant isolation', () => {
  it('another organisation reads none of the servers, tool decisions or policy, under the app role', async () => {
    const a = orgs.a.tenant.id
    const b = orgs.b.tenant.id
    const server = await addServer(a)
    await db
      .insert(integrationMcpToolExposures)
      .values({ tenantId: a, serverId: server.id, toolName: 'search', approval: 'allow' })
    await db
      .insert(integrationOrgSettings)
      .values({ tenantId: a, mcpServers: 'any' })
      .onConflictDoUpdate({ target: integrationOrgSettings.tenantId, set: { mcpServers: 'any' } })

    const seenByB = await asTenant(b, async tx => ({
      servers: await tx.select().from(integrationMcpServers),
      exposures: await tx.select().from(integrationMcpToolExposures),
      settings: await tx.select().from(integrationOrgSettings),
    }))
    expect(seenByB).toEqual({ servers: [], exposures: [], settings: [] })

    const seenByA = await asTenant(a, tx =>
      tx.select().from(integrationMcpServers).where(eq(integrationMcpServers.id, server.id))
    )
    expect(seenByA).toHaveLength(1)
  })

  it('another organisation cannot point a tool decision or a connection of its own at a server it does not own', async () => {
    const server = await addServer(orgs.a.tenant.id)
    const b = orgs.b.tenant.id

    const exposure = await failure(() =>
      db
        .insert(integrationMcpToolExposures)
        .values({ tenantId: b, serverId: server.id, toolName: 'search', approval: 'allow' })
    )
    expect(pgErrorCode(exposure)).toBe('23503')

    const connection = await failure(() => connectServer(b, server.id))
    expect(pgErrorCode(connection)).toBe('23503')
  })
})

describe('what the tables hold', () => {
  it('a slug is unique in an organisation, and another organisation’s same slug is its own', async () => {
    await addServer(orgs.a.tenant.id, { slug: 'tracker' })
    const clash = await failure(() => addServer(orgs.a.tenant.id, { slug: 'tracker' }))
    expect(isUniqueViolation(clash, 'integration_mcp_servers_tenant_slug_idx')).toBe(true)
    await expect(addServer(orgs.b.tenant.id, { slug: 'tracker' })).resolves.toMatchObject({
      slug: 'tracker',
    })
  })

  it('R2 a new server has no tools and no logo, and a decision row with no choice asks', async () => {
    const server = await addServer(orgs.a.tenant.id)
    expect(server.logo).toBeNull()
    expect(server.ownership).toBe('org')
    expect(server.tools).toEqual([])
    expect(server.toolsFetchedAt).toBeNull()
    const [decision] = await db
      .insert(integrationMcpToolExposures)
      .values({ tenantId: orgs.a.tenant.id, serverId: server.id, toolName: 'search' })
      .returning()
    expect(decision).toMatchObject({ approval: 'ask', sideEffects: null })
    const bad = await failure(() =>
      db
        .update(integrationMcpToolExposures)
        .set({ approval: 'sort-of' as never })
        .where(eq(integrationMcpToolExposures.id, decision?.id as string))
    )
    expect(pgErrorCode(bad)).toBe('23514')
  })

  it('R2 removing a server removes its connections, their credentials and its tool decisions; another server’s stay', async () => {
    const tenantId = orgs.a.tenant.id
    const gone = await addServer(tenantId)
    const kept = await addServer(tenantId)
    const goneConnection = await connectServer(tenantId, gone.id)
    const keptConnection = await connectServer(tenantId, kept.id)
    await db.insert(integrationCredentials).values([
      { tenantId, connectionId: goneConnection.id, name: 'apiKey', valueEnc: 'sealed' },
      { tenantId, connectionId: keptConnection.id, name: 'apiKey', valueEnc: 'sealed' },
    ])
    await db.insert(integrationMcpToolExposures).values([
      { tenantId, serverId: gone.id, toolName: 'search', approval: 'allow' },
      { tenantId, serverId: kept.id, toolName: 'search', approval: 'allow' },
    ])

    await db.delete(integrationMcpServers).where(eq(integrationMcpServers.id, gone.id))

    const left = async (serverId: string, connectionId: string) => ({
      connections: (
        await db
          .select()
          .from(integrationConnections)
          .where(eq(integrationConnections.id, connectionId))
      ).length,
      credentials: (
        await db
          .select()
          .from(integrationCredentials)
          .where(eq(integrationCredentials.connectionId, connectionId))
      ).length,
      exposures: (
        await db
          .select()
          .from(integrationMcpToolExposures)
          .where(eq(integrationMcpToolExposures.serverId, serverId))
      ).length,
    })
    expect(await left(gone.id, goneConnection.id)).toEqual({
      connections: 0,
      credentials: 0,
      exposures: 0,
    })
    expect(await left(kept.id, keptConnection.id)).toEqual({
      connections: 1,
      credentials: 1,
      exposures: 1,
    })
  })

  it('a connection of the reserved integration needs a server, and no other integration’s may name one', async () => {
    const tenantId = orgs.a.tenant.id
    const installation = await mcpInstallation(tenantId)
    const server = await addServer(tenantId)
    const withoutServer = await failure(() =>
      db.insert(integrationConnections).values({
        tenantId,
        installationId: installation.id,
        integrationId: MCP_INTEGRATION_ID,
        ownerType: 'org',
        label: 'No server',
      })
    )
    expect(pgErrorCode(withoutServer)).toBe('23514')
    const otherWithServer = await failure(() =>
      db.insert(integrationConnections).values({
        tenantId,
        installationId: installation.id,
        integrationId: 'acme',
        ownerType: 'org',
        label: 'Wrong',
        mcpServerId: server.id,
      })
    )
    expect(pgErrorCode(otherWithServer)).toBe('23514')
  })

  it('R7 the MCP server policy is one row per organisation, off until an admin sets it, and nothing else is stored', async () => {
    const { tenant } = orgs.b
    const [row] = await db
      .insert(integrationOrgSettings)
      .values({ tenantId: tenant.id })
      .onConflictDoNothing()
      .returning()
    expect(row?.mcpServers).toBe('off')
    const second = await failure(() =>
      db.insert(integrationOrgSettings).values({ tenantId: tenant.id, mcpServers: 'any' })
    )
    expect(isUniqueViolation(second)).toBe(true)
    const bad = await failure(() =>
      db
        .update(integrationOrgSettings)
        .set({ mcpServers: 'all' as never })
        .where(eq(integrationOrgSettings.tenantId, tenant.id))
    )
    expect(pgErrorCode(bad)).toBe('23514')
  })

  it('an installation keeps the address an admin entered', async () => {
    const [row] = await db
      .insert(integrationInstallations)
      .values({
        tenantId: orgs.b.tenant.id,
        integrationId: 'acme',
        policy: { allowUserConnections: true, extraScopes: [] },
        baseUrl: 'https://acme.example.com',
      })
      .returning()
    expect(row?.baseUrl).toBe('https://acme.example.com')
  })
})

describe('declaring', () => {
  it('R1 a declaration may not take the reserved id, and one that asks an admin for its address needs no fixed host', () => {
    expect(() =>
      defineIntegration({
        id: MCP_INTEGRATION_ID,
        title: 'Mine',
        description: 'Not allowed.',
        hosts: ['api.example.com'],
        auth: [noAuth],
        ownership: 'org',
      })
    ).toThrow(IntegrationDefinitionError)
    const selfHosted = defineIntegration({
      id: 'selfhosted',
      title: 'Self-hosted',
      description: 'A server each organisation runs.',
      hosts: [],
      baseUrl: { by: 'admin', label: 'Your server' },
      auth: [noAuth],
      ownership: 'org',
    })
    expect(selfHosted.baseUrl?.label).toBe('Your server')
    expect(() =>
      defineIntegration({
        id: 'unlabelled',
        title: 'Unlabelled',
        description: 'No label.',
        hosts: [],
        baseUrl: { by: 'admin', label: ' ' },
        auth: [noAuth],
        ownership: 'org',
      })
    ).toThrow(/baseUrl/)
  })
})
