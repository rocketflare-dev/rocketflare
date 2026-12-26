/**
 * A remote MCP server, spoken to over Streamable HTTP: a small JSON-RPC client of `server/discover`,
 * `tools/list` (every page) and `tools/call`, in both eras of the protocol. Nothing else of the
 * protocol is spoken: no resources, prompts, sampling or listen stream, and of input requests only
 * the forms `mcp-elicitation.ts` reads, from a modern server.
 *
 * **Two eras.** MCP 2026-07-28 (modern) has no handshake and no session: every request carries its
 * version, the client's capabilities and identity in `_meta`, and its method (and for `tools/call`
 * the tool's name and its `x-mcp-header` parameters) in headers that must match the body
 * (`mcp-headers.ts`). 2025-11-25, 2025-06-18 and 2025-03-26 (legacy) open a session with
 * `initialize` and `notifications/initialized` and send `Mcp-Session-Id` on every later request.
 * This client speaks modern first and falls back as the transport's "Backward Compatibility"
 * section says:
 *
 * - **The probe is `server/discover`**, which every modern server implements and which changes
 *   nothing. A `DiscoverResult` (it lists `supportedVersions`), or a modern error (`HeaderMismatch`
 *   -32020, `MissingRequiredClientCapability` -32021, `UnsupportedProtocolVersion` -32022), means
 *   the server is modern: on -32022 (or a discover that does not list our version) the client
 *   retries with a version both speak, which may be a legacy one reached through `initialize`. A
 *   400, 404 or 405 without a modern error, a JSON-RPC error a modern server could not give to
 *   `server/discover`, or a result that is no `DiscoverResult`, means legacy: `initialize`. A 401
 *   or 403 is never a sign of either: it is the credential.
 * - **The era is remembered** (`known`, `onProtocol`: the server row keeps it). A modern server is
 *   not probed again until a request fails the way only a legacy server fails, which falls back at
 *   once; a legacy one is re-probed after `MCP_LEGACY_RECHECK_MS`, so a server that upgrades is
 *   spoken to in its new era within a day.
 * - **A result's `resultType`** is `complete` or missing (an earlier server). `input_required` is
 *   taken only by a `tools/call` whose caller can ask a person (`McpCallOptions.elicit`), the only
 *   call that declares the capability to answer one.
 * - **A broken stream is re-issued once**, as a new request with a new id: there is no resumption.
 *
 * **Why not the official client SDK.** It would bring its own OAuth, its own token store and its
 * own retry, each of which the integrations client already does under the kit's rules (the vault,
 * the single-flight refresh, host pinning, the span saying whom a call ran as). A few messages over
 * a `fetch` are less code than adapting it, and load nothing at Worker startup.
 *
 * **Every request goes through the `fetch` it is handed**: the integrations client's, pinned to the
 * server's host and carrying the connection's credential (a 401 is refreshed and retried once
 * there). On top of that this file holds a deadline for the whole exchange, the answer's body
 * included (`timeoutMs`); a size cap on each answer, counted while streaming (`maxMessageBytes`);
 * both answer shapes (one JSON body, or an SSE stream read until the response with the request's id
 * arrives); and `tools/list` pagination, bounded in pages and tools, with the list's caching hints.
 *
 * Every error is an `McpClientError` whose message is a fixed sentence: never the server's text, a
 * header or a body, so it can be logged and shown.
 */

import type { ToolQuestion } from '@rocketflare/kit-ai/tool-loop/internal/question'
import type { McpEra, McpProtocolRecord, McpToolsCache } from '../table-types'
import { IntegrationError } from './errors'
import { answerParams, readQuestion } from './mcp-elicitation'
import { encodeMcpHeaderValue, mcpHeaderParams, mcpParamHeaders } from './mcp-headers'
import { iconsOf, type McpIcon } from './mcp-logo'

/** The version asked for first. */
export const MCP_PROTOCOL_VERSION = '2026-07-28'
/** Versions without a handshake, newest first. */
export const MCP_MODERN_PROTOCOL_VERSIONS: readonly string[] = ['2026-07-28']
/** Versions opened with `initialize`, newest first. */
export const MCP_LEGACY_PROTOCOL_VERSIONS: readonly string[] = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
]
export const MCP_SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [
  ...MCP_MODERN_PROTOCOL_VERSIONS,
  ...MCP_LEGACY_PROTOCOL_VERSIONS,
]
/** How long a server found legacy is spoken to without asking again whether it is modern. */
export const MCP_LEGACY_RECHECK_MS = 24 * 60 * 60 * 1000

