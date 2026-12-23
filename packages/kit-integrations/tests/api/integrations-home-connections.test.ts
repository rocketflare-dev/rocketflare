/**
 * Home's "Connect your accounts" (`home-connections.ts`): the reader's own accounts that agents
 * would use for them and that they have not connected, read once for the reader in their
 * organisation. It lists exactly the outstanding ones under each condition, never counts another
 * person's connection, and never reaches across organisations.
 */
import { integrationConnections, integrationInstallations } from '@kit-app/db/schema'
import { createAgentDirectory } from '@rocketflare/kit-agents/definition'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { defineIntegration, noAuth } from '../../src/define'
import { homeConnections } from '../../src/home-connections'
import { updateInstallationAs } from '../../src/installations'
import {
  addMcpServerAs,
  refreshMcpToolsAs,
  updateMcpPolicyAs,
  updateMcpToolsAs,
} from '../../src/mcp'
import { startMcpConnectionAs } from '../../src/mcp-connect'
import type { IntegrationUnit } from '../../src/registry'
import { authFor } from './integrations-fixture'
import { answering, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'
import { toolUnits } from './integrations-vendor'
import { cfgZ, connectWith, scopeIn, turnOn, type World, world } from './integrations-world'

const db = setupTestDatabase()

type Who = keyof World['people']

/** `quiet`: a personal account nothing uses, until a trigger that acts as people names it. */
const quiet = defineIntegration({
  id: 'quiet',
  title: 'Quiet',
  description: 'A service nothing uses.',
  hosts: ['api.quiet.example.com'],
  auth: [noAuth],
  ownership: 'user',
})
/** `shared`: the organisation's account only. */
const shared = defineIntegration({
  id: 'shared',
  title: 'Shared',
  description: 'One account for everyone.',
  hosts: ['api.shared.example.com'],
  auth: [noAuth],
  ownership: 'org',
  tools: () => [],
})
const watcher = {
  meta: { key: 'watcher' },
  triggers: [{ event: 'quiet.changed', input: () => ({}), actAs: () => null }],
}

const units = [
  ...toolUnits,
  { id: 'fixture-quiet', kind: 'plugin', integrations: [quiet, shared] },
] as unknown as readonly IntegrationUnit[]
const unitsWithTrigger = [
  ...units,
  { id: 'kit:agents', kind: 'kit', agentDirectory: createAgentDirectory({ watcher } as never) },
] as unknown as readonly IntegrationUnit[]

const homeCtx = (w: World, who: Who, over: { units?: readonly IntegrationUnit[] } = {}) => ({
  db: db as never,
  cfg: cfgZ as never,
  platform: {} as never,
  auth: {
    ...authFor(w.people[who], w.tenant, who === 'admin' ? 'admin' : 'member'),
    tenantId: w.tenant.id,
  },
  units: (over.units ?? units) as never,
})

const titles = async (w: World, who: Who, over: { units?: readonly IntegrationUnit[] } = {}) =>
  ((await homeConnections(homeCtx(w, who, over)))?.items ?? []).map(i => i.title).sort()

const as = (w: World, who: Who, server?: ReturnType<typeof fakeMcpServer>) =>
  scopeIn(w, who, [], { units, ...(server ? { client: { fetch: server.fetch } } : {}) })

const on = (w: World, id: string) =>
  updateInstallationAs(as(w, 'admin'), id, { enabled: true }).then(() => undefined)

/** An AI tool connection with the three fake tools listed, under the policy `any`. */
async function addServer(w: World, ownership: 'org' | 'user' | 'both' = 'both', slug = 'acme') {
  const fake = fakeMcpServer()
  await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'any' })
  const added = await addMcpServerAs(answering(as(w, 'admin')), {
    slug,
    title: slug === 'acme' ? 'Acme' : 'Beta',
    url: MCP_URL,
    auth: { kind: 'none' },
    ownership,
  })
  await refreshMcpToolsAs(as(w, 'admin', fake), added.id)
  return { id: added.id, fake }
}

const stateOf = (w: World, id: string, state: 'needs_reconnect' | 'disconnected' | 'healthy') =>
  db
    .update(integrationConnections)
    .set({ state })
    .where(and(eq(integrationConnections.tenantId, w.tenant.id), eq(integrationConnections.id, id)))

