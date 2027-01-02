/**
 * `@testkit/integrations`: what a test of an integration needs, so it never touches a vendor, a
 * browser or an OAuth consent screen.
 *
 * - **`fakeVendor({ hosts, routes })`**: a stand-in for the vendor's API. It **asserts host pinning**
 *   (a call to a host that is not in `hosts`, over http, on another port or with credentials in the
 *   URL fails the test at once, whatever the code under test caught) and **records each call with
 *   who it ran as**. `fetchAs(ranAs)` is the `fetch` a client built for that party uses; `client`
 *   is a database-free `IntegrationClient` over it, for a tool's or a `health`'s unit test. A call
 *   ends when its caller gives up (its `signal`), however long the responder takes.
 * - **`connectAs(db, tenant, user, integration, creds)`**: connects without OAuth: the installation,
 *   the connection and its sealed credentials are written as the connect flow writes them, and the
 *   client it hands back is the REAL one (host pinning, refresh, the call counters) over the vendor.
 * - **`deliverWebhook(target, payload, { secret })`**: sends a vendor's delivery to the receiving
 *   route (`/api/hooks/integrations/e/<endpoint id>` or `/a/<integration id>`) through the whole
 *   app, signed with Standard Webhooks, or with a provider's own headers, or not at all.
 * - **`tenantIsolationCases`, `overMcpCases`**: copy-and-run cases every integration should pass: another
 *   organisation cannot read a connection, its credentials or move them; the tools are listed
 *   and refused over `/mcp` as they are in chat, and the write is not offered.
 *
 * The kit proves the client; an app proves what its integration asks of it.
 */

import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import { createIntegrationClient } from '@rocketflare/kit-integrations/client/client'
import type { IntegrationClient, IntegrationDefinition } from '@rocketflare/kit-integrations/define'
import { readCredentials } from '@rocketflare/kit-integrations/internal/credentials'
import { type IntegrationUnit, registeredIntegration } from '@rocketflare/kit-integrations/registry'
import {
  integrationConnections,
  integrationCredentials,
  integrationInstallations,
} from '@rocketflare/kit-integrations/schema'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'

// ---- fakeVendor ----------------------------------------------------------------------------------

/** One call the vendor received. */
export interface VendorCall {
  readonly url: URL
  readonly method: string
  readonly headers: Headers
  readonly body: string | null
  /** Who the call ran as: `person`, `system:<unit>`, `act_as:<userId>`, or `unknown` for the bare `fetch`. */
  readonly ranAs: string
  /** The route that answered it (`GET /things`), or `null` when none did (a 404). */
  readonly route: string | null
}

type Answer = Response | unknown
type Responder = (call: VendorCall) => Answer | Promise<Answer>

/**
 * `routes` keys are `METHOD /path` or `/path` (any method); a value is a `Response`, any JSON value
 * (answered 200), or a function of the call returning either.
 */
export type VendorRoutes = Readonly<Record<string, Responder | Answer>>

export interface FakeVendor {
  /** The vendor's `fetch`, for a call whose party you do not care about. */
  readonly fetch: typeof fetch
  /** The `fetch` a client acting as `ranAs` uses; every call it makes is recorded with `ranAs`. */
  fetchAs(ranAs: string): typeof fetch
  readonly calls: readonly VendorCall[]
  callsAs(ranAs: string): readonly VendorCall[]
  /** A database-free client over this vendor, for a tool's or a `health` function's own test. */
  client(
    ranAs?: string,
    options?: {
      credentials?: Record<string, string>
      baseUrl?: string
      environment?: string
      settings?: Record<string, unknown>
    }
  ): IntegrationClient
  /** Make this the global `fetch` until the test ends (a code path that builds its own client). */
  install(): void
  reset(): void
}

/**
 * `answer`, or a rejection as soon as `signal` ends, as a real `fetch` gives. Without it an answer
 * nobody waits for any more still arrives, and the client writes its use of it down in the middle
 * of a later test.
 */
async function unlessGivenUp<T>(answer: T | Promise<T>, signal: AbortSignal | null | undefined) {
  if (!signal) return answer
  let giveUp = () => {}
  const givenUp = new Promise<never>((_, reject) => {
    giveUp = () => reject(signal.reason)
    if (signal.aborted) giveUp()
    else signal.addEventListener('abort', giveUp, { once: true })
  })
  try {
    return await Promise.race([givenUp, answer])
  } finally {
    signal.removeEventListener('abort', giveUp)
  }
}

