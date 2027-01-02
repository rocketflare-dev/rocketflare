// @vitest-isolate
// Loads pino's browser build (the Worker's) in place of Node's, so it needs its own registry.
/**
 * An app that ships its own telemetry, rebuilt on the seam with no package patched: a fake vendor
 * with its own active span (an `AsyncLocalStorage`, as a real vendor SDK has), wired the three
 * ways an app wires one —
 *
 * - `platform.telemetry` (what `kit.platform` adds): a span sink per tracer, and a log transmit;
 * - `openDatabase(…, { instrument })` (what `kit.database` passes): each statement a vendor span;
 * - its own request middleware and cron wrapper (the app's scaffold), opening the vendor's span.
 *
 * Proves: a request's SQL and AI spans, and its log lines, arrive under the vendor's request span;
 * a cron tick's lines and SQL arrive under its tick span; and with no telemetry the vendor gets
 * nothing while the kit's own `ai_spans` store still records the same trace.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { invocationOf } from '@rocketflare/kit-platform-cloudflare/internal/invocation'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase, testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type DatabaseInstrumentation, openDatabase } from '../../src/db/client'
import { configMiddleware } from '../../src/http/middleware/config'
import { databaseMiddleware } from '../../src/http/middleware/database'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { platformMiddleware } from '../../src/http/middleware/platform'
import { requestIdMiddleware, requestLogger } from '../../src/http/middleware/request-logger'
import { tracerMiddleware } from '../../src/http/middleware/tracing'
import type { AppEnv } from '../../src/http/types'
import { dispatchScheduled } from '../../src/jobs/internal/scheduled'
import { withAgentTrace } from '../../src/observability/internal/tracing'
import type { Telemetry } from '../../src/observability/telemetry'
import type { Platform } from '../../src/platform/types'
import { aiSpans } from '../../src/schema'

vi.mock('pino', async () => {
  // @ts-expect-error pino ships no types for its browser build
  const browser = await import('pino/browser.js')
  return { default: browser.default ?? browser }
})

const db = setupTestDatabase()

interface VendorSpan {
  id: string
  parent: string | undefined
  name: string
  kind: 'server' | 'cron' | 'sql' | 'ai'
}

/** The vendor: its own active span, spans and log records, and the three things an app wires. */
function fakeVendor() {
  const active = new AsyncLocalStorage<string>()
  const spans: VendorSpan[] = []
  const logs: { level: string; message: unknown; span: string | undefined }[] = []
  let next = 0
  const open = <T>(name: string, kind: VendorSpan['kind'], fn: () => T): T => {
    const id = `vendor-${++next}`
    spans.push({ id, parent: active.getStore(), name, kind })
    return active.run(id, fn)
  }
  const statement = (query: unknown) => {
    const text =
      typeof query === 'object' && query !== null && 'text' in query
        ? String((query as { text: unknown }).text)
        : String(query)
    spans.push({ id: `sql-${++next}`, parent: active.getStore(), name: text, kind: 'sql' })
  }

  type Wrappable = { [name: string]: unknown }
  const wrap = (target: Wrappable, name: string) => {
    const original = target[name] as (...args: unknown[]) => unknown
    target[name] = (query: unknown, ...rest: unknown[]) => {
      statement(query)
      return original.call(target, query, ...rest)
    }
  }
  const instrument: DatabaseInstrumentation = {
    postgres(client) {
      const target = client as unknown as Wrappable
      wrap(target, 'unsafe')
      const begin = target.begin as (...args: unknown[]) => unknown
      target.begin = (...args: unknown[]) => {
        const body = args.at(-1) as (tx: Wrappable) => unknown
        return begin.call(client, ...args.slice(0, -1), (tx: Wrappable) => {
          wrap(tx, 'unsafe')
          return body(tx)
        })
      }
    },
    neonHttp: query => wrap(query as unknown as Wrappable, 'query'),
    neonPool(pool) {
      const seen = new WeakSet<object>()
      const connect = pool.connect.bind(pool) as () => Promise<object>
      ;(pool as unknown as Wrappable).connect = async () => {
        const client = await connect()
        if (!seen.has(client)) {
          seen.add(client)
          wrap(client as Wrappable, 'query')
        }
        return client
      }
    },
  }

  const telemetry: Telemetry = {
    // Made where the kit makes its tracer, so its spans hang under the vendor span active then.
    spanSink: origin => {
      const under = active.getStore()
      return async batch => {
        for (const span of batch) {
          const detached = !span.parentSpanId || span.parentSpanId === origin.remoteParentSpanId
          spans.push({
            id: span.spanId,
            parent: detached ? under : span.parentSpanId,
            name: span.name,
            kind: 'ai',
          })
        }
      }
    },
    logTransmit: {
      send: (level, event) =>
        logs.push({ level, message: event.messages.at(-1), span: active.getStore() }),
    },
  }
  return { open, spans, logs, instrument, telemetry }
}