describe('the reader’s accounts to connect', () => {
  it('lists a turned-on integration agents use that the reader has not connected, and nothing when none is', async () => {
    const w = await world(db)
    expect(await homeConnections(homeCtx(w, 'member'))).toBeNull()
    await turnOn(w, 'zed')
    await turnOn(w, 'mine')
    const part = await homeConnections(homeCtx(w, 'member'))
    expect(part?.total).toBe(2)
    expect(part?.items.find(i => i.integrationId === 'zed')).toMatchObject({
      key: 'zed',
      title: 'Zed',
      status: 'not_connected',
      reason: 'Agents use Zed for you',
      action: 'Connect',
      method: 'oauth2',
      connectionId: null,
      mcpServerId: null,
    })
    expect(part?.items.find(i => i.integrationId === 'mine')).toMatchObject({ method: 'api_key' })
  })

  it('leaves out an integration that is off, one the organisation keeps to itself, one nothing uses and one that is org-only', async () => {
    const w = await world(db)
    // Turned off: no installation, or an installation that is not enabled.
    expect(await titles(w, 'member')).toEqual([])
    await updateInstallationAs(scopeIn(w, 'admin', [], { units }), 'zed', { enabled: false })
    await turnOn(w, 'mine')
    expect(await titles(w, 'member')).toEqual(['Mine'])
    // The organisation does not let people connect their own account.
    await updateInstallationAs(scopeIn(w, 'admin', [], { units }), 'mine', {
      policy: { allowUserConnections: false },
    })
    expect(await titles(w, 'member')).toEqual([])
    // Nothing uses it: no tools and no trigger that acts as people.
    await on(w, 'quiet')
    expect(await titles(w, 'member')).toEqual([])
    // A trigger that acts as people uses it.
    expect(await titles(w, 'member', { units: unitsWithTrigger })).toEqual(['Quiet'])
    // An organisation-only account takes no personal one.
    await on(w, 'shared')
    expect(await titles(w, 'member', { units: unitsWithTrigger })).toEqual(['Quiet'])
  })

  it('leaves out one the reader has connected, and asks to Reconnect one that stopped working', async () => {
    const w = await world(db)
    const row = await connectWith(w, {
      owner: 'user',
      who: 'member',
      creds: [{ name: 'access', value: 'm' }],
    })
    expect(await homeConnections(homeCtx(w, 'member'))).toBeNull()
    await stateOf(w, row.id, 'needs_reconnect')
    const part = await homeConnections(homeCtx(w, 'member'))
    expect(part?.items).toHaveLength(1)
    expect(part?.items[0]).toMatchObject({
      status: 'reconnect_needed',
      reason: 'Reconnect Zed: it stopped accepting your sign-in',
      action: 'Reconnect',
      connectionId: row.id,
    })
    // Turned off by the person: Connect again, nothing to renew.
    await stateOf(w, row.id, 'disconnected')
    expect((await homeConnections(homeCtx(w, 'member')))?.items[0]).toMatchObject({
      action: 'Connect',
      connectionId: null,
    })
  })

  it('another person’s connection never counts for the reader, and is never named', async () => {
    const w = await world(db)
    const theirs = await connectWith(w, {
      owner: 'user',
      who: 'member2',
      creds: [{ name: 'access', value: 'x' }],
    })
    // The organisation's own account is not the reader's either.
    await connectWith(w, { owner: 'org', who: 'admin', creds: [{ name: 'access', value: 'o' }] })
    const part = await homeConnections(homeCtx(w, 'member'))
    expect(part?.items.map(i => i.key)).toEqual(['zed'])
    expect(await homeConnections(homeCtx(w, 'member2'))).toBeNull()
    await stateOf(w, theirs.id, 'needs_reconnect')
    expect(JSON.stringify(await homeConnections(homeCtx(w, 'member')))).not.toContain(theirs.id)
    expect((await homeConnections(homeCtx(w, 'member2')))?.items[0]?.connectionId).toBe(theirs.id)
  })

  it('isolation between organisations: one organisation’s installations, servers and connections do not reach another', async () => {
    const a = await world(db)
    const b = await world(db)
    await connectWith(a, { owner: 'user', who: 'member', creds: [{ name: 'access', value: 'a' }] })
    await addServer(a)
    // B has turned nothing on: its member is owed nothing, however much A has.
    expect(await homeConnections(homeCtx(b, 'member'))).toBeNull()
    await turnOn(b, 'mine')
    expect((await homeConnections(homeCtx(b, 'member')))?.items.map(i => i.key)).toEqual(['mine'])
    // A's member is owed A's server only; and the same person's rows in A never show in B.
    expect((await homeConnections(homeCtx(a, 'member')))?.items.map(i => i.mcpServerId)).toEqual([
      expect.any(String),
    ])
    const rows = await db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, b.tenant.id))
    expect(rows.map(r => r.integrationId)).not.toContain('mcp')
  })
})

