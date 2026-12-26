/**
 * The request logger's response line for a request that failed: hono-pino writes the error's
 * message as the line's `msg` unless told otherwise, and a failed drizzle query's message carries
 * the query's values. Driven under pino's BROWSER build (the Worker's), as `logger-browser.test.ts`
 * is, through a route that throws.
 */
import { DrizzleQueryError } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('pino', async () => {
  // @ts-expect-error pino ships no types for its browser build
  const browser = (await import('pino/browser.js')) as { default: unknown }
  return { default: browser.default }
})

const { requestIdMiddleware, requestLogger } = await import(
  '../../src/http/middleware/request-logger'
)

afterEach(() => {
  vi.restoreAllMocks()
})

const CONFIG = { LOG_LEVEL: 'info', APP_ENV: 'test', RELEASE_VERSION: 'test' }

describe('the request log line of a failed request', () => {
  it("never writes a failed query's values in its message", async () => {
    const lines: unknown[][] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      lines.push(args)
    })
    const app = new Hono()
    app.use('*', requestIdMiddleware as never, requestLogger(() => CONFIG as never) as never)
    app.get('/boom', () => {
      throw new DrizzleQueryError('select * from "users" where "email" = $1', ['alice@example.com'])
    })
    app.onError((_err, c) => c.json({ error: 'Internal error' }, 500))

    const res = await app.request('/boom', {}, {})
    expect(res.status).toBe(500)
    const written = lines.map(line => JSON.stringify(line[0]))
    const response = written.find(line => line.includes('"status":500'))
    expect(response, written.join('\n')).toBeDefined()
    expect(response).toContain('Failed query')
    expect(written.join('\n')).not.toContain('alice@example.com')
  })
})

describe('the request log line', () => {
  it('carries the host and the path without its query string', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'info').mockImplementation((line: unknown) => {
      lines.push(JSON.stringify(line))
    })
    const app = new Hono()
    app.use('*', requestIdMiddleware as never, requestLogger(() => CONFIG as never) as never)
    app.get('/ok', c => c.text('ok'))
    await app.request('https://partners.example.test/ok?token=notasecret', {}, {})
    expect(lines).toHaveLength(1)
    const line = JSON.parse(lines[0] ?? '{}')
    expect(line.req).toEqual({ method: 'GET', host: 'partners.example.test', url: '/ok' })
    expect(line).toMatchObject({ env: 'test', release: 'test', reqId: expect.any(String) })
    expect(lines[0]).not.toContain('notasecret')
  })
})
