/**
 * The MCP transport (`src/client/mcp-transport.ts`) against the in-process fake server: the four
 * messages, both answer shapes, the session, pagination, and the limits that keep a server from
 * holding a request or flooding it. Every refusal is a fixed sentence: nothing the server said.
 */
import { describe, expect, it } from 'vitest'
import { createMcpSession, McpClientError } from '../../src/client/mcp-transport'
import { defaultTools, fakeMcpServer, MCP_URL } from './integrations-mcp-fake'

async function failure(run: () => Promise<unknown>): Promise<McpClientError> {
  try {
    await run()
  } catch (error) {
    return error as McpClientError
  }
  throw new Error('expected a failure')
}

describe.each(['json', 'sse'] as const)('a server that answers %s', mode => {
  it('initialize, then notifications/initialized, then tools/list and tools/call, on one session', async () => {
    const server = fakeMcpServer({ mode })
    const session = createMcpSession(server.fetch, MCP_URL)
    expect(await session.initialize()).toEqual({
      protocolVersion: '2025-11-25',
      serverName: 'Acme MCP',
    })
    const tools = await session.listTools()
    expect(tools.map(t => [t.name, t.readOnlyHint])).toEqual([
      ['tool_1', true],
      ['tool_2', false],
      ['tool_3', true],
    ])
    const result = await session.callTool('tool_2', { q: 'x' })
    expect(result).toEqual({ content: [{ type: 'text', text: '{"q":"x"}' }], isError: false })
    expect(server.rpcs()).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
    ])
    const [init, ...later] = server.calls
    expect(init?.headers.get('accept')).toBe('application/json, text/event-stream')
    expect(init?.headers.get('mcp-session-id')).toBeNull()
    for (const call of later) {
      expect(call.headers.get('mcp-session-id')).toBe('session-1')
      expect(call.headers.get('mcp-protocol-version')).toBe('2025-11-25')
    }
  })
})

describe('tools/list', () => {
  it('follows nextCursor over every page, and stops at the page limit', async () => {
    const server = fakeMcpServer({ tools: defaultTools(7), pageSize: 3 })
    const session = createMcpSession(server.fetch, MCP_URL)
    await session.initialize()
    expect((await session.listTools()).map(t => t.name)).toEqual(
      Array.from({ length: 7 }, (_, i) => `tool_${i + 1}`)
    )
    const cursors = server.calls
      .filter(c => c.rpc === 'tools/list')
      .map(c => (JSON.parse(c.body as string).params as { cursor?: string }).cursor ?? null)
    expect(cursors).toEqual([null, 'page-3', 'page-6'])

    const bounded = fakeMcpServer({ tools: defaultTools(7), pageSize: 3 })
    const short = createMcpSession(bounded.fetch, MCP_URL, { maxPages: 2 })
    await short.initialize()
    expect(await short.listTools()).toHaveLength(6)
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
    await session.initialize()
    expect((await session.listTools()).map(t => t.name)).toEqual(['ok'])
  })
})

describe('the limits', () => {
  it('an answer over the size cap is refused, JSON or a stream', async () => {
    for (const mode of ['json', 'sse'] as const) {
      const server = fakeMcpServer({ mode, hugeBytes: 50_000 })
      const session = createMcpSession(server.fetch, MCP_URL, { maxMessageBytes: 10_000 })
      await session.initialize()
      const error = await failure(() => session.listTools())
      expect(error).toBeInstanceOf(McpClientError)
      expect(error.code).toBe('too_large')
    }
  })

  it('a server that never answers is cut off at the deadline', async () => {
    const server = fakeMcpServer({ hang: true })
    const session = createMcpSession(server.fetch, MCP_URL, { timeoutMs: 50 })
    const started = Date.now()
    const error = await failure(() => session.initialize())
    expect(error.code).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('a JSON-RPC error is refused in our words, never the server’s', async () => {
    const server = fakeMcpServer()
    const session = createMcpSession(server.fetch, MCP_URL)
    await session.initialize()
    const error = await failure(() => session.callTool('no_such_tool', {}))
    expect(error.code).toBe('rpc_error')
    expect(error.extra.rpcCode).toBe(-32602)
    expect(error.message).not.toContain('SECRET-SERVER-TEXT')
  })

  it('a refused credential is unauthorized, and a version it does not speak is refused', async () => {
    const locked = fakeMcpServer({ accepts: { kind: 'bearer', tokens: new Set(['t']) } })
    expect((await failure(() => createMcpSession(locked.fetch, MCP_URL).initialize())).code).toBe(
      'unauthorized'
    )
    const old = (async () =>
      new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '1999-01-01' } }),
        { headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch
    expect((await failure(() => createMcpSession(old, MCP_URL).initialize())).code).toBe('protocol')
  })
})
