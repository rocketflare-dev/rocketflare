/**
 * The client: `fetch`, `credentials()` and `sdk()` for one connection, acting as one party. There
 * is no proxy and no secret handle (settled in the design): integration code is reviewed, so the
 * client's job is to make the safe call the easy one.
 *
 * **Every call**
 * - is pinned to the integration's `hosts` (https, default port, exact host). Any other host is
 *   refused before a byte is sent, so a model-chosen URL cannot carry the credential anywhere;
 * - attaches the credential itself (bearer, header or query), overriding the caller's;
 * - follows redirects by hand: a hop to another host is allowed only to a public host, and the
 *   `Authorization` header, cookies and the key header go no further than the allowed host;
 * - refreshes an OAuth token ahead of expiry under a claim row (`tokens.ts`), and on a `401`
 *   refreshes once more and retries once (a body that cannot be replayed is not retried);
 * - waits out a `429`'s `Retry-After` when it is within `maxRetryAfterMs`, up to
 *   `maxRateLimitRetries` times, else fails `rate_limited` carrying the delay;
 * - counts towards the connection's health, unless the caller says its failure speaks for one product
 *   only (`countsForHealth: false`); a refused sign-in always does;
 * - has a timeout and a response-size cap, counted while streaming;
 * - is a span (`integration.fetch <id>`) carrying whom it ran as (`rocketflare.tenant_id`,
 *   `user.id`, `rocketflare.run_id`, `rocketflare.integration.*`), never the URL's query or any
 *   header, and never an error message with a secret in it.
 *
 * **`credentials()`** is the explicit escape hatch for a vendor SDK that cannot take a `fetch`:
 * a fresh access token or the API key's fields, never a refresh token. Host pinning is then the
 * caller's. **`sdk(factory)`** hands the factory `fetch` (preferred) and `accessToken()`.
 */

