/**
 * The MCP call limits count every call, one at a time: a JSON-RPC batch is refused in both
 * protocol eras before any call in it runs, one person's connections share a per-person bucket
 * below the organisation's, and a limit whose store fails is skipped: the call runs, with one
 * warning that never holds the key. And an answer's size cap holds for its structured copy too.
 */

import { loadConfig } from '@kit-app/config'
import { mcpToolCalls } from '@kit-app/db/schema'
import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import { traceStep } from '@rocketflare/kit-core/observability/internal/context'
import {
  createTracer,
  type RecordedSpan,
} from '@rocketflare/kit-core/observability/internal/recorder'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { stubs } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  connectMcp,
  enableMcp,
  mcpClient,
  mcpPost,
  mcpTestEnv,
  type TestMcpConnection,
  toolJson,
} from '@rocketflare/kit-testkit/fixtures/mcp'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { McpCaller } from '../../../src/internal/caller'
import { MCP_RESULT_MAX_CHARS, type McpServerContext, runMcpToolCall } from '../../../src/server'

const db = setupTestDatabase()

async function memberWithMcp(env: TestEnv) {
  const tenant = await createTestTenant(db)
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenant.id, 'owner')
  await enableMcp(db, tenant.id, owner.id)
  const conn = await connectMcp(db, env, { tenantId: tenant.id, userId: owner.id })
  return { tenant, owner, conn }
}

const call = (id: number, meta?: Record<string, unknown>) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name: 'list_documents', arguments: {}, ...(meta && { _meta: meta }) },
})

async function callsLogged(conn: TestMcpConnection) {
  return db.select().from(mcpToolCalls).where(eq(mcpToolCalls.grantId, conn.grant.id))
}

describe('a JSON-RPC batch on /mcp', () => {
  it('is refused in the 2025 protocol era before any call in it runs', async () => {
    const env = mcpTestEnv()
    const { conn } = await memberWithMcp(env)
    const res = await mcpPost(
      env,
      '/mcp',
      Array.from({ length: 5 }, (_, i) => call(i + 1)),
      { Authorization: `Bearer ${conn.accessToken}`, 'MCP-Protocol-Version': '2025-11-25' }
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
    expect(await callsLogged(conn)).toHaveLength(0)
  })

  it('is refused in the 2026 protocol era too', async () => {
    const env = mcpTestEnv()
    const { conn } = await memberWithMcp(env)
    const meta = {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
      'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
    }
    const res = await mcpPost(env, '/mcp', [call(1, meta), call(2, meta)], {
      Authorization: `Bearer ${conn.accessToken}`,
      'MCP-Protocol-Version': '2026-07-28',
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: { code: -32600 } })
    expect(await callsLogged(conn)).toHaveLength(0)
  })

  it('still lets a single call through', async () => {
    const env = mcpTestEnv()
    const { conn } = await memberWithMcp(env)
    const client = await mcpClient(env, conn.accessToken)
    const result = await client.callTool({ name: 'list_documents', arguments: {} })
    await client.close()
    expect(result.isError).not.toBe(true)
  })
})

describe("one person's calls", () => {
  it("share a bucket across that person's connections, below the organisation's", async () => {
    const env = mcpTestEnv({ MCP_CALLS_PER_USER_PER_MINUTE: '2' })
    const { tenant, owner, conn } = await memberWithMcp(env)
    const second = await connectMcp(db, env, { tenantId: tenant.id, userId: owner.id })
    const colleague = await createTestUser(db)
    await linkUserToTenant(db, colleague.id, tenant.id, 'member')
    const theirs = await connectMcp(db, env, { tenantId: tenant.id, userId: colleague.id })

    const results = []
    for (const token of [conn.accessToken, second.accessToken, second.accessToken]) {
      const client = await mcpClient(env, token)
      results.push(await client.callTool({ name: 'list_documents', arguments: {} }))
      await client.close()
    }
    expect(results.map(r => r.isError === true)).toEqual([false, false, true])
    expect(toolJson(results[2])).toMatchObject({ error: 'rate_limited' })

    const client = await mcpClient(env, theirs.accessToken)
    const colleagueCall = await client.callTool({ name: 'list_documents', arguments: {} })
    await client.close()
    expect(colleagueCall.isError).not.toBe(true)
  })
})

describe('a limit whose store fails', () => {
  const breakStore = (env: TestEnv, method: 'get' | 'put', only: string) => {
    const kv = stubs(env).kv
    const original = kv[method].bind(kv) as (...args: unknown[]) => Promise<never>
    kv[method] = (async (...args: unknown[]) => {
      if (String(args[0]).startsWith(only)) throw new Error(`KV failed: 429 (${args[0]})`)
      return original(...args)
    }) as never
  }
  const listDocuments = async (env: TestEnv, token: string) => {
    const client = await mcpClient(env, token)
    const result = await client.callTool({ name: 'list_documents', arguments: {} })
    await client.close()
    return result
  }

  it.each(['get', 'put'] as const)('is skipped, and the call runs (%s)', async method => {
    const env = mcpTestEnv()
    const { conn } = await memberWithMcp(env)
    breakStore(env, method, 'rl:mcp:')
    expect((await listDocuments(env, conn.accessToken)).isError).not.toBe(true)
    expect((await callsLogged(conn)).map(r => r.outcome)).toEqual(['ok'])
  })

  it('leaves the other limits counting: one that is reached still refuses', async () => {
    const env = mcpTestEnv({ MCP_CALLS_PER_USER_PER_MINUTE: '1' })
    const { conn } = await memberWithMcp(env)
    breakStore(env, 'put', 'rl:mcp:grant:')
    expect((await listDocuments(env, conn.accessToken)).isError).not.toBe(true)
    expect(toolJson(await listDocuments(env, conn.accessToken))).toMatchObject({
      error: 'rate_limited',
    })
  })

  it('is warned of once a call, naming the kind of limit and never its key', async () => {
    const warnings: unknown[][] = []
    let ran = 0
    const ctx = {
      caller: {
        grant: { id: 'grant-1', clientId: 'client' },
        scopes: ['mcp:read'],
        auth: {
          tenantId: 'tenant-1',
          user: { id: 'user-1' },
          tenant: { id: 'tenant-1', name: 'Org', slug: 'org' },
        },
      } as unknown as McpCaller,
      cfg: loadConfig(mcpTestEnv()),
      db,
      rateLimiter: {
        check: async (key: string) => {
          throw new Error(`KV PUT failed: 429 (${encodeURIComponent(key)})`)
        },
      },
      logger: { warn: (...args: unknown[]) => warnings.push(args) },
      tracer: noopTracer,
      defer: () => {},
    } as unknown as McpServerContext
    const tool = {
      name: 'probe',
      description: 'Counts its runs',
      schema: z.object({}),
      handler: async () => {
        ran++
        return '{"ok":true}'
      },
    } as unknown as Tool
    expect((await runMcpToolCall(ctx, tool, {})).isError).not.toBe(true)
    expect(ran).toBe(1)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.[0]).toMatchObject({ limit: 'connection' })
    expect(JSON.stringify(warnings)).toContain('429')
    expect(JSON.stringify(warnings)).not.toMatch(/grant-1|user-1|tenant-1/)
  })
})

