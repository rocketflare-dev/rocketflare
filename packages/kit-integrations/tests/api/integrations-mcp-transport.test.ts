/**
 * The MCP transport (`src/client/mcp-transport.ts`) against the in-process fake server, in both
 * eras: 2026-07-28 first (no handshake, `_meta` and the mirrored headers on every request), the
 * 2025 `initialize` and session reached by the fallback, the era remembered, both answer shapes,
 * pagination with its caching hints, and the limits that keep a server from holding a request or
 * flooding it. Every refusal is a fixed sentence: nothing the server said.
 */
import { describe, expect, it } from 'vitest'
import {
  createMcpSession,
  MCP_LEGACY_RECHECK_MS,
  McpClientError,
  type McpProtocolRecord,
} from '../../src/client/mcp-transport'
import { defaultTools, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'

async function failure(run: () => Promise<unknown>): Promise<McpClientError> {
  try {
    await run()
  } catch (error) {
    return error as McpClientError
  }
  throw new Error('expected a failure')
}

const bodyOf = (call: { body: string | null }) =>
  JSON.parse(call.body as string) as { method: string; params: Record<string, unknown> }

describe.each(['json', 'sse'] as const)('a modern server that answers %s', mode => {
  it('R1 speaks 2026-07-28 first: no handshake, _meta on every request, and headers that match it', async () => {
    const server = fakeMcpServer({ mode })
    const learned: McpProtocolRecord[] = []
    const session = createMcpSession(
      server.fetch,
      MCP_URL,
      {},
      { onProtocol: r => void learned.push(r) }
    )
    expect(await session.open()).toEqual({
      era: 'modern',
      protocolVersion: '2026-07-28',
      serverName: 'Acme MCP',
      icons: [],
    })
    const list = await session.listTools()
    expect(list.tools.map(t => [t.name, t.readOnlyHint])).toEqual([
      ['tool_1', true],
      ['tool_2', false],
      ['tool_3', true],
    ])
    expect(list).toMatchObject({ ttlMs: 300_000, cacheScope: 'public' })
    const result = await session.callTool('tool_2', { q: 'x' })
    expect(result).toEqual({ content: [{ type: 'text', text: '{"q":"x"}' }], isError: false })
    expect(server.rpcs()).toEqual(['server/discover', 'tools/list', 'tools/call'])
    for (const call of server.calls) {
      const { method, params } = bodyOf(call)
      const meta = params._meta as Record<string, unknown>
      expect(meta['io.modelcontextprotocol/protocolVersion']).toBe('2026-07-28')
      // A call made with nobody to ask says so; the list says what the app can do.
      expect(meta['io.modelcontextprotocol/clientCapabilities']).toEqual(
        method === 'tools/list' ? { elicitation: { form: {} } } : {}
      )
      expect(meta['io.modelcontextprotocol/clientInfo']).toMatchObject({ name: expect.any(String) })
      expect(call.headers.get('mcp-protocol-version')).toBe('2026-07-28')
      expect(call.headers.get('mcp-method')).toBe(method)
      expect(call.headers.get('mcp-name')).toBe(method === 'tools/call' ? 'tool_2' : null)
      expect(call.headers.get('mcp-session-id')).toBeNull()
      expect(call.headers.get('accept')).toBe('application/json, text/event-stream')
    }
    expect(learned).toEqual([
      { era: 'modern', version: '2026-07-28', checkedAt: expect.any(String) },
    ])
  })
})

describe('the fallback to the 2025 era', () => {
  it('a 2025-only server is reached through initialize after the modern probe, and its session is kept', async () => {
    const server = fakeMcpServer({ era: 'legacy' })
    const learned: McpProtocolRecord[] = []
    const session = createMcpSession(
      server.fetch,
      MCP_URL,
      {},
      { onProtocol: r => void learned.push(r) }
    )
    expect((await session.listTools()).tools).toHaveLength(3)
    await session.callTool('tool_1', {})
    expect(server.rpcs()).toEqual([
      'server/discover',
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
    ])
    for (const call of server.calls.slice(2)) {
      expect(call.headers.get('mcp-session-id')).toBe('session-1')
      expect(call.headers.get('mcp-protocol-version')).toBe('2025-11-25')
      expect(call.headers.get('mcp-method')).toBeNull()
    }
    // A legacy request carries no modern _meta.
    expect(bodyOf(server.calls[3] as never).params._meta).toBeUndefined()
    expect(learned).toEqual([
      { era: 'legacy', version: '2025-11-25', checkedAt: expect.any(String) },
    ])
  })

  it('the era remembered is used without probing; a stale legacy one is probed again', async () => {
    const now = new Date('2026-12-22T10:00:00Z')
    const modern = fakeMcpServer()
    const known: McpProtocolRecord = {
      era: 'modern',
      version: '2026-07-28',
      checkedAt: now.toISOString(),
    }
    await createMcpSession(modern.fetch, MCP_URL, {}, { known }).callTool('tool_1', {})
    expect(modern.rpcs()).toEqual(['tools/call'])

    const legacy = fakeMcpServer({ era: 'legacy' })
    const fresh: McpProtocolRecord = {
      era: 'legacy',
      version: '2025-11-25',
      checkedAt: now.toISOString(),
    }
    const told: McpProtocolRecord[] = []
    await createMcpSession(
      legacy.fetch,
      MCP_URL,
      {},
      { known: fresh, now: () => now, onProtocol: r => void told.push(r) }
    ).listTools()
    expect(legacy.rpcs()).toEqual(['initialize', 'notifications/initialized', 'tools/list'])
    expect(told).toEqual([])

    // A day later the server has upgraded: the re-check finds it modern.
    const upgraded = fakeMcpServer({ era: 'dual' })
    const later = new Date(now.getTime() + MCP_LEGACY_RECHECK_MS + 1)
    await createMcpSession(
      upgraded.fetch,
      MCP_URL,
      {},
      { known: fresh, now: () => later, onProtocol: r => void told.push(r) }
    ).listTools()
    expect(upgraded.rpcs()).toEqual(['server/discover', 'tools/list'])
    expect(told).toEqual([{ era: 'modern', version: '2026-07-28', checkedAt: later.toISOString() }])
  })

  it('a server remembered as modern that now answers as a 2025 one falls back at once', async () => {
    const server = fakeMcpServer({ era: 'legacy' })
    const told: McpProtocolRecord[] = []
    const known: McpProtocolRecord = {
      era: 'modern',
      version: '2026-07-28',
      checkedAt: new Date().toISOString(),
    }
    await createMcpSession(
      server.fetch,
      MCP_URL,
      {},
      { known, onProtocol: r => void told.push(r) }
    ).callTool('tool_1', { a: 1 })
    expect(server.rpcs()).toEqual([
      'tools/call',
      'initialize',
      'notifications/initialized',
      'tools/call',
    ])
    expect(told.map(r => r.era)).toEqual(['legacy'])
  })

  it('UnsupportedProtocolVersion is a modern answer: the client takes a version both speak', async () => {
    // It lists only 2025-11-25 beside a version this client does not speak: initialize at it.
    const dual = fakeMcpServer({ era: 'dual', modernVersions: ['2027-01-01'] })
    expect(await createMcpSession(dual.fetch, MCP_URL).open()).toMatchObject({
      era: 'legacy',
      protocolVersion: '2025-11-25',
    })
    expect(dual.rpcs()).toEqual(['server/discover', 'initialize', 'notifications/initialized'])
    expect(bodyOf(dual.calls[1] as never).params.protocolVersion).toBe('2025-11-25')

    // It lists nothing this client speaks: refused in our words, with no blind fallback.
    const alien = fakeMcpServer({ modernVersions: ['2027-01-01'] })
    const error = await failure(() => createMcpSession(alien.fetch, MCP_URL).listTools())
    expect(error.code).toBe('protocol')
    expect(error.message).not.toContain('SECRET-SERVER-TEXT')
    expect(alien.rpcs()).toEqual(['server/discover'])
  })

  it('a refused credential is never taken for a legacy server', async () => {
    const locked = fakeMcpServer({
      era: 'legacy',
      accepts: { kind: 'bearer', tokens: new Set(['t']) },
    })
    expect((await failure(() => createMcpSession(locked.fetch, MCP_URL).open())).code).toBe(
      'unauthorized'
    )
    expect(locked.rpcs()).toEqual(['server/discover'])
  })
})

describe('x-mcp-header', () => {
  const annotated = {
    name: 'run_sql',
    inputSchema: {
      type: 'object',
      properties: {
        region: { type: 'string', 'x-mcp-header': 'Region' },
        priority: { type: 'integer', 'x-mcp-header': 'Priority' },
        verbose: { type: 'boolean', 'x-mcp-header': 'Verbose' },
        note: { type: 'string', 'x-mcp-header': 'Note' },
        nested: {
          type: 'object',
          properties: { zone: { type: 'string', 'x-mcp-header': 'Zone' } },
        },
        query: { type: 'string' },
      },
    },
  }
  const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

  it('mirrors each annotated value as Mcp-Param-{Name}, encoded where it must be, and nothing else', async () => {
    const server = fakeMcpServer({ tools: [annotated] })
    const session = createMcpSession(server.fetch, MCP_URL)
    const [tool] = (await session.listTools()).tools
    await session.callTool(
      'run_sql',
      {
        region: 'us-west1',
        priority: 42,
        verbose: null,
        note: 'Hello, 世界',
        nested: { zone: ' b ' },
        query: 'SELECT 1',
      },
      tool?.inputSchema
    )
    const call = server.calls.at(-1)
    const params = [...(call?.headers.entries() ?? [])].filter(([k]) => k.startsWith('mcp-param-'))
    expect(Object.fromEntries(params)).toEqual({
      'mcp-param-region': 'us-west1',
      'mcp-param-priority': '42',
      'mcp-param-note': `=?base64?${b64('Hello, 世界')}?=`,
      'mcp-param-zone': `=?base64?${b64(' b ')}?=`,
    })
  })

  it('a tool whose annotation is invalid is left out of the list, the others kept', async () => {
    const bad = (name: string, properties: Record<string, unknown>) => ({
      name,
      inputSchema: { type: 'object', properties },
    })
    const server = fakeMcpServer({
      tools: [
        annotated,
        bad('empty', { a: { type: 'string', 'x-mcp-header': '' } }),
        bad('spaced', { a: { type: 'string', 'x-mcp-header': 'Has Space' } }),
        bad('twice', {
          a: { type: 'string', 'x-mcp-header': 'Dup' },
          b: { type: 'string', 'x-mcp-header': 'dup' },
        }),
        bad('number', { a: { type: 'number', 'x-mcp-header': 'N' } }),
        bad('in_items', { a: { type: 'array', items: { type: 'string', 'x-mcp-header': 'I' } } }),
      ],
    })
    const list = await createMcpSession(server.fetch, MCP_URL).listTools()
    expect(list.tools.map(t => t.name)).toEqual(['run_sql'])
    expect(list.dropped.map(d => d.name)).toEqual([
      'empty',
      'spaced',
      'twice',
      'number',
      'in_items',
    ])
  })
})

describe('tools/list', () => {
  it('follows nextCursor over every page, and stops at the page limit, in either era', async () => {
    for (const era of ['modern', 'legacy'] as const) {
      const server = fakeMcpServer({ era, tools: defaultTools(7), pageSize: 3 })
      const session = createMcpSession(server.fetch, MCP_URL)
      expect((await session.listTools()).tools.map(t => t.name)).toEqual(
        Array.from({ length: 7 }, (_, i) => `tool_${i + 1}`)
      )
      const cursors = server.calls
        .filter(c => c.rpc === 'tools/list')
        .map(c => (bodyOf(c).params as { cursor?: string }).cursor ?? null)
      expect(cursors).toEqual([null, 'page-3', 'page-6'])

      const bounded = fakeMcpServer({ era, tools: defaultTools(7), pageSize: 3 })
      const short = createMcpSession(bounded.fetch, MCP_URL, { maxPages: 2 })
      expect((await short.listTools()).tools).toHaveLength(6)
    }
  })

  it('the caching hints: a negative ttlMs is 0, private is kept, and a legacy server gives none', async () => {
    const hinted = fakeMcpServer({ ttlMs: -5, cacheScope: 'private' })
    expect(await createMcpSession(hinted.fetch, MCP_URL).listTools()).toMatchObject({
      ttlMs: 0,
      cacheScope: 'private',
    })
    const legacy = fakeMcpServer({ era: 'legacy' })
    expect(await createMcpSession(legacy.fetch, MCP_URL).listTools()).toMatchObject({
      ttlMs: null,
      cacheScope: null,
    })
  })

  it('keeps no tool whose name or schema this app cannot use', async () => {
    const server = fakeMcpServer({
      tools: [
        { name: 'ok', inputSchema: { type: 'object' } },
        { name: 'has space', inputSchema: { type: 'object' } },
        { name: 'no_schema' },
        { name: 'ok', inputSchema: { type: 'object' } },
      ],
    })
    const session = createMcpSession(server.fetch, MCP_URL)
    expect((await session.listTools()).tools.map(t => t.name)).toEqual(['ok'])
  })
})

describe('results', () => {
  const discovered = { resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: {} }
  const answering = (result: Record<string, unknown>) =>
    (async (_url: string | URL, init?: RequestInit) => {
      const { id, method } = JSON.parse(String(init?.body)) as { id: number; method: string }
      const body = method === 'server/discover' ? discovered : result
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: body }), {
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch

  it('a result without resultType is complete; input_required is refused where the call declared no way to answer it', async () => {
    expect(await createMcpSession(answering({ content: [] }), MCP_URL).callTool('t', {})).toEqual({
      content: [],
      isError: false,
    })
    const asked = await failure(() =>
      createMcpSession(
        answering({ resultType: 'input_required', inputRequests: {} }),
        MCP_URL
      ).callTool('t', {})
    )
    expect(asked).toMatchObject({ code: 'rpc_error', extra: { rpcCode: -32021 } })
  })

  it('a stream that breaks before its answer is sent again once, as a new request with a new id', async () => {
    const ids: number[] = []
    let broken = false
    const flaky = (async (_url: string | URL, init?: RequestInit) => {
      const { id, method } = JSON.parse(String(init?.body)) as { id: number; method: string }
      if (method === 'tools/call') ids.push(id)
      if (method === 'tools/call' && !broken) {
        broken = true
        return new Response(': keep-alive\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        })
      }
      const result =
        method === 'server/discover' ? discovered : { resultType: 'complete', content: [] }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    await createMcpSession(flaky, MCP_URL).callTool('t', {})
    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBe(ids[1])
  })
})

describe('the limits', () => {
  it('an answer over the size cap is refused, JSON or a stream', async () => {
    for (const mode of ['json', 'sse'] as const) {
      const server = fakeMcpServer({ mode, hugeBytes: 50_000 })
      const session = createMcpSession(server.fetch, MCP_URL, { maxMessageBytes: 10_000 })
      await session.open()
      const error = await failure(() => session.listTools())
      expect(error).toBeInstanceOf(McpClientError)
      expect(error.code).toBe('too_large')
    }
  })

  it('a server that never answers is cut off at the deadline', async () => {
    const server = fakeMcpServer({ hang: true })
    const session = createMcpSession(server.fetch, MCP_URL, { timeoutMs: 50 })
    const started = Date.now()
    const error = await failure(() => session.open())
    expect(error.code).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('a JSON-RPC error is refused in our words, never the server’s, in either era', async () => {
    for (const era of ['modern', 'legacy'] as const) {
      const server = fakeMcpServer({ era })
      const session = createMcpSession(server.fetch, MCP_URL)
      const error = await failure(() => session.callTool('no_such_tool', {}))
      expect(error.code).toBe('rpc_error')
      expect(error.extra.rpcCode).toBe(-32602)
      expect(error.message).not.toContain('SECRET-SERVER-TEXT')
    }
  })

  it('a refused credential is unauthorized, and a legacy version it does not speak is refused', async () => {
    const locked = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['t']) } })
    expect((await failure(() => createMcpSession(locked.fetch, MCP_URL).open())).code).toBe(
      'unauthorized'
    )
    const old = fakeMcpServer({ era: 'legacy' })
    const wrapped = (async (url: string | URL, init?: RequestInit) => {
      const { id, method } = JSON.parse(String(init?.body)) as { id: number; method: string }
      if (method !== 'initialize') return old.fetch(url, init)
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: '1999-01-01' } }),
        { headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch
    expect((await failure(() => createMcpSession(wrapped, MCP_URL).open())).code).toBe('protocol')
  })
})