import { normalisePublicUrl } from '@rocketflare/kit-contracts/integrations'
import { activeSpan, withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import {
  ATTR,
  contextAttributes,
  integrationAttributes,
} from '@rocketflare/kit-core/observability/internal/genai-attributes'
import type { TraceHandle } from '@rocketflare/kit-core/observability/internal/tracer'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import type { ConnectionRow } from '../connections'
import { recordCall } from '../counters'
import type {
  ApiKeyAuth,
  IntegrationClient,
  IntegrationRequestInit,
  IntegrationSdkHooks,
} from '../define'
import { readCredentials } from '../internal/credentials'
import { effectiveSettings, environmentAddress, placedDefinition } from '../placement'
import type { RegisteredIntegration } from '../registry'
import { integrationConnections, integrationInstallations } from '../schema'
import { type ClientEnv, DEFAULT_CLIENT_LIMITS, sleepFor } from './env'
import { IntegrationError } from './errors'
import { stillPlaced } from './still-placed'
import { accessTokenFor, declaresAppOnlyFlow } from './tokens'
import { hostAllowed, isPublicHostname, pinnableBaseUrl } from './url-guard'

/** Whom a client acts as, and where in a run. */
export interface ActingParty {
  /** The actor the work runs under (the request's, the run's or the unit's), as the record shows it. */
  readonly actor: Actor
  /** The person the call is for (the requester, or the `actAs` person); null for the system. */
  readonly userId: string | null
  /** `person`, `system:<unit>` or `act_as:<userId>`. */
  readonly actingAs: string
  readonly runId?: string | null
  /** A model's tool makes the call: the organisation's account acts for a person only where it is shared. */
  readonly modelCall?: true
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization']
const NEVER_HANDED_OUT = new Set(['refresh', 'grant'])

/** `Retry-After` as milliseconds: delta-seconds or an HTTP date. Null when absent or unreadable. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const at = Date.parse(header)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}

/** The next page's URL from a `Link: <…>; rel="next"` header, or null. */
export function nextLink(header: string | null): string | null {
  if (!header) return null
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel=["']?([^"';]+)["']?/.exec(part.trim())
    if (match?.[1] && match[2] === 'next') return match[1]
  }
  return null
}

function replayable(body: BodyInit | null | undefined): boolean {
  return (
    body === undefined ||
    body === null ||
    typeof body === 'string' ||
    body instanceof URLSearchParams ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    (typeof FormData !== 'undefined' && body instanceof FormData) ||
    (typeof Blob !== 'undefined' && body instanceof Blob)
  )
}

function capped(response: Response, max: number): Response {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    void response.body?.cancel()
    throw new IntegrationError('response_too_large', 'The response was larger than allowed')
  }
  if (!response.body) return response
  let seen = 0
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength
      if (seen > max) {
        controller.error(
          new IntegrationError('response_too_large', 'The response was larger than allowed')
        )
        return
      }
      controller.enqueue(chunk)
    },
  })
  return new Response(response.body.pipeThrough(limit), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

export function createIntegrationClient(
  env: ClientEnv,
  target: {
    readonly registered: RegisteredIntegration
    readonly row: ConnectionRow
    readonly acting: ActingParty
    /** The installation's address (`installations.base_url`); null when it has none. */
    readonly baseUrl: string | null
    /**
     * Narrows where the client may call. Absent: the declared `hosts` and the installation's
     * address. `declared`: the declared hosts only, the address never. `address`: the installation's
     * address only, no declared host. An outbound webhook goes to one of them (`target`).
     */
    readonly pin?: 'declared' | 'address'
  }
): IntegrationClient {
  const { registered, row, acting } = target
  // What the connection was made for decides the hosts and where its key goes (`../placement.ts`);
  // one that says nothing, where the integration has several places, calls nowhere.
  const placed = placedDefinition(registered.definition, row)
  const definition = placed ?? registered.definition
  const environment = environmentAddress(registered.definition, row)
  // The installation's own host joins the declared ones; with none entered a declaration that asks
  // for one calls nowhere.
  const address =
    environment ??
    (target.pin === 'declared'
      ? null
      : pinnableBaseUrl(definition.baseUrl !== undefined, target.baseUrl))
  const pinnedHosts = !placed
    ? []
    : target.pin === 'address'
      ? address
        ? [address.hostname]
        : []
      : address
        ? [...definition.hosts, address.hostname]
        : definition.hosts
  const limits = { ...DEFAULT_CLIENT_LIMITS, ...env.limits }
  const sleep = sleepFor(env)
  const now = () => (env.now ?? (() => new Date()))()
  const apiKey = definition.auth.find((a): a is ApiKeyAuth => a.kind === 'api_key')
  const hasOAuth = definition.auth.some(a => a.kind === 'oauth2')
  const appOnlyFlow = declaresAppOnlyFlow(definition.auth)

  const attrs = {
    ...contextAttributes({
      tenantId: row.tenantId,
      userId: acting.userId ?? undefined,
      runId: acting.runId ?? undefined,
    }),
    ...integrationAttributes({
      integrationId: row.integrationId,
      connectionId: row.id,
      ownerType: row.ownerType,
      ownerUserId: row.ownerUserId,
      actingAs: acting.actingAs,
      mcpServerId: row.mcpServerId,
    }),
  }

  /** Which kind of credential this connection holds: a stored `access` token means OAuth. */
  async function stored() {
    const opened = await readCredentials(env.db, env.cfg, {
      tenantId: row.tenantId,
      connectionId: row.id,
    })
    await stillPlaced(env, registered.definition, row)
    return opened
  }

  async function oauthToken(opts?: { force: boolean; stale?: string }): Promise<string> {
    return accessTokenFor(env, registered, row, opts)
  }

  async function credentialFor(): Promise<
    { kind: 'oauth'; token: string } | { kind: 'api_key'; key: string } | { kind: 'none' }
  > {
    const opened = await stored()
    if (hasOAuth && (opened.values.access || opened.values.grant || appOnlyFlow)) {
      return { kind: 'oauth', token: await oauthToken() }
    }
    if (apiKey) {
      const field = apiKey.keyField ?? apiKey.fields.find(f => f.secret)?.name
      const key = field ? opened.values[field] : undefined
      if (!key) throw new IntegrationError('credential_missing', 'The connection has no credential')
      return { kind: 'api_key', key }
    }
    if (hasOAuth)
      throw new IntegrationError('credential_missing', 'The connection has no credential')
    return { kind: 'none' }
  }

  function attach(
    url: URL,
    headers: Headers,
    credential: Awaited<ReturnType<typeof credentialFor>>
  ): void {
    if (credential.kind === 'oauth') headers.set('authorization', `Bearer ${credential.token}`)
    else if (credential.kind === 'api_key' && apiKey) {
      if (apiKey.place === 'bearer') headers.set('authorization', `Bearer ${credential.key}`)
      else if (apiKey.place === 'header') headers.set(apiKey.name as string, credential.key)
      else url.searchParams.set(apiKey.name as string, credential.key)
    }
  }

  function stripCredentials(headers: Headers): void {
    for (const name of CREDENTIAL_HEADERS) headers.delete(name)
    if (apiKey?.place === 'header' && apiKey.name) headers.delete(apiKey.name)
  }

  async function send(
    start: URL,
    init: RequestInit,
    credential: Awaited<ReturnType<typeof credentialFor>>
  ): Promise<Response> {
    let current = start
    let method = (init.method ?? 'GET').toUpperCase()
    let body = init.body
    const base = new Headers(init.headers)
    let carry = true
    for (let hop = 0; ; hop++) {
      const url = new URL(current)
      const headers = new Headers(base)
      if (carry) attach(url, headers, credential)
      else stripCredentials(headers)
      const timeout = AbortSignal.timeout(limits.timeoutMs)
      const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
      let response: Response
      try {
        response = await (env.fetch ?? fetch)(url, {
          ...init,
          method,
          body,
          headers,
          redirect: 'manual',
          signal,
        })
      } catch (error) {
        if (init.signal?.aborted) throw error
        if (timeout.aborted) {
          throw new IntegrationError('timeout', `The request to ${url.hostname} timed out`)
        }
        throw new IntegrationError('request_failed', `The request to ${url.hostname} failed`)
      }
      const location = response.headers.get('location')
      if (!REDIRECTS.has(response.status) || !location) return response
      void response.body?.cancel()
      if (hop >= limits.maxRedirects) {
        throw new IntegrationError('redirect_refused', 'Too many redirects')
      }
      let next: URL
      try {
        next = new URL(location, current)
      } catch {
        throw new IntegrationError('redirect_refused', 'The redirect was not a URL')
      }
      if (next.protocol !== 'https:' || next.username || next.password) {
        throw new IntegrationError('redirect_refused', 'The redirect was not a plain https URL')
      }
      if (!hostAllowed(next, pinnedHosts)) {
        // Another host: only a public one, and nothing that proves who we are goes with it.
        if (next.port !== '' || !isPublicHostname(next.hostname)) {
          throw new IntegrationError('redirect_refused', 'The redirect led somewhere not allowed')
        }
        carry = false
        stripCredentials(base)
      }
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && method === 'POST')
      ) {
        method = 'GET'
        body = undefined
      }
      current = next
    }
  }

  function toUrl(input: string | URL): URL {
    if (target.pin !== 'declared' && definition.baseUrl && !address) {
      throw new IntegrationError('base_url_missing', 'Enter the address first')
    }
    let url: URL
    try {
      const text = String(input)
      // A path ("/rest/api/2/myself") is appended to the installation's address, after the path it was
      // entered with; its query is not carried. "//host/x" is not a path. The pin checks the result.
      const path = address && text.startsWith('/') && !text.startsWith('//')
      url = path
        ? new URL(`${address.origin}${address.pathname.replace(/\/+$/, '')}${text}`)
        : new URL(text)
    } catch {
      throw new IntegrationError('host_not_allowed', 'The URL is not an absolute URL')
    }
    if (!hostAllowed(url, pinnedHosts)) {
      throw new IntegrationError(
        'host_not_allowed',
        `${definition.title} may not call ${url.hostname.slice(0, 100)}`
      )
    }
    return url
  }

  /** One span around `fn`, a child of the active one, or its own trace when nothing is active. */
  async function traced<T>(
    name: string,
    extra: Record<string, string | number | boolean | undefined>,
    fn: (span: TraceHandle | undefined) => Promise<T>
  ): Promise<T> {
    const parent = activeSpan()
    const owned = parent
      ? undefined
      : env.tracer?.startTrace({
          name: `integration.${definition.id}`,
          tenantId: row.tenantId,
          userId: acting.userId ?? undefined,
          runId: acting.runId ?? undefined,
          kind: 'span',
        })
    const span = (parent ?? owned)?.span({
      name: `${name} ${definition.id}`,
      kind: 'span',
      attributes: { ...attrs, ...extra },
    })
    try {
      const result = await (span ? withActiveSpan(span, () => fn(span)) : fn(undefined))
      span?.end()
      owned?.end()
      return result
    } catch (error) {
      span?.end({ error: error instanceof IntegrationError ? error.message : 'call failed' })
      owned?.end()
      throw error
    }
  }

  async function touch(): Promise<void> {
    const at = now()
    try {
      await env.db
        .update(integrationConnections)
        .set({ lastUsedAt: at })
        .where(
          and(
            eq(integrationConnections.tenantId, row.tenantId),
            eq(integrationConnections.id, row.id),
            or(
              isNull(integrationConnections.lastUsedAt),
              lt(integrationConnections.lastUsedAt, new Date(at.getTime() - 60_000))
            )
          )
        )
    } catch {
      // A usage stamp is never worth failing a call for.
    }
  }

  async function doFetch(
    input: string | URL,
    {
      countsForHealth = true,
      ...init
    }: Omit<IntegrationRequestInit, 'countsForHealth'> & {
      countsForHealth?: boolean
    } = {}
  ): Promise<Response> {
    // A refused sign-in is always counted: no caller can hide that the connection stopped working.
    const count = async (failed: boolean, refused = false) => {
      if (countsForHealth || refused) await recordCall(env.db, row, { failed }, now())
    }
    // Says why, and that it must be connected again, before the pin refuses every host.
    if (!placed) await stillPlaced(env, registered.definition, row)
    const url = toUrl(input)
    const canReplay = replayable(init.body)
    return traced(
      'integration.fetch',
      {
        'http.request.method': (init.method ?? 'GET').toUpperCase(),
        'server.address': url.hostname,
        'url.path': url.pathname,
      },
      async span => {
        let credential = await credentialFor()
        let refreshed = false
        let rateRetries = 0
        for (;;) {
          const response = await send(url, init, credential).catch(async error => {
            // A call that never got an answer (timeout, refused redirect) is a failed call.
            await count(true)
            throw error
          })
          if (response.status === 401 && credential.kind === 'oauth' && !refreshed && canReplay) {
            refreshed = true
            void response.body?.cancel()
            credential = {
              kind: 'oauth',
              token: await oauthToken({ force: true, stale: credential.token }),
            }
            continue
          }
          if (response.status === 429) {
            const wait = retryAfterMs(response.headers.get('retry-after'), now().getTime()) ?? 1000
            void response.body?.cancel()
            if (
              !canReplay ||
              wait > limits.maxRetryAfterMs ||
              rateRetries >= limits.maxRateLimitRetries
            ) {
              span?.setAttributes({ 'http.response.status_code': 429 })
              await count(true)
              throw new IntegrationError(
                'rate_limited',
                `${definition.title} is rate limiting us`,
                {
                  retryAfterSeconds: Math.ceil(wait / 1000),
                  status: 429,
                }
              )
            }
            rateRetries++
            await sleep(wait)
            continue
          }
          span?.setAttributes({
            'http.response.status_code': response.status,
            [ATTR.errorType]: response.status >= 500 ? String(response.status) : undefined,
          })
          // An uncounted failure is no use of the connection either, so an idle one is still checked.
          if (countsForHealth || response.status < 500) await touch()
          await count(response.status >= 500 || response.status === 401, response.status === 401)
          return capped(response, limits.maxResponseBytes)
        }
      }
    )
  }

  const asFetch: typeof fetch = async (input, init) => {
    if (input instanceof Request) {
      const carried: RequestInit = {
        method: input.method,
        headers: input.headers,
        body: input.body ? await input.clone().arrayBuffer() : undefined,
        ...init,
      }
      return doFetch(input.url, carried)
    }
    return doFetch(input, init)
  }

  return {
    fetch: doFetch,
    async credentials() {
      return traced('integration.credentials', {}, async () => {
        const credential = await credentialFor()
        const opened = await stored()
        const out: Record<string, string> = {}
        for (const [name, value] of Object.entries(opened.values)) {
          if (!NEVER_HANDED_OUT.has(name)) out[name] = value
        }
        if (credential.kind === 'oauth') out.access = credential.token
        return out
      })
    },
    sdk<T>(factory: (hooks: IntegrationSdkHooks) => T): T {
      return factory({
        fetch: asFetch,
        accessToken: async () => {
          const credential = await credentialFor()
          if (credential.kind === 'oauth') return credential.token
          if (credential.kind === 'api_key') return credential.key
          throw new IntegrationError('credential_missing', 'The connection has no credential')
        },
      })
    },
    connection: { id: row.id, ownerType: row.ownerType, ownerUserId: row.ownerUserId },
    actingAs: acting.actingAs,
    baseUrl: address ? normalisePublicUrl(address) : null,
    environment: row.environment,
    async settings() {
      const [installation] = await env.db
        .select({ settings: integrationInstallations.settings })
        .from(integrationInstallations)
        .where(
          and(
            eq(integrationInstallations.tenantId, row.tenantId),
            eq(integrationInstallations.id, row.installationId)
          )
        )
      return effectiveSettings(registered.definition, installation?.settings)
    },
  }
}
