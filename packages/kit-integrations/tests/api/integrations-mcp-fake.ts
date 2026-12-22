/**
 * An in-process fake of a remote MCP server and its authorization server, a `fetch` that never
 * touches the network. It behaves like the kit's own MCP server (`packages/kit-mcp`): Streamable
 * HTTP over POST, answering JSON or an SSE stream; a 401 whose challenge names the RFC 9728
 * resource metadata at `/.well-known/oauth-protected-resource/mcp`; an authorization server whose
 * RFC 8414 metadata advertises PKCE S256, public clients and a client metadata document as the
 * client id. Each part can be changed per test, and every request is recorded.
 */

export const MCP_URL = 'https://mcp.acme.example.com/mcp'
export const PRM_URL = 'https://mcp.acme.example.com/.well-known/oauth-protected-resource/mcp'
export const ISSUER = 'https://auth.acme.example.com'
export const TOKEN_URL = `${ISSUER}/oauth/token`
export const REGISTER_URL = `${ISSUER}/oauth/register`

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
  /** The MCP endpoint never answers. */
  hang?: boolean
  /** The MCP endpoint answers `tools/list` with this many bytes of padding. */
  hugeBytes?: number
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

  function asMetadata() {
    return {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth/authorize`,
      token_endpoint: TOKEN_URL,
      revocation_endpoint: `${ISSUER}/oauth/revoke`,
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

  function mcp(call: FakeCall, message: Record<string, unknown>): Response {
    if (!authorised(call.headers)) return challenge()
    const id = message.id
    const method = message.method
    if (method === 'initialize') {
      sessions++
      return answer(
        {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2025-11-25',
            capabilities: { tools: {} },
            serverInfo: { name: 'Acme MCP', version: '1' },
          },
        },
        { 'mcp-session-id': `session-${sessions}` }
      )
    }
    // Stateful, as a server that issues a session is: every later request must carry it.
    if (!call.headers.get('mcp-session-id')) return new Response('no session', { status: 400 })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list') {
      const tools = opts.tools ?? []
      const size = opts.pageSize ?? (tools.length || 1)
      const cursor = (message.params as { cursor?: string } | undefined)?.cursor
      const start = cursor ? Number(cursor.replace('page-', '')) : 0
      const page = tools.slice(start, start + size)
      const next = start + size < tools.length ? `page-${start + size}` : undefined
      return answer({
        jsonrpc: '2.0',
        id,
        result: {
          tools: page,
          ...(next ? { nextCursor: next } : {}),
          ...(opts.hugeBytes ? { padding: 'x'.repeat(opts.hugeBytes) } : {}),
        },
      })
    }
    if (method === 'tools/call') {
      const params = message.params as { name: string; arguments: unknown }
      if (!(opts.tools ?? []).some(t => t.name === params.name)) {
        return answer({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Unknown tool SECRET-SERVER-TEXT' },
        })
      }
      return answer({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(params.arguments) }] },
      })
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
        return new Promise<Response>((_, reject) => {
          const signal = init?.signal
          signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted', 'AbortError'))
          )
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
    if (url.href === `${ISSUER}/.well-known/oauth-authorization-server` && method === 'GET') {
      return json(asMetadata())
    }
    if (url.href === TOKEN_URL && method === 'POST') {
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
    if (url.href === REGISTER_URL && method === 'POST') {
      return json(
        { client_id: 'registered-client-1', client_secret: 'registered-secret-1' },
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