describe('the AI tool connections to connect', () => {
  it('lists a server the organisation lets people connect to, with its logo slot and the plain reason', async () => {
    const w = await world(db)
    const { id } = await addServer(w)
    const part = await homeConnections(homeCtx(w, 'member'))
    expect(part?.items).toEqual([
      expect.objectContaining({
        key: `mcp:${id}`,
        mcpServerId: id,
        integrationId: 'mcp',
        title: 'Acme',
        iconUrl: null,
        status: 'not_connected',
        reason: 'Agents use Acme for you',
        action: 'Connect',
        method: 'none',
      }),
    ])
  })

  it('leaves out a server under each condition that makes it not apply', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w, 'both')
    // The organisation keeps it to itself.
    const org = await addServer(w, 'org', 'beta')
    expect((await homeConnections(homeCtx(w, 'member')))?.items.map(i => i.mcpServerId)).toEqual([
      id,
    ])
    // Every tool Off: nothing from it is used.
    await updateMcpToolsAs(as(w, 'admin', fake), id, {
      tools: fake.options.tools?.map(t => ({ name: t.name, approval: 'off' as const })) ?? [],
    })
    expect(await homeConnections(homeCtx(w, 'member'))).toBeNull()
    expect(org.id).not.toBe(id)
    // Back on, then the organisation turns AI tool connections off.
    await updateMcpToolsAs(as(w, 'admin', fake), id, {
      tools: [{ name: 'tool_1', approval: 'allow' }],
    })
    expect((await homeConnections(homeCtx(w, 'member')))?.items).toHaveLength(1)
    await updateMcpPolicyAs(as(w, 'admin'), { mcpServers: 'off' })
    expect(await homeConnections(homeCtx(w, 'member'))).toBeNull()
  })

  it('leaves out one the reader connected, asks to Reconnect one that stopped, and ignores another person’s', async () => {
    const w = await world(db)
    const { id, fake } = await addServer(w)
    const theirs = await startMcpConnectionAs(as(w, 'member2', fake), id, { owner: 'user' })
    if (theirs.kind !== 'connected') throw new Error('expected a connection')
    expect((await homeConnections(homeCtx(w, 'member')))?.items).toHaveLength(1)
    expect(await homeConnections(homeCtx(w, 'member2'))).toBeNull()
    const mine = await startMcpConnectionAs(as(w, 'member', fake), id, { owner: 'user' })
    if (mine.kind !== 'connected') throw new Error('expected a connection')
    expect(await homeConnections(homeCtx(w, 'member'))).toBeNull()
    await stateOf(w, mine.connection.id, 'needs_reconnect')
    expect((await homeConnections(homeCtx(w, 'member')))?.items[0]).toMatchObject({
      status: 'reconnect_needed',
      reason: 'Reconnect Acme: it stopped accepting your sign-in',
      action: 'Reconnect',
      connectionId: mine.connection.id,
    })
    // The other person's healthy connection did not stand in for it, and theirs is untouched.
    expect(await homeConnections(homeCtx(w, 'member2'))).toBeNull()
  })

  it('R6: the lines are plain words a person with no technical background reads, and no more than the section needs', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    await turnOn(w, 'mine')
    await addServer(w)
    const part = await homeConnections(homeCtx(w, 'member'))
    const words = JSON.stringify(part?.items.map(i => [i.title, i.reason, i.action]))
    expect(words).not.toMatch(/oauth|token|scope|webhook|endpoint|tenant|payload|mcp|server|api/i)
    expect(Object.keys(part?.items[0] ?? {}).sort()).toEqual([
      'action',
      'connectionId',
      'iconUrl',
      'integrationId',
      'key',
      'mcpServerId',
      'method',
      'reason',
      'status',
      'title',
    ])
  })

  it('R2: what is outstanding is manageable by the reader: the line carries what Connect and Reconnect need, and a reader who may not connect is not asked to', async () => {
    const w = await world(db)
    await turnOn(w, 'zed')
    const lines = (await homeConnections(homeCtx(w, 'member')))?.items ?? []
    expect(lines.map(l => [l.integrationId, l.action, l.method])).toEqual([
      ['zed', 'Connect', 'oauth2'],
    ])
    // A reader whose role may not connect their own account is owed nothing they cannot do.
    const none = homeCtx(w, 'member')
    const features = authFor(w.people.member, w.tenant, 'member', { features: [] })
    expect(
      await homeConnections({ ...none, auth: { ...features, tenantId: w.tenant.id } })
    ).toBeNull()
  })
})