/** The JSON-RPC errors only a modern server gives. */
export const MCP_HEADER_MISMATCH = -32020
export const MCP_MISSING_CAPABILITY = -32021
export const MCP_UNSUPPORTED_VERSION = -32022
const MODERN_ERRORS = new Set([
  MCP_HEADER_MISMATCH,
  MCP_MISSING_CAPABILITY,
  MCP_UNSUPPORTED_VERSION,
])

export type { McpEra, McpProtocolRecord, McpToolsCache }

export interface McpLimits {
  /** One exchange, the answer's body included. */
  readonly timeoutMs: number
  /** The most one answer may carry. */
  readonly maxMessageBytes: number
  /** `tools/list` pages read before giving up. */
  readonly maxPages: number
  /** Tools kept from `tools/list`, over every page. */
  readonly maxTools: number
}

export const DEFAULT_MCP_LIMITS: McpLimits = {
  timeoutMs: 30_000,
  maxMessageBytes: 2 * 1024 * 1024,
  maxPages: 20,
  maxTools: 1000,
}

export type McpClientErrorCode =
  /** The server refused the credential (after the client's one refresh). */
  | 'unauthorized'
  | 'timeout'
  | 'too_large'
  /** Not JSON-RPC, not the answer asked for, or a version this client does not speak. */
  | 'protocol'
  /** The server answered the request with a JSON-RPC error. */
  | 'rpc_error'
  /** A 5xx, a network failure, or a status this client cannot use. */
  | 'unreachable'

export class McpClientError extends Error {
  constructor(
    readonly code: McpClientErrorCode,
    message: string,
    /** `reason` is the server's own words: data for a model, marked so, and never logged. */
    readonly extra: { status?: number; rpcCode?: number; reason?: string } = {}
  ) {
    super(message)
    this.name = 'McpClientError'
  }
}

/** One tool as `tools/list` gave it, in the shape the cache keeps. */
export interface McpListedTool {
  readonly name: string
  readonly title: string | null
  readonly description: string | null
  readonly inputSchema: Record<string, unknown>
  readonly readOnlyHint: boolean | null
}

/** Every page of `tools/list`, with the caching hints the pages gave. */
export interface McpToolList {
  readonly tools: McpListedTool[]
  /**
   * How long the list may be considered fresh: the shortest of the pages' `ttlMs` (a negative one
   * is 0). Null when a page gave none, as a legacy server does: the cache's own rule decides.
   */
  readonly ttlMs: number | null
  /** `private` when any page was; null when no page said. */
  readonly cacheScope: 'public' | 'private' | null
  /** Tools left out because their definition is invalid, and why: for a warning, never shown raw. */
  readonly dropped: readonly { name: string; reason: string }[]
}

/** What `tools/call` answered: the content as the server gave it, never read here. */
export interface McpToolResult {
  readonly content: readonly unknown[]
  readonly isError: boolean
  readonly structuredContent?: unknown
  /** The server did nothing yet and asks the person this first; only where `elicit` was given. */
  readonly question?: ToolQuestion
}

/** A call whose caller can put a server's question to a person. */
export interface McpCallOptions {
  readonly elicit?: {
    /** The server's title, for a question that has none. */
    readonly server: string
    /** The person's answer to the question an earlier, identical call stopped at. */
    readonly answered?: { readonly choice: string; readonly resume: unknown }
  }
}

/** Who answered, and in which era. */
export interface McpServerHello {
  readonly era: McpEra
  readonly protocolVersion: string
  readonly serverName: string | null
  /** The icons it names for itself (`serverInfo.icons`), by shape only: `mcp-logo.ts` fetches one. */
  readonly icons: readonly McpIcon[]
}

export interface McpSession {
  /**
   * Learn which era and version the server speaks: `server/discover`, else `initialize` (and
   * `notifications/initialized`). Health is this succeeding. The other methods open by themselves.
   */
  open(): Promise<McpServerHello>
  listTools(): Promise<McpToolList>
  /**
   * Call `name`. `inputSchema` is the tool's as it was listed: its `x-mcp-header` parameters are
   * mirrored as headers; a schema whose annotations are invalid refuses the call.
   */
  callTool(
    name: string,
    args: Record<string, unknown>,
    inputSchema?: Record<string, unknown>,
    options?: McpCallOptions
  ): Promise<McpToolResult>
}

