/**
 * An in-process fake of a remote MCP server and its authorization server, a `fetch` that never
 * touches the network. Streamable HTTP over POST, answering JSON or an SSE stream, in either era:
 * `modern` (2026-07-28: no session, `_meta` on every request, the mirrored headers checked against
 * the body as a modern server must, `server/discover`, caching hints), `legacy` (2025-11-25:
 * `initialize` and a session every later request must carry, which refuses anything else with a
 * bare 400), or `dual` (both, by how the request opens). A 401 whose challenge names the RFC 9728
 * resource metadata at `/.well-known/oauth-protected-resource/mcp`; an authorization server whose
 * RFC 8414 metadata advertises PKCE S256, public clients and a client metadata document as the
 * client id. Each part can be changed per test, and every request is recorded.
 */

export const MCP_URL = 'https://mcp.acme.example.com/mcp'
export const PRM_URL = 'https://mcp.acme.example.com/.well-known/oauth-protected-resource/mcp'
export const ISSUER = 'https://auth.acme.example.com'
export const TOKEN_URL = `${ISSUER}/oauth/token`
export const REGISTER_URL = `${ISSUER}/oauth/register`
/** A second authorization server the resource metadata may move to. */
export const ISSUER_2 = 'https://login.acme.example.com'
export const TOKEN_URL_2 = `${ISSUER_2}/oauth/token`
export const REGISTER_URL_2 = `${ISSUER_2}/oauth/register`

export interface FakeCall {
  readonly url: URL
  readonly method: string
  readonly headers: Headers
  readonly body: string | null
  /** The JSON-RPC method, for a request to the MCP endpoint. */
  readonly rpc?: string
}

export interface FakeTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: Record<string, unknown>
}

export interface FakeMcpOptions {
  /** How the MCP endpoint answers: one JSON body, or an SSE stream. */
  mode?: 'json' | 'sse'
  /** Which era it speaks; `modern` by default. */
  era?: 'modern' | 'legacy' | 'dual'
  /** The modern versions it takes; any other is refused with `UnsupportedProtocolVersion`. */
  modernVersions?: string[]
  /** The caching hints on `tools/list` (modern): `ttlMs` and `cacheScope` (null leaves either out). */
  ttlMs?: number | null
  cacheScope?: 'public' | 'private' | null
  tools?: FakeTool[]
  /** Tools per `tools/list` page; every page but the last carries a `nextCursor`. */
  pageSize?: number
  /** What the MCP endpoint accepts: nothing, a bearer token in the set, or a key in a header. */
  accepts?:
    | { kind: 'none' }
    | { kind: 'bearer'; tokens: Set<string> }
    | { kind: 'header'; name: string; keys: Set<string> }
  /** Overrides of the resource metadata document. */
  prm?: Record<string, unknown>
  /** Overrides of the authorization server's metadata. */
  asMeta?: Record<string, unknown>
  /** The challenge's `resource_metadata`; the real one by default. */
  challengeMetadataUrl?: string
  /** What the token endpoint answers a form. */
  token?: (form: URLSearchParams) => Response
  /** Every `tools/call` is refused with this JSON-RPC error, as an HTTP 400. */
  callError?: { code: number; message: string }
  /** Every `tools/call` answers this text flagged `isError`. */
  callFails?: string
  /**
   * Every `tools/call` asks the person first, as MCP elicitation has it: refused with -32021 from a
   * caller that cannot, else this form with a `requestState` bound to the arguments, and done only
   * for the same arguments sent again with an answer.
   */
  asks?: { key: string; form: Record<string, unknown> }
  /** The MCP endpoint never answers. */
  hang?: boolean
  /** The MCP endpoint answers `tools/list` with this many bytes of padding. */
  hugeBytes?: number
  /** The icons its `serverInfo` names (`Icon[]`); none by default. */
  icons?: Record<string, unknown>[]
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  })

export function defaultTools(n: number): FakeTool[] {
  return Array.from({ length: n }, (_, i) => ({
    name: `tool_${i + 1}`,
    description: `Tool ${i + 1}`,
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: i % 2 === 0 },
  }))
}

