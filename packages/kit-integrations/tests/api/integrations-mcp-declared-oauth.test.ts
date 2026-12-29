/**
 * A declared MCP integration that signs in by discovery (`oauth2Auth({ discover: true })`,
 * `client/mcp-declared-oauth.ts`), against the in-process fake server: it finds the sign-in as an
 * admin-added server does (RFC 9728, then RFC 8414), is known by the app's own client metadata
 * document, and sends PKCE and the resource indicator, with no endpoint in the declaration.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { finishCallback } from '../../src/callback'
import { accessTokenFor } from '../../src/client/tokens'
import type { IntegrationsScope } from '../../src/connections'
import { defineIntegration, IntegrationDefinitionError, oauth2Auth } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { readCredentials } from '../../src/internal/credentials'
import { startConnectionAs, testConnectionAs } from '../../src/management'
import type { IntegrationUnit } from '../../src/registry'
import { registeredIntegration } from '../../src/registry'
import {
  fakeMcpServer,
  ISSUER,
  ISSUER_2,
  MCP_URL,
  TOKEN_URL,
  TOKEN_URL_2,
} from './integrations-mcp-fake'
import { toolUnits } from './integrations-vendor'
import { cfgZ, scopeIn, type World, world } from './integrations-world'

const db = setupTestDatabase()

/** A public https address, so the app's client metadata document can be its client id. */
const APP = { ...cfgZ, APP_URL: 'https://app.example.com' } as IntegrationsScope['cfg']
const CLIENT_ID = 'https://app.example.com/api/integrations/client-metadata.json'
const REDIRECT = 'https://app.example.com/api/integrations/callback'

const acme = defineIntegration({
  kind: 'mcp',
  id: 'acme',
  title: 'Acme',
  description: 'Acme’s own MCP server.',
  hosts: ['mcp.acme.example.com'],
  url: MCP_URL,
  auth: [oauth2Auth({ discover: true, scopes: [], pkce: true, flows: ['auth_code'] })],
  ownership: 'both',
  tools: [{ name: 'tool_1' }],
})
const units = [
  ...toolUnits,
  { id: 'fixture-acme', kind: 'plugin', integrations: [acme] },
] as unknown as readonly IntegrationUnit[]

type Fake = ReturnType<typeof fakeMcpServer>
type Who = keyof World['people']

const as = (w: World, who: Who, server?: Fake, cfg: IntegrationsScope['cfg'] = APP) =>
  scopeIn(w, who, [], { cfg, units, ...(server ? { client: { fetch: server.fetch } } : {}) })

const bearer = (...tokens: string[]) => ({ kind: 'bearer' as const, tokens: new Set(tokens) })

async function s256(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

async function start(w: World, server: Fake, who: Who = 'admin', cfg = APP) {
  await updateInstallationAs(as(w, 'admin'), 'acme', { enabled: true })
  const started = await startConnectionAs(as(w, who, server, cfg), 'acme', {
    method: 'oauth2',
    owner: who === 'admin' ? 'org' : 'user',
    returnTo: '/',
  })
  if (started.kind !== 'redirect') throw new Error('expected a redirect')
  return new URL(started.url)
}

const connectionsOf = (w: World) =>
  db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, w.tenant.id),
        eq(integrationConnections.integrationId, 'acme')
      )
    )

async function code(run: () => Promise<unknown>): Promise<{ status: number; code?: string }> {
  try {
    await run()
  } catch (error) {
    const e = error as { statusCode?: number; code?: string }
    return { status: e.statusCode ?? 0, code: e.code }
  }
  return { status: 200 }
}