export interface McpSessionOptions {
  /** What an earlier exchange learned of this server. */
  readonly known?: McpProtocolRecord | null
  /** Told when this session learns the era or it changes, to remember it. */
  readonly onProtocol?: (record: McpProtocolRecord) => void | Promise<void>
  readonly now?: () => Date
  /** What the app calls itself to the server, which may name it to the person. */
  readonly clientName?: string
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

const CLIENT_INFO = { name: 'integrations-client', version: '1' }
const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'
const META_CLIENT = 'io.modelcontextprotocol/clientInfo'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/
/** Methods whose `Mcp-Name` header mirrors `params.name` or `params.uri`. */
const NAMED = new Set(['tools/call', 'resources/read', 'prompts/get'])

/** What one POST came to, before the era's rules read it. */
type Outcome =
  | { readonly kind: 'result'; readonly result: unknown }
  | {
      readonly kind: 'rpc_error'
      readonly code: number | null
      readonly data: unknown
      readonly reason: string | null
      readonly status: number
    }
  | { readonly kind: 'status'; readonly status: number }
  /** An SSE stream that ended without the response: re-issued once with a new id. */
  | { readonly kind: 'broken' }

/** A session with the server at `endpoint`, every request through `fetchImpl`. */
export function createMcpSession(
  fetchImpl: FetchLike,
  endpoint: string,
  limits: Partial<McpLimits> = {},
  options: McpSessionOptions = {}
): McpSession {
  const lim = { ...DEFAULT_MCP_LIMITS, ...limits }
  const now = options.now ?? (() => new Date())
  const clientInfo = { ...CLIENT_INFO, ...(options.clientName && { name: options.clientName }) }
  let era: McpEra | null = null
  let version: string | null = null
  let sessionId: string | null = null
  let hello: McpServerHello | null = null
  /** `era` as it is now: the helpers below change it. */
  const eraNow = (): McpEra | null => era
  /** This session asked the server itself, so a failure is not a stale memory. */
  let probed = false
  let nextId = 1

  async function remember(): Promise<void> {
    if (!era || !version) return
    const known = options.known
    const recheckDue =
      known?.era === 'legacy' &&
      Date.parse(known.checkedAt) + MCP_LEGACY_RECHECK_MS <= now().getTime()
    if (known && known.era === era && known.version === version && !recheckDue) return
    await options.onProtocol?.({ era, version, checkedAt: now().toISOString() })
  }

  function headersFor(
    method: string,
    params: Record<string, unknown>,
    extra: Record<string, string>
  ) {
    const h = new Headers({
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    })
    if (era === 'modern' && version) {
      h.set('mcp-protocol-version', version)
      h.set('mcp-method', method)
      const name = typeof params.name === 'string' ? params.name : params.uri
      if (NAMED.has(method) && typeof name === 'string')
        h.set('mcp-name', encodeMcpHeaderValue(name))
      for (const [key, value] of Object.entries(extra)) h.set(key, value)
    } else {
      if (sessionId) h.set('mcp-session-id', sessionId)
      if (version) h.set('mcp-protocol-version', version)
    }
    return h
  }

  async function post(init: RequestInit, deadline: AbortSignal): Promise<Response> {
    try {
      return await fetchImpl(endpoint, { ...init, method: 'POST', signal: deadline })
    } catch (error) {
      if (deadline.aborted)
        throw new McpClientError('timeout', 'The MCP server did not answer in time')
      if (error instanceof IntegrationError) throw error
      throw new McpClientError('unreachable', 'The MCP server could not be reached')
    }
  }

  /** One request in the current era, its answer read into an `Outcome`. */
  async function exchange(
    method: string,
    params: Record<string, unknown>,
    extra: Record<string, string> = {},
    elicits = false
  ): Promise<Outcome> {
    const id = nextId++
    const body =
      era === 'modern' && version
        ? {
            ...params,
            _meta: {
              ...asObject(params._meta),
              [META_VERSION]: version,
              // A list says what the app can do; a call, what this one can: nobody to ask, no form.
              [META_CAPABILITIES]:
                elicits || method === 'tools/list' ? { elicitation: { form: {} } } : {},
              [META_CLIENT]: clientInfo,
            },
          }
        : params
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), lim.timeoutMs)
    try {
      const response = await post(
        {
          headers: headersFor(method, params, extra),
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params: body }),
        },
        controller.signal
      )
      const status = response.status
      if (status === 401 || status === 403) {
        void response.body?.cancel().catch(() => {})
        throw new McpClientError('unauthorized', 'The MCP server refused the credential', {
          status,
        })
      }
      if (method === 'initialize' && response.ok) sessionId = response.headers.get('mcp-session-id')
      const type = (response.headers.get('content-type') ?? '').toLowerCase()
      if (!response.ok) {
        // A modern server explains a 4xx with a JSON-RPC error; anything else is just the status.
        if (!type.startsWith('application/json')) {
          void response.body?.cancel().catch(() => {})
          return { kind: 'status', status }
        }
        const parsed = asObject(
          safeJson(await readCapped(response, lim.maxMessageBytes, controller.signal))
        )
        const error = asObject(parsed?.error)
        if (!error) return { kind: 'status', status }
        return {
          kind: 'rpc_error',
          code: typeof error.code === 'number' ? error.code : null,
          data: error.data,
          reason: reasonOf(error),
          status,
        }
      }
      let message: RpcMessage | null
      if (type.startsWith('text/event-stream')) {
        message = await readSse(response, id, lim.maxMessageBytes, controller.signal)
        if (!message) return { kind: 'broken' }
      } else if (type.startsWith('application/json')) {
        message = pickResponse(
          parseJson(await readCapped(response, lim.maxMessageBytes, controller.signal)),
          id
        )
      } else {
        void response.body?.cancel().catch(() => {})
        throw new McpClientError('protocol', 'The MCP server did not answer with JSON')
      }
      if (!message) throw new McpClientError('protocol', 'The MCP server sent no answer')
      if ('error' in message && message.error !== undefined) {
        const error = asObject(message.error)
        return {
          kind: 'rpc_error',
          code: typeof error?.code === 'number' ? error.code : null,
          data: error?.data,
          reason: reasonOf(error),
          status,
        }
      }
      return { kind: 'result', result: message.result }
    } catch (error) {
      if (error instanceof McpClientError || error instanceof IntegrationError) {
        // A cap the client itself hit while the body streamed is ours to name.
        if (error instanceof IntegrationError && error.code === 'response_too_large') {
          throw new McpClientError('too_large', 'The MCP server answered with too much')
        }
        throw error
      }
      if (controller.signal.aborted) {
        throw new McpClientError('timeout', 'The MCP server did not answer in time')
      }
      throw new McpClientError('protocol', 'The MCP server sent an answer that could not be read')
    } finally {
      clearTimeout(timer)
    }
  }

  /** A legacy notification: no id, answered 202 with no body. */
  async function notify(method: string): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), lim.timeoutMs)
    try {
      const response = await post(
        { headers: headersFor(method, {}, {}), body: JSON.stringify({ jsonrpc: '2.0', method }) },
        controller.signal
      )
      void response.body?.cancel().catch(() => {})
      if (response.status === 401 || response.status === 403) {
        throw new McpClientError('unauthorized', 'The MCP server refused the credential', {
          status: response.status,
        })
      }
      if (!response.ok) {
        throw new McpClientError('unreachable', `The MCP server answered ${response.status}`, {
          status: response.status,
        })
      }
    } finally {
      clearTimeout(timer)
    }
  }

  /** An outcome as the caller sees it: the result object, or the refusal in our words. */
  function settle(outcome: Outcome, elicits = false): Record<string, unknown> {
    if (outcome.kind === 'broken') {
      throw new McpClientError('protocol', 'The MCP server sent no answer')
    }
    if (outcome.kind === 'status') {
      throw new McpClientError('unreachable', `The MCP server answered ${outcome.status}`, {
        status: outcome.status,
      })
    }
    if (outcome.kind === 'rpc_error') {
      throw new McpClientError('rpc_error', 'The MCP server refused the request', {
        ...(outcome.code !== null ? { rpcCode: outcome.code } : {}),
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        status: outcome.status,
      })
    }
    const result = asObject(outcome.result)
    if (!result) throw new McpClientError('protocol', 'The MCP server sent no result')
    const resultType = result.resultType
    if (resultType === 'input_required') {
      if (elicits) return result
      throw cannotAsk()
    }
    if (resultType !== undefined && resultType !== 'complete') {
      throw new McpClientError('protocol', 'The MCP server sent a result this app cannot read')
    }
    return result
  }

  /** Does this answer to `method` say the server is legacy, rather than refusing the request? */
  function legacySign(outcome: Outcome, method: string): boolean {
    if (outcome.kind === 'status') return [400, 404, 405].includes(outcome.status)
    if (
      outcome.kind !== 'rpc_error' ||
      (outcome.code !== null && MODERN_ERRORS.has(outcome.code))
    ) {
      return false
    }
    // A modern server implements server/discover: any other error to it is a legacy server's.
    if (method === 'server/discover') return true
    // A modern 404 is "method not found"; a legacy server's 4xx is "no session".
    if (outcome.status === 404 && outcome.code === -32601) return false
    return [400, 404, 405].includes(outcome.status)
  }

  /** The versions both sides speak, from a server's list: a modern one first. */
  function mutual(supported: unknown): { era: McpEra; version: string } | null {
    const list = Array.isArray(supported) ? supported.filter(v => typeof v === 'string') : []
    const modern = MCP_MODERN_PROTOCOL_VERSIONS.find(v => list.includes(v))
    if (modern) return { era: 'modern', version: modern }
    const legacy = MCP_LEGACY_PROTOCOL_VERSIONS.find(v => list.includes(v))
    return legacy ? { era: 'legacy', version: legacy } : null
  }

  function unsupported(): never {
    throw new McpClientError('protocol', 'The MCP server speaks a version this app does not')
  }

  /** Move to `target` (a version the server listed): modern at once, legacy by `initialize`. */
  async function switchTo(target: { era: McpEra; version: string } | null): Promise<void> {
    if (!target) unsupported()
    if (target.era === 'legacy') return initializeLegacy(target.version)
    era = 'modern'
    version = target.version
    await remember()
  }

  async function initializeLegacy(preferred: string = MCP_LEGACY_PROTOCOL_VERSIONS[0] as string) {
    era = 'legacy'
    version = null
    sessionId = null
    probed = true
    const result = settle(
      await exchange('initialize', {
        protocolVersion: preferred,
        capabilities: {},
        clientInfo,
      })
    )
    const agreed = typeof result.protocolVersion === 'string' ? result.protocolVersion : ''
    if (!MCP_LEGACY_PROTOCOL_VERSIONS.includes(agreed)) unsupported()
    version = agreed
    await notify('notifications/initialized')
    hello = {
      era: 'legacy',
      protocolVersion: agreed,
      serverName: nameOf(result.serverInfo),
      icons: iconsOf(result.serverInfo),
    }
    await remember()
  }

  /** `server/discover` in the modern era; else the fallback the answer calls for. */
  async function discover(): Promise<void> {
    probed = true
    era = 'modern'
    version ??= MCP_PROTOCOL_VERSION
    for (let attempt = 0; attempt < 3; attempt++) {
      const outcome = await exchange('server/discover', {})
      if (outcome.kind === 'rpc_error' && outcome.code === MCP_UNSUPPORTED_VERSION) {
        // The version it lists may be the one just sent: sent again, within the attempts.
        await switchTo(mutual(asObject(outcome.data)?.supported))
        if (eraNow() === 'legacy') return
        continue
      }
      if (outcome.kind === 'broken') continue
      if (legacySign(outcome, 'server/discover')) return initializeLegacy()
      const result = settle(outcome)
      const offered = result.supportedVersions
      // Not a DiscoverResult (one lists the versions it speaks): a legacy server that answers any
      // method it does not know with an empty result.
      if (!Array.isArray(offered)) return initializeLegacy()
      if (!offered.includes(version)) {
        await switchTo(mutual(offered))
        if (eraNow() === 'legacy') return
        continue
      }
      const info = asObject(result._meta)?.[META_SERVER] ?? result.serverInfo
      hello = {
        era: 'modern',
        protocolVersion: version as string,
        serverName: nameOf(info),
        icons: iconsOf(info),
      }
      await remember()
      return
    }
    unsupported()
  }

  /** Settle the era before a request: what is remembered while it holds, else the probe. */
  async function ensureEra(): Promise<void> {
    if (era) return
    const known = options.known
    if (known?.era === 'modern' && MCP_MODERN_PROTOCOL_VERSIONS.includes(known.version)) {
      era = 'modern'
      version = known.version
      return
    }
    const fresh =
      known?.era === 'legacy' &&
      MCP_LEGACY_PROTOCOL_VERSIONS.includes(known.version) &&
      Date.parse(known.checkedAt) + MCP_LEGACY_RECHECK_MS > now().getTime()
    if (fresh) return initializeLegacy(known.version)
    return discover()
  }

  /** One request with the era's rules: renegotiate, fall back, re-issue, renew a lost session. */
  async function call(
    method: string,
    params: Record<string, unknown>,
    extra: Record<string, string> = {},
    elicits = false
  ): Promise<Record<string, unknown>> {
    await ensureEra()
    let reissued = false
    let renewed = false
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = era
      const outcome = await exchange(method, params, extra, elicits)
      if (outcome.kind === 'broken' && !reissued) {
        reissued = true
        continue
      }
      if (current === 'legacy') {
        // The session is gone (2025-11-25): open a new one and send the request again, once.
        if (outcome.kind === 'status' && outcome.status === 404 && sessionId && !renewed) {
          renewed = true
          await initializeLegacy(version ?? undefined)
          continue
        }
        return settle(outcome, elicits)
      }
      if (outcome.kind === 'rpc_error' && outcome.code === MCP_UNSUPPORTED_VERSION) {
        await switchTo(mutual(asObject(outcome.data)?.supported))
        continue
      }
      // What was remembered no longer holds: the server answers as a legacy one now.
      if (!probed && legacySign(outcome, method)) {
        await initializeLegacy()
        continue
      }
      return settle(outcome, elicits)
    }
    unsupported()
  }

  return {
    async open() {
      await ensureEra()
      if (!hello) await discover()
      return hello as McpServerHello
    },

    async listTools() {
      const tools: McpListedTool[] = []
      const dropped: { name: string; reason: string }[] = []
      const seen = new Set<string>()
      let ttlMs: number | null = Number.POSITIVE_INFINITY
      let scope: 'public' | 'private' | null | undefined
      let cursor: string | undefined
      for (let page = 0; page < lim.maxPages; page++) {
        const result = await call('tools/list', cursor ? { cursor } : {})
        if (!Array.isArray(result.tools)) {
          throw new McpClientError('protocol', 'The MCP server sent no tool list')
        }
        const ttl = result.ttlMs
        ttlMs =
          ttlMs === null || typeof ttl !== 'number' || !Number.isFinite(ttl)
            ? null
            : Math.min(ttlMs, Math.max(0, Math.floor(ttl)))
        const pageScope =
          result.cacheScope === 'private' || result.cacheScope === 'public'
            ? result.cacheScope
            : null
        scope =
          scope === 'private' || pageScope === 'private'
            ? 'private'
            : scope === undefined || scope === pageScope
              ? pageScope
              : null
        let full = false
        for (const raw of result.tools) {
          const tool = listedTool(raw)
          if (!tool) continue
          const headers = mcpHeaderParams(tool.inputSchema)
          if (!headers.ok) {
            dropped.push({ name: tool.name, reason: headers.reason })
            continue
          }
          if (seen.has(tool.name)) continue
          seen.add(tool.name)
          tools.push(tool)
          if (tools.length >= lim.maxTools) {
            full = true
            break
          }
        }
        const next = result.nextCursor
        if (full || typeof next !== 'string' || next === '' || next === cursor) break
        cursor = next
      }
      return {
        tools,
        ttlMs: ttlMs === Number.POSITIVE_INFINITY ? null : ttlMs,
        cacheScope: scope ?? null,
        dropped,
      }
    },

    async callTool(name, args, inputSchema, { elicit } = {}) {
      let extra: Record<string, string> = {}
      if (inputSchema) {
        const headers = mcpHeaderParams(inputSchema)
        if (!headers.ok) {
          throw new McpClientError('protocol', 'The tool’s definition is not one this app can call')
        }
        extra = mcpParamHeaders(headers.params, args)
      }
      const answer = elicit?.answered
      const result = await call(
        'tools/call',
        { name, arguments: args, ...(answer && answerParams(answer.resume, answer.choice)) },
        extra,
        elicit !== undefined
      )
      if (elicit && result.resultType === 'input_required') {
        const question = readQuestion(result, elicit.server)
        if (!question) throw cannotAsk()
        return { content: [], isError: false, question }
      }
      if (!Array.isArray(result.content)) {
        throw new McpClientError('protocol', 'The MCP server sent no tool result')
      }
      return {
        content: result.content,
        isError: result.isError === true,
        ...(result.structuredContent !== undefined
          ? { structuredContent: result.structuredContent }
          : {}),
      }
    },
  }
}