type Vendor = ReturnType<typeof fakeVendor>

const databaseEnv = () => ({
  DATABASE_DRIVER: process.env.DATABASE_DRIVER,
  NEON_LOCAL_PROXY: process.env.NEON_LOCAL_PROXY,
  DATABASE_URL: testDatabaseUrl(),
})

/** The app's `kit.platform` and `kit.database`, with the vendor added (or not). */
function appHost(vendor: Vendor | null) {
  const platform = (env: TestEnv, config: ReturnType<typeof loadConfig>): Platform => ({
    ...testHost.platform(env, config),
    ...(vendor && { telemetry: vendor.telemetry }),
  })
  const database = () =>
    openDatabase(databaseEnv(), registeredSchema, vendor ? { instrument: vendor.instrument } : {})
  return { ...testHost, platform, database }
}

/** The scaffold's middleware order, with the vendor's request span where the app mounts it. */
function appWith(vendor: Vendor | null) {
  const host = appHost(vendor)
  const app = new Hono<AppEnv>()
  app.onError(errorHandler)
  app.use('*', requestIdMiddleware)
  if (vendor) app.use('*', (c, next) => vendor.open(`GET ${c.req.path}`, 'server', next))
  app.use('*', requestLogger(loadConfig, host.platform))
  app.use('*', configMiddleware(loadConfig))
  app.use(
    '*',
    platformMiddleware(c => host.platform(c.env as TestEnv, c.get('config')))
  )
  app.use(
    '*',
    databaseMiddleware(() => host.database())
  )
  app.use('/api/*', tracerMiddleware)
  app.get('/api/probe', async c => {
    const tenantId = c.req.query('tenant')
    await withAgentTrace('telemetry-probe', { tracer: c.get('tracer'), tenantId }, () =>
      c.get('db').execute(sql`SELECT 'telemetry probe' AS probe`)
    )
    c.get('logger').info('probe answered')
    return c.json({ ok: true })
  })
  return app
}

describe('an app that ships its own telemetry', () => {
  // The browser build writes its lines through `console`, beside the vendor's copy.
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('a request: its SQL, its AI spans and its log lines arrive under the vendor’s request span', async () => {
    const vendor = fakeVendor()
    const env = createTestEnv({ LOG_LEVEL: 'info' })
    const res = await appWith(vendor).request('/api/probe', {}, env)
    expect(res.status).toBe(200)

    const server = vendor.spans.find(s => s.kind === 'server')
    expect(server).toMatchObject({ name: 'GET /api/probe', parent: undefined })
    const probeSql = vendor.spans.filter(
      s => s.kind === 'sql' && s.name.includes('telemetry probe')
    )
    expect(probeSql.map(s => s.parent)).toEqual([server?.id])
    const ai = vendor.spans.filter(s => s.kind === 'ai')
    expect(ai.map(s => [s.name, s.parent])).toEqual([['invoke_agent telemetry-probe', server?.id]])
    expect(vendor.logs).toContainEqual({
      level: 'info',
      message: 'probe answered',
      span: server?.id,
    })
  })

  it('a cron tick: its lines and statements arrive under the tick’s span', async () => {
    const vendor = fakeVendor()
    const env = createTestEnv({ LOG_LEVEL: 'info' })
    const ctx = createExecutionContext()
    const host = appHost(vendor)
    const reports = await vendor.open('cron 5 5 * * *', 'cron', () =>
      dispatchScheduled(host, invocationOf(host, env, ctx), '5 5 * * *', {
        '5 5 * * *': [
          {
            name: 'telemetry-probe',
            allTenants: true,
            run: async task => {
              await task.db.execute(sql`SELECT 'cron probe' AS probe`)
              task.logger.info('tick probed')
            },
          },
        ],
      })
    )
    await waitOnExecutionContext(ctx)
    expect(reports.map(r => r.status)).toEqual(['ok'])

    const tick = vendor.spans.find(s => s.kind === 'cron')
    const cronSql = vendor.spans.filter(s => s.kind === 'sql' && s.name.includes('cron probe'))
    expect(cronSql.map(s => s.parent)).toEqual([tick?.id])
    expect(vendor.logs).toContainEqual({ level: 'info', message: 'tick probed', span: tick?.id })
  })

  it('with no telemetry the vendor sees nothing, and the kit’s own store records the trace as before', async () => {
    const vendor = fakeVendor()
    const { tenant } = await createTestTenantWithUser(db)
    const env = createTestEnv({ LOG_LEVEL: 'info' })
    const res = await appWith(null).request(`/api/probe?tenant=${tenant.id}`, {}, env)
    expect(res.status).toBe(200)
    expect(vendor.spans).toEqual([])
    expect(vendor.logs).toEqual([])

    const stored = await db
      .select({ name: aiSpans.name })
      .from(aiSpans)
      .where(eq(aiSpans.tenantId, tenant.id))
    expect(stored.map(s => s.name)).toEqual(['invoke_agent telemetry-probe'])
  })
})
