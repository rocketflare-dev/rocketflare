/**
 * An invocation's database handle closes only after the work it deferred has settled, at every
 * entry point that defers: a request (`databaseMiddleware`), a cron tick (`dispatchScheduled`) and
 * an inbound message (`dispatchEmail`). Each defers a real query that is still running when the
 * handler returns, against Postgres, and records the order the query and the close finish in.
 * Before the fix the close came first: the query then ran on a closed handle, which postgres.js 3.x
 * answers by reconnecting — one connection leaked per request.
 */

import type { Database, DatabaseHandle } from '@rocketflare/kit-core/db/client'
import { dispatchEmail } from '@rocketflare/kit-core/email/internal/inbound'
import { configMiddleware } from '@rocketflare/kit-core/http/middleware/config'
import { databaseMiddleware, deferOrAwait } from '@rocketflare/kit-core/http/middleware/database'
import { errorHandler } from '@rocketflare/kit-core/http/middleware/error-handler'
import {
  requestIdMiddleware,
  requestLogger,
} from '@rocketflare/kit-core/http/middleware/request-logger'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { dispatchScheduled } from '@rocketflare/kit-core/jobs/internal/scheduled'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { invocationOf } from '@rocketflare/kit-platform-cloudflare/internal/invocation'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { contracts } from '@rocketflare/shared/contracts'
import { sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { registeredSchema as appSchema } from '@/db/registered-schema'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'

setupTestDatabase()

/** Every handle the opener gave out records its close, and the deferred query records its end. */
function recorder() {
  const events: string[] = []
  const closes: number[] = []
  const wrap = (handle: DatabaseHandle): DatabaseHandle => {
    const index = closes.push(0) - 1
    return {
      db: handle.db,
      close: async () => {
        closes[index] = (closes[index] ?? 0) + 1
        await handle.close()
        events.push('close')
      },
    }
  }
  /** A query still running when the handler returns, then a second on the same handle. */
  const slowQuery = async (db: Database) => {
    await db.execute(sql`select pg_sleep(0.05)`)
    await db.execute(sql`select 1`)
    events.push('query')
  }
  return { events, closes, wrap, slowQuery }
}

function hostOver(rec: ReturnType<typeof recorder>): EnvHost<TestEnv> {
  return {
    config: env => loadConfig(env),
    platform: env => testPlatform(env),
    database: (env, config) => rec.wrap(cloudflareDatabase(env, config, appSchema)),
  }
}

describe('a request', () => {
  it('closes its handle after a deferred query that outlived the handler', async () => {
    const rec = recorder()
    const app = new Hono<AppEnv>()
    app.onError(errorHandler)
    app.use(
      '*',
      requestIdMiddleware,
      requestLogger(loadConfig),
      configMiddleware(loadConfig),
      databaseMiddleware(c => rec.wrap(cloudflareDatabase(c.env, c.get('config'), appSchema)))
    )
    app.get('/defer', c => {
      const db = c.get('db')
      void deferOrAwait(c, () => rec.slowQuery(db))
      return c.json({ ok: true })
    })
    const res = await request('/defer', {}, { app })
    expect(res.status).toBe(200)
    expect(rec.events).toEqual(['query', 'close'])
    expect(rec.closes).toEqual([1])
  })

  it('closes after a deferred promise that rejected', async () => {
    const rec = recorder()
    const app = new Hono<AppEnv>()
    app.onError(errorHandler)
    app.use(
      '*',
      requestIdMiddleware,
      requestLogger(loadConfig),
      configMiddleware(loadConfig),
      databaseMiddleware(c => rec.wrap(cloudflareDatabase(c.env, c.get('config'), appSchema)))
    )
    app.get('/fail', c => {
      const db = c.get('db')
      void deferOrAwait(c, async () => {
        await db.execute(sql`select pg_sleep(0.05)`)
        await db.execute(sql`select 1`)
        rec.events.push('failed')
        throw new Error('deferred write failed')
      }).catch(() => {})
      return c.json({ ok: true })
    })
    const res = await request('/fail', {}, { app })
    expect(res.status).toBe(200)
    expect(rec.events).toEqual(['failed', 'close'])
    expect(rec.closes).toEqual([1])
  })
})

/** The tick's and the message's own tasks are handed in; no unit owns them. */
const NO_UNITS: CoreHost = { units: [], contracts }

describe('a cron tick', () => {
  it('closes its handle after what a task handed to waitUntil', async () => {
    const rec = recorder()
    const ctx = createExecutionContext()
    const env = createTestEnv()
    const reports = await dispatchScheduled(
      NO_UNITS,
      invocationOf(hostOver(rec), env, ctx),
      '* * * * *',
      {
        '* * * * *': [
          {
            name: 'defers',
            allTenants: true,
            run: async ({ db, waitUntil }) => waitUntil(rec.slowQuery(db)),
          },
        ],
      }
    )
    expect(reports.map(r => r.status)).toEqual(['ok'])
    for (let i = 0; i < ctx.pending.length; i++) await Promise.allSettled([ctx.pending[i]])
    expect(rec.events).toEqual(['query', 'close'])
    expect(rec.closes).toEqual([1])
  })
})

describe('an inbound message', () => {
  it('closes its handle after what the handler handed to waitUntil', async () => {
    const rec = recorder()
    const ctx = createExecutionContext()
    const env = createTestEnv()
    const message = {
      from: 'sender@example.com',
      to: 'receipts@example.com',
      headers: new Headers(),
      raw: new Response('x').body as ReadableStream<Uint8Array>,
      rawSize: 1,
      setReject() {},
      forward: async () => undefined,
    }
    await dispatchEmail(NO_UNITS, invocationOf(hostOver(rec), env, ctx), message, [
      {
        localPart: 'receipts',
        name: 'defers',
        handle: async (_message, { db, waitUntil }) => waitUntil(rec.slowQuery(db)),
      },
    ])
    for (let i = 0; i < ctx.pending.length; i++) await Promise.allSettled([ctx.pending[i]])
    expect(rec.events).toEqual(['query', 'close'])
    expect(rec.closes).toEqual([1])
  })
})