/** The server asks something this app cannot put to a person: as if it had said so itself. */
const cannotAsk = () =>
  new McpClientError('rpc_error', 'The MCP server asked for input this app cannot give', {
    rpcCode: MCP_MISSING_CAPABILITY,
  })

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** A JSON-RPC error's message, capped, or null. */
function reasonOf(error: Record<string, unknown> | null): string | null {
  const message = error?.message
  return typeof message === 'string' && message.trim() ? message.trim().slice(0, 500) : null
}

function nameOf(info: unknown): string | null {
  const name = asObject(info)?.name
  return typeof name === 'string' ? name.slice(0, 200) : null
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** One listed tool in the cache's shape, or null for one this app will not keep. */
function listedTool(raw: unknown): McpListedTool | null {
  const tool = asObject(raw)
  if (!tool || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name)) return null
  const schema = asObject(tool.inputSchema)
  if (!schema) return null
  const annotations = asObject(tool.annotations)
  const hint = annotations?.readOnlyHint
  const text = (value: unknown, max?: number) =>
    typeof value === 'string' && value.trim() ? value.slice(0, max) : null
  return {
    name: tool.name,
    title: text(tool.title, 500) ?? text(annotations?.title, 500),
    // Whole: `maxMessageBytes` bounds the answer it came in, and `mcp-instructions.ts` what a model is sent.
    description: text(tool.description),
    inputSchema: schema,
    readOnlyHint: typeof hint === 'boolean' ? hint : null,
  }
}