/** The fake: its `fetch`, what it recorded, and the options a test may change between calls. */
export function fakeMcpServer(options: FakeMcpOptions = {}) {
  const opts: FakeMcpOptions = { mode: 'json', tools: defaultTools(3), ...options }
  const calls: FakeCall[] = []
  let sessions = 0
  const LEGACY_VERSION = '2025-11-25'
  const serverInfo = () => ({
    name: 'Acme MCP',
    version: '1',
    ...(opts.icons ? { icons: opts.icons } : {}),
  })

  function asMetadata(issuer: string) {
    return {
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['mcp:tools'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      ...opts.asMeta,
    }
  }

  function challenge() {
    return new Response(JSON.stringify({ error: 'invalid_token' }), {
      status: 401,
      headers: {
        'content-type': 'application/json',
        'www-authenticate': `Bearer resource_metadata="${opts.challengeMetadataUrl ?? PRM_URL}", scope="mcp:tools"`,
      },
    })
  }

  function authorised(headers: Headers): boolean {
    const accepts = opts.accepts ?? { kind: 'none' }
    if (accepts.kind === 'none') return true
    if (accepts.kind === 'bearer') {
      const token = headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
      return accepts.tokens.has(token)
    }
    return accepts.keys.has(headers.get(accepts.name) ?? '')
  }

  function answer(message: Record<string, unknown>, extraHeaders: Record<string, string> = {}) {
    if (opts.mode === 'sse') {
      const note = { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info' } }
      const body = `: keep-alive\n\nevent: message\ndata: ${JSON.stringify(note)}\n\nevent: message\ndata: ${JSON.stringify(message)}\n\n`
      return new Response(body, {
        headers: { 'content-type': 'text/event-stream', ...extraHeaders },
      })
    }
    return json(message, { headers: extraHeaders })
  }

  const rpcError = (id: unknown, code: number, extra: Record<string, unknown> = {}) =>
    json(
      { jsonrpc: '2.0', id, error: { code, message: 'SECRET-SERVER-TEXT', ...extra } },
      { status: 400 }
    )

  /** A modern request: the headers must mirror the body, the version must be one it takes. */
  function modern(call: FakeCall, message: Record<string, unknown>): Response {
    const id = message.id
    const method = message.method as string
    const params = (message.params ?? {}) as Record<string, unknown>
    const meta = (params._meta ?? {}) as Record<string, unknown>
    const version = meta['io.modelcontextprotocol/protocolVersion']
    const h = call.headers
    const decode = (v: string | null) => {
      const m = v?.match(/^=\?base64\?(.*)\?=$/)
      return m
        ? new TextDecoder().decode(Uint8Array.from(atob(m[1] as string), c => c.charCodeAt(0)))
        : v
    }
    if (
      h.get('mcp-protocol-version') !== version ||
      h.get('mcp-method') !== method ||
      (method === 'tools/call' && decode(h.get('mcp-name')) !== params.name) ||
      typeof meta['io.modelcontextprotocol/clientCapabilities'] !== 'object' ||
      typeof meta['io.modelcontextprotocol/clientInfo'] !== 'object'
    ) {
      return rpcError(id, -32020)
    }
    const versions = opts.modernVersions ?? ['2026-07-28']
    if (!versions.includes(version as string)) {
      return rpcError(id, -32022, {
        data: {
          supported: [...versions, ...(opts.era === 'dual' ? [LEGACY_VERSION] : [])],
          requested: version,
        },
      })
    }
    const hints = {
      ...(opts.ttlMs === null ? {} : { ttlMs: opts.ttlMs ?? 300_000 }),
      ...(opts.cacheScope === null ? {} : { cacheScope: opts.cacheScope ?? 'public' }),
    }
    if (method === 'server/discover') {
      return answer({
        jsonrpc: '2.0',
        id,
        result: {
          resultType: 'complete',
          supportedVersions: versions,
          capabilities: { tools: {} },
          _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo() },
          ...hints,
        },
      })
    }
    if (method === 'tools/call' && opts.callError) {
      return json({ jsonrpc: '2.0', id, error: opts.callError }, { status: 400 })
    }
    if (method === 'tools/call' && opts.asks) {
      const can = meta['io.modelcontextprotocol/clientCapabilities'] as { elicitation?: unknown }
      if (!can.elicitation) return rpcError(id, -32021)
      const requestState = `state:${JSON.stringify(params.arguments)}`
      const response = (params.inputResponses as Record<string, unknown> | undefined)?.[
        opts.asks.key
      ]
      if (!response || params.requestState !== requestState) {
        const { key, form } = opts.asks
        const request = { method: 'elicitation/create', params: { mode: 'form', ...form } }
        const result = {
          resultType: 'input_required',
          inputRequests: { [key]: request },
          requestState,
        }
        return answer({ jsonrpc: '2.0', id, result })
      }
    }
    if (method === 'tools/list' || method === 'tools/call') {
      const legacy = listOrCall(id, method, params)
      const result = (legacy as { result?: Record<string, unknown> }).result
      return answer(
        result
          ? {
              ...legacy,
              result: {
                resultType: 'complete',
                ...result,
                ...(method === 'tools/list' ? hints : {}),
              },
            }
          : legacy
      )
    }
    return json(
      { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } },
      { status: 404 }
    )
  }

  /** `tools/list` and `tools/call` as both eras answer them, before the era's own fields. */
  function listOrCall(id: unknown, method: string, params: Record<string, unknown>) {
    if (method === 'tools/list') {
      const tools = opts.tools ?? []
      const size = opts.pageSize ?? (tools.length || 1)
      const cursor = (params as { cursor?: string }).cursor
      const start = cursor ? Number(cursor.replace('page-', '')) : 0
      const page = tools.slice(start, start + size)
      const next = start + size < tools.length ? `page-${start + size}` : undefined
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: page,
          ...(next ? { nextCursor: next } : {}),
          ...(opts.hugeBytes ? { padding: 'x'.repeat(opts.hugeBytes) } : {}),
        },
      }
    }
    const call = params as { name: string; arguments: unknown }
    if (!(opts.tools ?? []).some(t => t.name === call.name)) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: 'Unknown tool SECRET-SERVER-TEXT' },
      }
    }
    return {
      jsonrpc: '2.0',
      id,
      result: opts.callFails
        ? { content: [{ type: 'text', text: opts.callFails }], isError: true }
        : { content: [{ type: 'text', text: JSON.stringify(call.arguments) }] },
    }
  }

  function mcp(call: FakeCall, message: Record<string, unknown>): Response {
    if (!authorised(call.headers)) return challenge()
    const era = opts.era ?? 'modern'
    const params = (message.params ?? {}) as Record<string, unknown>
    const opensModern = typeof params._meta === 'object' && message.method !== 'initialize'
    if (era === 'modern' || (era === 'dual' && opensModern)) return modern(call, message)
    const id = message.id
    const method = message.method
    if (method === 'initialize') {
      sessions++
      return answer(
        {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: LEGACY_VERSION,
            capabilities: { tools: {} },
            serverInfo: serverInfo(),
          },
        },
        { 'mcp-session-id': `session-${sessions}` }
      )
    }
    // Stateful, as a server that issues a session is: every later request must carry it.
    if (!call.headers.get('mcp-session-id')) return new Response('no session', { status: 400 })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list' || method === 'tools/call') {
      return answer(listOrCall(id, method, params))
    }
    return answer({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } })
  }

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const body =
      typeof init?.body === 'string'
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : null
    const method = (init?.method ?? 'GET').toUpperCase()
    let parsed: Record<string, unknown> | null = null
    if (url.href === MCP_URL && body) {
      try {
        parsed = JSON.parse(body) as Record<string, unknown>
      } catch {
        parsed = null
      }
    }
    const call: FakeCall = {
      url,
      method,
      headers: new Headers(init?.headers),
      body,
      ...(typeof parsed?.method === 'string' ? { rpc: parsed.method } : {}),
    }
    calls.push(call)

    if (url.href === MCP_URL && method === 'POST') {
      if (opts.hang) {
        // As `fetch` does: a signal already aborted rejects at once. On a busy machine a short
        // deadline passes before this line, and its event never comes again.
        return new Promise<Response>((_, reject) => {
          const signal = init?.signal
          const abort = () => reject(new DOMException('The operation was aborted', 'AbortError'))
          if (signal?.aborted) abort()
          else signal?.addEventListener('abort', abort, { once: true })
        })
      }
      return mcp(call, parsed ?? {})
    }
    if (url.href === PRM_URL && method === 'GET') {
      return json({
        resource: MCP_URL,
        authorization_servers: [ISSUER],
        scopes_supported: ['mcp:tools'],
        bearer_methods_supported: ['header'],
        ...opts.prm,
      })
    }
    const issuer = [ISSUER, ISSUER_2].find(i => url.origin === i)
    if (issuer && url.pathname === '/.well-known/oauth-authorization-server' && method === 'GET') {
      return json(asMetadata(issuer))
    }
    if (issuer && url.pathname === '/oauth/token' && method === 'POST') {
      const form = new URLSearchParams(body ?? '')
      if (opts.token) return opts.token(form)
      return json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'mcp:tools',
      })
    }
    if (issuer && url.pathname === '/oauth/register' && method === 'POST') {
      // Each authorization server registers its own client.
      const n = issuer === ISSUER ? 1 : 2
      return json(
        { client_id: `registered-client-${n}`, client_secret: `registered-secret-${n}` },
        { status: 201 }
      )
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch

  return {
    fetch: fetchImpl,
    calls,
    options: opts,
    /** The JSON-RPC methods the MCP endpoint was sent, in order. */
    rpcs: () => calls.filter(c => c.url.href === MCP_URL).map(c => c.rpc),
  }
}

/**
 * `scope` with a `fetch` that answers any address with a 401, for adding a server in a test that
 * never speaks to it: the add checks that something answers (`assertMcpServerAnswers`). A scope
 * that already carries a `fetch` keeps it.
 */
export function answering<S extends { readonly client?: { readonly fetch?: typeof fetch } }>(
  scope: S
): S {
  if (scope.client?.fetch) return scope
  const answers = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch
  return { ...scope, client: { ...scope.client, fetch: answers } }
}