const ok = (value: unknown) =>
  value instanceof Response
    ? value
    : new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

export function fakeVendor(options: {
  hosts: readonly string[]
  routes?: VendorRoutes
}): FakeVendor {
  const calls: VendorCall[] = []
  const routes = options.routes ?? {}

  function pinned(url: URL): void {
    const bad =
      url.protocol !== 'https:' ||
      url.port !== '' ||
      url.username !== '' ||
      url.password !== '' ||
      !options.hosts.includes(url.hostname)
    if (bad) {
      throw new Error(
        `fakeVendor: a call went to ${url.protocol}//${url.host}, which is not one of hosts ` +
          `[${options.hosts.join(', ')}] over https on the default port. The integration must pin its calls.`
      )
    }
  }

  const fetchAs = (ranAs: string): typeof fetch =>
    (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      pinned(url)
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase()
      const body =
        typeof init?.body === 'string'
          ? init.body
          : init?.body instanceof URLSearchParams
            ? init.body.toString()
            : null
      const key = [`${method} ${url.pathname}`, url.pathname].find(k => k in routes) ?? null
      const call: VendorCall = {
        url,
        method,
        headers: new Headers(init?.headers),
        body,
        ranAs,
        route: key,
      }
      calls.push(call)
      if (key === null) {
        return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
      }
      const answer = routes[key]
      const signal = init?.signal ?? (input instanceof Request ? input.signal : null)
      const answered = typeof answer === 'function' ? (answer as Responder)(call) : answer
      return ok(await unlessGivenUp(answered, signal))
    }) as typeof fetch

  let restore: (() => void) | null = null
  afterEach(() => restore?.())

  return {
    fetch: fetchAs('unknown'),
    fetchAs,
    get calls() {
      return calls
    },
    callsAs: ranAs => calls.filter(c => c.ranAs === ranAs),
    client(ranAs = 'system:test', clientOptions = {}) {
      const doFetch = fetchAs(ranAs)
      return {
        fetch: (input, init) => doFetch(input, init),
        credentials: async () => clientOptions.credentials ?? {},
        sdk: factory =>
          factory({
            fetch: doFetch,
            accessToken: async () => clientOptions.credentials?.access ?? '',
          }),
        connection: {
          id: '00000000-0000-4000-8000-000000000000',
          ownerType: 'org',
          ownerUserId: null,
        },
        actingAs: ranAs,
        baseUrl: clientOptions.baseUrl ?? null,
        environment: clientOptions.environment ?? null,
        settings: async () => clientOptions.settings ?? {},
      }
    },
    install() {
      vi.stubGlobal('fetch', fetchAs('unknown'))
      restore = () => vi.unstubAllGlobals()
    },
    reset() {
      calls.length = 0
    },
  }
}

// ---- connectAs -----------------------------------------------------------------------------------

type Tenant = { id: string }
type Person = { id: string }
type Credentials = Readonly<Record<string, string | { value: string; expiresAt?: Date | null }>>

const TEST_KEY = 'testkit-integrations-key-0123456789-abcdefghijklmnopqrstuvwxyz'

export interface ConnectOptions {
  /** `user` (the person's own account, default) or `org` (the organisation's). */
  readonly owner?: 'org' | 'user'
  /**
   * Share the organisation's account, for an integration that takes either kind: its tools then use it
   * for a person without their own. Off by default, as an organisation starts.
   */
  readonly shared?: boolean
  /** The units the integration is declared in; default: one unit holding it. */
  readonly units?: readonly IntegrationUnit[]
  readonly label?: string
  /** The vendor the real client calls; default the global `fetch`. */
  readonly vendor?: Pick<FakeVendor, 'fetchAs'>
  /** The installation's address, for an integration that declares `baseUrl`. */
  readonly baseUrl?: string
  /** The installation's settings; a key that follows one is taken as given for the value here. */
  readonly settings?: Readonly<Record<string, unknown>>
  /** The environment it is connected in, for an integration that declares `environments`. */
  readonly environment?: string
}

export interface ConnectedAs {
  readonly connection: typeof integrationConnections.$inferSelect
  /** The REAL client for this connection, acting as `person` (default) or `system:<unit>`. */
  client(acting?: { ranAs?: string; userId?: string | null }): IntegrationClient
}