interface RpcMessage {
  readonly id?: unknown
  readonly result?: unknown
  readonly error?: unknown
  readonly method?: unknown
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new McpClientError('protocol', 'The MCP server sent an answer that could not be read')
  }
}

/** The response to `id` in a JSON body: one message, or a batch holding it. */
function pickResponse(parsed: unknown, id: number): RpcMessage | null {
  const messages = Array.isArray(parsed) ? parsed : [parsed]
  for (const message of messages) {
    const m = asObject(message) as RpcMessage | null
    if (m && m.id === id && ('result' in m || 'error' in m)) return m
  }
  return null
}

/** The body as text, at most `max` bytes, counted while it streams. */
async function readCapped(response: Response, max: number, signal: AbortSignal): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    void response.body?.cancel().catch(() => {})
    throw new McpClientError('too_large', 'The MCP server answered with too much')
  }
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let total = 0
  for (;;) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {})
      throw new McpClientError('timeout', 'The MCP server did not answer in time')
    }
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      throw new McpClientError('too_large', 'The MCP server answered with too much')
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

/**
 * Read an SSE stream until the response to `id` arrives, then stop reading. Events are separated by
 * a blank line; an event's `data:` lines joined by a newline are one JSON-RPC message. Everything
 * else on the way (a notification, a request from the server, a comment) is skipped. The cap counts
 * every byte of the stream, so a server that never answers and never stops is cut off.
 */
async function readSse(
  response: Response,
  id: number,
  max: number,
  signal: AbortSignal
): Promise<RpcMessage | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let buffer = ''
  let total = 0
  const take = (block: string): RpcMessage | null => {
    const data = block
      .split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).replace(/^ /, ''))
      .join('\n')
    if (!data) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return null
    }
    return pickResponse(parsed, id)
  }
  try {
    for (;;) {
      if (signal.aborted)
        throw new McpClientError('timeout', 'The MCP server did not answer in time')
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        return buffer.trim() ? take(buffer) : null
      }
      total += value.byteLength
      if (total > max)
        throw new McpClientError('too_large', 'The MCP server answered with too much')
      buffer += decoder.decode(value, { stream: true })
      for (;;) {
        const match = /\r?\n\r?\n/.exec(buffer)
        if (!match) break
        const block = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        const message = take(block)
        if (message) return message
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
