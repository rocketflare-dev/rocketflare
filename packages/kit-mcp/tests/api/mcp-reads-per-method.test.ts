/**
 * What one `/mcp` message reads, counted on the request's own client (never timed):
 *
 * - every message resolves its caller, the handshake and a ping included;
 * - only `tools/list` and `tools/call` build the member's tool list: `initialize`, its
 *   notification, `ping` and `prompts/list` call no unit's tool builder and read no autonomy limit;
 * - a `tools/list` reads the organisation's unit limits with the member (one wave: the member's row,
 *   their access and the limits), so building a list that holds a write tool reads nothing more.
 */

import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { databaseMiddleware } from '@rocketflare/kit-core/http/middleware/database'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import { createRouter } from '@rocketflare/kit-core/http/router'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  testContractsMiddleware,
  testUnitsMiddleware,
} from '@rocketflare/kit-testkit/fixtures/entry-points'
import { connectMcp, enableMcp, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import {
  roundTrips,
  statementRecorder,
  statementsOn,
} from '@rocketflare/kit-testkit/fixtures/statements'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { mcpRouter } from '../../src/mcp-router'

const builds = vi.fn()

withServerPlugins([
  {
    shared: { id: 'reads-probe', label: 'Reads probe' },
    tools: () => {
      builds()
      return [
        {
          egress: false,
          sideEffects: true,
          name: 'reads_probe_write',
          description: 'Writes a probe row.',
          schema: z.object({}),
          handler: async () => '{}',
        },
      ]
    },
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
// Without integrations: their tools read the organisation's AI tool connections policy in a round
// trip of their own, after these (`integrationTools`), and this pins the kit's own reads.
const env = mcpTestEnv({ FEATURES_DISABLED: 'integrations' })
const config = loadConfig(env)

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
const logger = { ...log, child: () => logger } as unknown as Logger

let opened: ReturnType<typeof statementRecorder>[] = []
const app = createRouter()
app.onError(errorHandler)
app.use(
  '*',
  configMiddleware(loadConfig),
  // What `requestLogger` sets in the app: the server's context and its error hook log through it.
  async (c, next) => {
    ;(c as unknown as { set: (key: string, value: unknown) => void }).set('logger', logger)
    await next()
  },
  databaseMiddleware(() => {
    const recorder = statementRecorder()
    opened.push(recorder)
    return cloudflareDatabase(env, config, registeredSchema, { instrument: recorder.instrument })
  }),
  testUnitsMiddleware,
  testContractsMiddleware
)
app.route('/mcp', mcpRouter)

async function connected() {
  const tenant = await createTestTenant(db)
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenant.id, 'owner')
  await enableMcp(db, tenant.id, owner.id, { exposure: 'all' })
  const { accessToken } = await connectMcp(db, env, {
    tenantId: tenant.id,
    userId: owner.id,
    scopes: ['mcp:read', 'mcp:write'],
  })
  return accessToken
}

const LEGACY = '2025-11-25'

async function post(token: string, body: unknown) {
  opened = []
  builds.mockClear()
  const res = await request(
    '/mcp',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': LEGACY,
      },
      body: JSON.stringify(body),
    },
    { app, env }
  )
  const recorder = opened[0] as ReturnType<typeof statementRecorder>
  return { res, statements: recorder.statements, timeline: recorder.timeline }
}

describe('/mcp reads per message', () => {
  it('the handshake, a ping and the prompts resolve the caller and build no tool list', async () => {
    const token = await connected()
    const messages = [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: LEGACY,
          capabilities: {},
          clientInfo: { name: 'probe', version: '1.0.0' },
        },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'ping' },
      { jsonrpc: '2.0', id: 4, method: 'prompts/list', params: {} },
    ]
    for (const message of messages) {
      const { res, statements } = await post(token, message)
      expect(res.status).toBeLessThan(300)
      // The caller was resolved: the token and the member were read.
      expect(statementsOn(statements, 'mcp_tokens', 'from')).toBe(1)
      expect(statementsOn(statements, 'tenant_users')).toBeGreaterThan(0)
      expect(builds).not.toHaveBeenCalled()
      expect(statementsOn(statements, 'autonomy_limits', 'from')).toBe(0)
    }
  })

  it('tools/list builds the list, the unit limits read with the member', async () => {
    const token = await connected()
    const { res, statements, timeline } = await post(token, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
      params: {},
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('reads_probe_write')
    expect(builds).toHaveBeenCalledTimes(1)
    expect(statementsOn(statements, 'autonomy_limits', 'from')).toBe(1)
    // The read of the limits started with the member's row, not after the list was built.
    const limits = timeline.find(s => s.text.toLowerCase().includes('from "autonomy_limits"'))
    const member = timeline.find(s => s.text.toLowerCase().includes('from "users"'))
    expect(limits && member && limits.started < (member.settled ?? -1)).toBe(true)
    // The token; the member, their access and the limits; the grant's touch (deferred).
    expect(roundTrips(timeline, s => !/^update/i.test(s.text))).toBe(2)
  })
})