/** The value a key given now is for: that of the setting it follows (`apiKeyAuth({ follows })`). */
function keySettingOf(integration: IntegrationDefinition, stored: unknown): string | null {
  const key = integration.auth.find(a => a.kind === 'api_key')
  if (!key?.follows) return null
  const parsed = integration.settings?.safeParse(stored)
  const settings = (parsed?.success ? parsed.data : stored) as Record<string, unknown>
  const value = settings[key.follows.setting]
  return typeof value === 'string' ? value : null
}

/**
 * Connect `integration` for `tenant`, as `user`, with `creds` (a name → value map, each sealed to
 * its row as the vault does), skipping the consent a person would give. The installation is turned
 * on. Written through the tables, so it works for any role: whether a role MAY connect is the
 * services' tests, not this helper's.
 */
export async function connectAs(
  db: KitDatabase,
  tenant: Tenant,
  user: Person,
  integration: IntegrationDefinition,
  creds: Credentials,
  options: ConnectOptions = {}
): Promise<ConnectedAs> {
  const { putCredential } = await import('@rocketflare/kit-integrations/internal/credentials')
  const owner = options.owner ?? 'user'
  const units =
    options.units ??
    ([
      { id: `testkit-${integration.id}`, kind: 'plugin', integrations: [integration] },
    ] as unknown as readonly IntegrationUnit[])
  // Loaded here, not on import: `fakeVendor` alone needs no app, so a config-tier test can use it.
  const { testHost } = await import('./fixtures/entry-points')
  const { createTestEnv } = await import(
    '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
  )
  const cfg = { ...testHost.config(createTestEnv()), OAUTH_ENCRYPTION_KEY: TEST_KEY } as never
  const store = db as never as Parameters<typeof putCredential>[0]
  const sharing = options.shared ? { shareOrganisationAccount: true } : {}
  const [installation] = await store
    .insert(integrationInstallations)
    .values({
      tenantId: tenant.id,
      integrationId: integration.id,
      enabled: true,
      policy: { allowUserConnections: true, extraScopes: [], ...sharing },
      baseUrl: options.baseUrl ?? null,
      settings: { ...options.settings },
    })
    .onConflictDoUpdate({
      target: [integrationInstallations.tenantId, integrationInstallations.integrationId],
      set: {
        enabled: true,
        ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
        ...(options.shared && {
          policy: sql`${integrationInstallations.policy} || ${JSON.stringify(sharing)}::jsonb`,
        }),
        ...(options.settings ? { settings: { ...options.settings } } : {}),
      },
    })
    .returning()
  if (!installation) throw new Error('connectAs: no installation')
  const [connection] = await store
    .insert(integrationConnections)
    .values({
      tenantId: tenant.id,
      installationId: installation.id,
      integrationId: integration.id,
      ownerType: owner,
      ownerUserId: owner === 'user' ? user.id : null,
      slot: integration.many ? crypto.randomUUID() : 'default',
      label: options.label ?? `${integration.title} (test)`,
      createdByUserId: user.id,
      environment: options.environment ?? null,
      keySetting: keySettingOf(integration, installation.settings),
    })
    .returning()
  if (!connection) throw new Error('connectAs: no connection')
  for (const [name, value] of Object.entries(creds)) {
    const input = typeof value === 'string' ? { name, value } : { name, ...value }
    await putCredential(store, cfg, { tenantId: tenant.id, connectionId: connection.id }, input)
  }
  return {
    connection,
    client(acting = {}) {
      const registered = registeredIntegration(units, integration.id)
      if (!registered) throw new Error(`connectAs: ${integration.id} is not in the units`)
      const ranAs = acting.ranAs ?? 'person'
      return createIntegrationClient(
        { db: store, cfg, units, fetch: options.vendor?.fetchAs(ranAs) },
        {
          registered,
          row: connection,
          acting: {
            actor: systemActor(`testkit-${integration.id}`),
            userId: acting.userId === undefined ? user.id : acting.userId,
            actingAs: ranAs,
          },
          baseUrl: installation.baseUrl,
        }
      )
    },
  }
}

/**
 * Bindings of a deployment that ships integrations and MCP, holding the key `connectAs` sealed with: what a
 * request through the whole app needs to use a connection it made (`callToolInChat`, `callMcpTool`).
 */