describe('an answer over the size cap', () => {
  const caller = {
    grant: { id: 'grant', clientId: 'client' },
    scopes: ['mcp:read'],
    auth: { tenantId: 't', user: { id: 'u' }, tenant: { id: 't', name: 'Org', slug: 'org' } },
  } as unknown as McpCaller
  const ctx: McpServerContext = {
    caller,
    cfg: loadConfig(mcpTestEnv()),
    db,
    rateLimiter: null,
    logger: { warn: () => {}, debug: () => {} } as unknown as McpServerContext['logger'],
    tracer: noopTracer,
    defer: () => {},
  }
  const shaped = (body: string): Tool =>
    ({
      name: 'shaped',
      description: 'answers a declared shape',
      schema: z.object({}),
      handler: async () => body,
      mcp: { outputSchema: z.object({ items: z.array(z.string()) }) },
    }) as unknown as Tool

  it('keeps the structured copy of an answer within the cap', async () => {
    const result = await runMcpToolCall(ctx, shaped(JSON.stringify({ items: ['a'] })), {})
    expect(result.structuredContent).toEqual({ items: ['a'] })
    expect(result.isError).not.toBe(true)
  })

  it('sends no structured copy of an answer over the cap, only the capped text', async () => {
    const body = JSON.stringify({ items: ['x'.repeat(MCP_RESULT_MAX_CHARS)] })
    const result = await runMcpToolCall(ctx, shaped(body), {})
    expect(result.structuredContent).toBeUndefined()
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text.length).toBeLessThan(MCP_RESULT_MAX_CHARS + 500)
  })
})

describe('the trace of a call', () => {
  const traced = async (handler: () => Promise<string>, extra: object = {}) => {
    const spans: RecordedSpan[] = []
    const tracer = createTracer({
      sinks: [async batch => void spans.push(...batch)],
      captureContent: false,
    })
    const ctx = {
      caller: {
        grant: { id: 'grant', clientId: 'client' },
        scopes: ['mcp:read'],
        auth: { tenantId: 't', user: { id: 'u' }, tenant: { id: 't', name: 'Org', slug: 'org' } },
      },
      cfg: {},
      db,
      rateLimiter: null,
      logger: { warn: () => {}, debug: () => {} },
      tracer,
      defer: () => {},
    } as unknown as McpServerContext
    const tool = { name: 'probe', description: 'x', schema: z.object({}), handler, ...extra }
    await runMcpToolCall(ctx, tool as unknown as Tool, {})
    await tracer.flush()
    return { spans, tool: spans.find(s => s.name === 'execute_tool probe') }
  }

  it('is active while the tool runs, so what it does nests under it', async () => {
    const { spans, tool } = await traced(() =>
      traceStep({ name: 'integration.fetch zed', kind: 'span' }, async () => '{"ok":true}')
    )
    const inner = spans.find(s => s.name === 'integration.fetch zed')
    expect(tool?.attributes['rocketflare.tool.held']).toBe(true)
    expect(inner?.parentSpanId).toBe(tool?.spanId)
    expect(inner?.traceId).toBe(tool?.traceId)
  })

  it('ends as an error of the type the tool gives it, and never with what it answered', async () => {
    const { tool } = await traced(async () => '{"error":"not_answering","hint":"private words"}', {
      failureType: () => 'mcp_unavailable',
    })
    expect(tool?.attributes['error.type']).toBe('mcp_unavailable')
    expect(JSON.stringify(tool)).not.toContain('private words')
  })
})