describe('a declared MCP integration signs in by discovery', () => {
  it('discovers the sign-in, names the app by its metadata document, sends PKCE and the resource, and connects through the callback', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: bearer('access-1') })
    const url = await start(w, server)
    expect(url.origin + url.pathname).toBe(`${ISSUER}/oauth/authorize`)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge_method: 'S256',
      resource: MCP_URL,
      scope: 'mcp:tools',
    })
    const where = await finishCallback(
      as(w, 'admin', server),
      { state: url.searchParams.get('state') as string, code: 'code-1', iss: ISSUER },
      APP
    )
    expect(where).toBe('/?connected=acme')
    // Discovery, no registration: the app is known by its document.
    expect(server.calls.some(c => c.url.pathname === '/oauth/register')).toBe(false)
    const form = new URLSearchParams(server.calls.find(c => c.url.href === TOKEN_URL)?.body ?? '')
    expect(Object.fromEntries(form)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      resource: MCP_URL,
    })
    expect(form.has('client_secret')).toBe(false)
    expect(await s256(form.get('code_verifier') as string)).toBe(
      url.searchParams.get('code_challenge')
    )
    // The connection holds the grant and the issuer that gave it, and works against the server.
    const [connection] = await connectionsOf(w)
    const opened = await readCredentials(db as never, APP, {
      tenantId: w.tenant.id,
      connectionId: connection?.id as string,
    })
    expect(opened.values).toMatchObject({ access: 'access-1', issuer: ISSUER })
    const tested = await testConnectionAs(as(w, 'admin', server), connection?.id as string)
    expect(tested.state).toBe('healthy')
    // The token goes to the server's own address, and only there.
    const sent = server.calls.filter(c => c.headers.has('authorization'))
    expect(sent.length).toBeGreaterThan(0)
    expect(
      sent.every(
        c => c.url.href === MCP_URL && c.headers.get('authorization') === 'Bearer access-1'
      )
    ).toBe(true)
  })

  it('a refresh finds the sign-in again, sends the resource and the document, and refuses another issuer', async () => {
    const w = await world(db)
    const server = fakeMcpServer({ accepts: bearer('access-1') })
    const url = await start(w, server)
    await finishCallback(
      as(w, 'admin', server),
      { state: url.searchParams.get('state') as string, code: 'c', iss: ISSUER },
      APP
    )
    const [connection] = await connectionsOf(w)
    const registered = registeredIntegration(units, 'acme')
    if (!registered || !connection) throw new Error('not set up')
    server.options.token = () =>
      new Response(JSON.stringify({ access_token: 'access-2', expires_in: 3600 }), {
        headers: { 'content-type': 'application/json' },
      })
    const env = { db: db as never, cfg: APP, units, fetch: server.fetch }
    await expect(
      accessTokenFor(env, registered, connection, { force: true })
    ).resolves.toMatchObject({
      token: 'access-2',
    })
    const refresh = server.calls.filter(c => c.url.href === TOKEN_URL).at(-1)
    expect(Object.fromEntries(new URLSearchParams(refresh?.body ?? ''))).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: CLIENT_ID,
      resource: MCP_URL,
    })
    // The resource now names another authorization server: the grant is never taken to it.
    server.options.prm = { authorization_servers: [ISSUER_2] }
    await expect(
      accessTokenFor(env, registered, connection, { force: true })
    ).rejects.toMatchObject({ code: 'needs_reconnect' })
    expect(server.calls.some(c => c.url.href === TOKEN_URL_2)).toBe(false)
    const [flagged] = await connectionsOf(w)
    expect(flagged?.state).toBe('needs_reconnect')
    expect(flagged?.lastProblem).toMatchObject({ code: 'issuer_changed' })
  })

  it('refuses a sign-in this app cannot use, and the callback of a changed or forged one', async () => {
    const w = await world(db)
    // The server takes no client metadata document.
    const plain = fakeMcpServer({ asMeta: { client_id_metadata_document_supported: false } })
    await updateInstallationAs(as(w, 'admin'), 'acme', { enabled: true })
    expect(
      await code(() =>
        startConnectionAs(as(w, 'admin', plain), 'acme', { method: 'oauth2', owner: 'org' })
      )
    ).toEqual({ status: 502, code: 'mcp_sign_in_unavailable' })
    // The app's own address cannot be a client id (a local development address).
    const local = { ...cfgZ, APP_URL: 'http://localhost:3000' } as IntegrationsScope['cfg']
    const fromLocal = await startConnectionAs(as(w, 'admin', fakeMcpServer(), local), 'acme', {
      method: 'oauth2',
      owner: 'org',
    }).catch((e: unknown) => e)
    expect(fromLocal).toMatchObject({ statusCode: 502, code: 'mcp_sign_in_unavailable' })
    expect((fromLocal as Error).message).toContain('public https address')
    // An authorization server off the public https hosts is refused, not followed.
    const evil = fakeMcpServer({ asMeta: { token_endpoint: 'http://auth.acme.example.com/token' } })
    expect(
      await code(() =>
        startConnectionAs(as(w, 'admin', evil), 'acme', { method: 'oauth2', owner: 'org' })
      )
    ).toEqual({ status: 502, code: 'mcp_sign_in_unavailable' })
    // Started with one issuer, the server names another at the callback: nothing is exchanged.
    const server = fakeMcpServer()
    const url = await start(w, server)
    server.options.prm = { authorization_servers: [ISSUER_2] }
    const where = await finishCallback(
      as(w, 'admin', server),
      { state: url.searchParams.get('state') as string, code: 'c', iss: ISSUER },
      APP
    )
    expect(where).toBe('/?integration_error=invalid_state')
    expect(server.calls.some(c => c.url.href === TOKEN_URL)).toBe(false)
    // The redirect names another issuer than the one the sign-in went to: refused before the code goes anywhere.
    server.options.prm = {}
    const again = await start(w, server)
    const wrongIssuer = await finishCallback(
      as(w, 'admin', server),
      { state: again.searchParams.get('state') as string, code: 'c', iss: ISSUER_2 },
      APP
    )
    expect(wrongIssuer).toBe('/?integration_error=invalid_state')
    expect(server.calls.some(c => c.url.href === TOKEN_URL)).toBe(false)
    expect(await connectionsOf(w)).toHaveLength(0)
  })

  it('another person’s sign-in is not finished by this one, and another organisation has none of it', async () => {
    const w = await world(db)
    const w2 = await world(db)
    const server = fakeMcpServer()
    const url = await start(w, server, 'member')
    const state = url.searchParams.get('state') as string
    expect(
      await finishCallback(as(w, 'member2', server), { state, code: 'c', iss: ISSUER }, APP)
    ).toBe('/?integration_error=state_mismatch')
    expect(
      await finishCallback(as(w2, 'member', server), { state, code: 'c', iss: ISSUER }, APP)
    ).toBe('/?integration_error=state_mismatch')
    expect(await connectionsOf(w)).toHaveLength(0)
    expect(await connectionsOf(w2)).toHaveLength(0)
  })

  it('is declared with no endpoint, and refused when it also names one or is not an MCP integration', () => {
    const base = {
      id: 'other',
      title: 'Other',
      description: 'Other.',
      hosts: ['mcp.acme.example.com'],
      ownership: 'both' as const,
    }
    const discover = oauth2Auth({ discover: true, scopes: [], pkce: true, flows: ['auth_code'] })
    expect(() =>
      defineIntegration({
        ...base,
        kind: 'mcp',
        url: MCP_URL,
        auth: [discover],
        tools: [{ name: 'a' }],
      })
    ).not.toThrow()
    expect(() =>
      defineIntegration({
        ...base,
        kind: 'mcp',
        url: MCP_URL,
        tools: [{ name: 'a' }],
        auth: [
          oauth2Auth({
            discover: true,
            authorizeUrl: 'https://mcp.acme.example.com/authorize',
            scopes: [],
            pkce: true,
            flows: ['auth_code'],
          }),
        ],
      })
    ).toThrow(IntegrationDefinitionError)
    expect(() => defineIntegration({ ...base, auth: [discover] })).toThrow(/MCP integration only/)
    expect(() =>
      defineIntegration({
        ...base,
        auth: [oauth2Auth({ scopes: [], pkce: true, flows: ['auth_code'] })],
      })
    ).toThrow(/authorizeUrl and tokenUrl/)
  })
})