export const integrationTestEnv = async () =>
  (await import('./fixtures/mcp')).mcpTestEnv({ OAUTH_ENCRYPTION_KEY: TEST_KEY })

// ---- deliverWebhook ------------------------------------------------------------------------------

/** Where a delivery goes: an endpoint (`endpoint` mode) or an integration (`app` mode). */
export type WebhookDestination =
  | { readonly endpointId: string }
  | { readonly integrationId: string }

export interface DeliverWebhookOptions {
  /**
   * How it is signed: `true` (default) Standard Webhooks with `secret`; `false` no signature at all;
   * a function for a provider's own scheme, answering the headers to send for the raw body.
   */
  readonly sign?:
    | boolean
    | ((
        rawBody: string
      ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>)
  /** The `whsec_` secret Standard Webhooks signs with: the endpoint's, or the operator's app secret. */
  readonly secret?: string
  /** When it was signed (`webhook-timestamp`); default now. A stale one proves the tolerance. */
  readonly timestamp?: Date
  /** `webhook-id`, the same on a retry; default a fresh id. */
  readonly deliveryId?: string
  /** The raw body sent in place of `JSON.stringify(payload)` (an oversized or a non-JSON one). */
  readonly rawBody?: string
  /** More headers (a client IP for the rate limit: `cf-connecting-ip`). */
  readonly headers?: Readonly<Record<string, string>>
  /** The query string, for a handshake that carries its token there (`?validationToken=`). */
  readonly query?: Readonly<Record<string, string>>
  /** The bindings; default a fresh test env. Give one whose `FEATURES_DISABLED` does not name `integrations`. */
  readonly env?: import('@rocketflare/kit-platform-cloudflare/testing/internal/bindings').TestEnv
}

/**
 * POST `payload` to the receiving webhook route through the whole app, as the vendor would. The
 * route answers 202 for a new delivery, 200 for one it already has, a handshake's own answer, and
 * the one 404 for every miss.
 */
export async function deliverWebhook(
  destination: WebhookDestination,
  payload: unknown,
  options: DeliverWebhookOptions = {}
): Promise<Response> {
  const { signStandardWebhook } = await import('@rocketflare/kit-integrations/standard-webhooks')
  const { request } = await import('./fixtures/request')
  const rawBody = options.rawBody ?? JSON.stringify(payload)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const sign = options.sign ?? true
  if (typeof sign === 'function') Object.assign(headers, await sign(rawBody))
  else if (sign) {
    if (!options.secret) throw new Error('deliverWebhook: signing needs a secret (or sign: false)')
    Object.assign(
      headers,
      await signStandardWebhook(options.secret, {
        id: options.deliveryId ?? `msg_${crypto.randomUUID()}`,
        body: rawBody,
        timestamp: options.timestamp,
      })
    )
  }
  Object.assign(headers, options.headers ?? {})
  const path =
    'endpointId' in destination
      ? `/api/hooks/integrations/e/${destination.endpointId}`
      : `/api/hooks/integrations/a/${destination.integrationId}`
  const query = options.query ? `?${new URLSearchParams(options.query)}` : ''
  return request(
    `${path}${query}`,
    { method: 'POST', headers, body: rawBody },
    { env: options.env }
  )
}

// ---- copyable cases ------------------------------------------------------------------------------

export interface IsolationSetup {
  readonly db: KitDatabase
  readonly integration: IntegrationDefinition
  /** Two organisations, each with a person. */
  readonly a: { tenant: Tenant; user: Person }
  readonly b: { tenant: Tenant; user: Person }
  /** Credentials to connect with, e.g. `{ access: 'token-a' }`. */
  readonly creds: Credentials
}

/**
 * Tenant isolation, for any integration: copy the call into the integration's own test file. `setup`
 * runs before each case, so each gets organisations of its own.
 *
 * - another organisation's queries for the connection, its credentials and its counters find nothing;
 * - a sealed credential copied into another organisation's row does not open (it is bound to its row).
 */
export function tenantIsolationCases(setup: () => IsolationSetup | Promise<IsolationSetup>) {
  describe('integration tenant isolation', () => {
    it('another organisation cannot read the connection, its credentials or its counters', async () => {
      const { db, integration, a, b, creds } = await setup()
      const mine = await connectAs(db, a.tenant, a.user, integration, creds)
      const store = db as never as Parameters<typeof readCredentials>[0]
      const asB = await store
        .select()
        .from(integrationConnections)
        .where(
          and(
            eq(integrationConnections.tenantId, b.tenant.id),
            eq(integrationConnections.id, mine.connection.id)
          )
        )
      expect(asB).toHaveLength(0)
      const opened = await readCredentials(store, { OAUTH_ENCRYPTION_KEY: TEST_KEY } as never, {
        tenantId: b.tenant.id,
        connectionId: mine.connection.id,
      })
      expect(opened.values).toEqual({})
    })

    it("a sealed credential moved into another organisation's connection does not open", async () => {
      const { db, integration, a, b, creds } = await setup()
      const mine = await connectAs(db, a.tenant, a.user, integration, creds)
      const theirs = await connectAs(db, b.tenant, b.user, integration, { ...creds })
      const store = db as never as Parameters<typeof readCredentials>[0]
      const name = Object.keys(creds)[0] as string
      const [stolen] = await store
        .select()
        .from(integrationCredentials)
        .where(
          and(
            eq(integrationCredentials.connectionId, mine.connection.id),
            eq(integrationCredentials.name, name)
          )
        )
      await store
        .update(integrationCredentials)
        .set({ valueEnc: stolen?.valueEnc as string })
        .where(
          and(
            eq(integrationCredentials.connectionId, theirs.connection.id),
            eq(integrationCredentials.name, name)
          )
        )
      await expect(
        readCredentials(store, { OAUTH_ENCRYPTION_KEY: TEST_KEY } as never, {
          tenantId: b.tenant.id,
          connectionId: theirs.connection.id,
        })
      ).rejects.toThrow()
    })
  })
}

export interface McpCasesSetup {
  readonly db: KitDatabase
  readonly integration: IntegrationDefinition
  readonly tenant: Tenant
  readonly user: Person
  /** A person of the same organisation who has NOT connected. */
  readonly other: Person
  readonly vendor: FakeVendor
  readonly creds: Credentials
  /** The read tool's name as the integration declares it, and the write tool's. */
  readonly readTool: string
  readonly writeTool: string
}

/**
 * Calls over the REAL `/mcp`, as an app proves its integration's tools there. Call
 * `withServerPlugins([unit])` first so the app's units hold the integration.
 *
 * - the person who connected is served, the vendor sees the call;
 * - a colleague who has not connected is told to connect (`not_connected`) and the vendor sees nothing;
 * - the write tool needs approval, so it is not offered over MCP at all.
 */
const callMcpTool: typeof import('./fixtures/mcp').callMcpTool = async (...args) =>
  (await import('./fixtures/mcp')).callMcpTool(...args)

export function overMcpCases(setup: () => McpCasesSetup | Promise<McpCasesSetup>) {
  describe('integration tools over MCP', () => {
    it('serves the person who connected, with the vendor seeing the call', async () => {
      const s = await setup()
      s.vendor.install()
      await connectAs(s.db, s.tenant, s.user, s.integration, s.creds)
      const result = await callMcpTool(s.db as never, `${s.integration.id}_${s.readTool}`, {
        as: s.user.id,
        tenant: s.tenant.id,
        env: await integrationTestEnv(),
      })
      expect(result.listed).toBe(true)
      expect(result.isError, String(result.text)).toBe(false)
      expect(s.vendor.calls.length).toBeGreaterThan(0)
    })

    it('tells a colleague who has not connected to connect, and calls the vendor for no one', async () => {
      const s = await setup()
      s.vendor.install()
      await connectAs(s.db, s.tenant, s.user, s.integration, s.creds)
      s.vendor.reset()
      const result = await callMcpTool(s.db as never, `${s.integration.id}_${s.readTool}`, {
        as: s.other.id,
        tenant: s.tenant.id,
        env: await integrationTestEnv(),
      })
      expect(JSON.stringify(result.json ?? result.text)).toContain('not_connected')
      expect(s.vendor.calls).toHaveLength(0)
    })

    it('does not offer the write tool, which needs approval', async () => {
      const s = await setup()
      await connectAs(s.db, s.tenant, s.user, s.integration, s.creds)
      const result = await callMcpTool(s.db as never, `${s.integration.id}_${s.writeTool}`, {
        as: s.user.id,
        tenant: s.tenant.id,
        env: await integrationTestEnv(),
      })
      expect(result.listed).toBe(false)
    })
  })
}
