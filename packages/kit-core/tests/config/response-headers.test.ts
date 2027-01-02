/**
 * The app's and the units' own response headers (`responseHeaders`) and `NO_INDEX` (`config`
 * project, no database), over a bare Hono app wearing the two middlewares in the app's order:
 * a header is added where the response has none, a route's own value wins, the kit's security
 * headers cannot be set or replaced, a name two sources set is refused when built, and a public
 * site's response is not touched.
 */
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import {
  type ResponseHeadersUnit,
  responseHeaders,
} from '../../src/http/middleware/response-headers'
import { NO_INDEX_ROBOTS, securityHeaders } from '../../src/http/middleware/security-headers'
import type { AppEnv } from '../../src/http/types'

const orders = { id: 'orders', responseHeaders: { 'X-Orders-Version': '2' } }

function appWith(
  units: readonly ResponseHeadersUnit[],
  app: Record<string, string> = {},
  config: Record<string, unknown> = {}
) {
  const hono = new Hono<AppEnv>()
  // Hono's own error handler answers the same and writes the error to the console.
  hono.onError((_err, c) => c.text('Internal Server Error', 500))
  hono.use('*', async (c, next) => {
    c.set('config', { APP_ENV: 'development', APP_URL: 'http://localhost', ...config } as never)
    await next()
  })
  hono.use('*', securityHeaders)
  hono.use('*', responseHeaders(units, app))
  hono.get('/plain', c => c.json({ ok: true }))
  hono.get('/own', c => {
    c.header('X-Orders-Version', 'route')
    return c.json({ ok: true })
  })
  hono.get('/site', c => {
    c.set('publicSiteCsp', "default-src 'none'")
    return c.text('site')
  })
  hono.get('/boom', () => {
    throw new Error('boom')
  })
  return hono
}

describe('responseHeaders', () => {
  it("adds the app's and each unit's headers, a route's own value winning", async () => {
    const app = appWith([orders], { 'X-App-Build': 'abc' })
    const res = await app.request('/plain')
    expect(res.headers.get('X-Orders-Version')).toBe('2')
    expect(res.headers.get('X-App-Build')).toBe('abc')
    expect((await app.request('/own')).headers.get('X-Orders-Version')).toBe('route')
  })

  it('covers an error answer too, and never a public site', async () => {
    const app = appWith([orders])
    expect((await app.request('/boom')).headers.get('X-Orders-Version')).toBe('2')
    expect((await app.request('/site')).headers.get('X-Orders-Version')).toBeNull()
  })

  it.each([
    'Content-Security-Policy',
    'x-frame-options',
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Set-Cookie',
    'Cache-Control',
    'Access-Control-Allow-Origin',
  ])('refuses %s when built, naming it and who set it', name => {
    expect(() => responseHeaders([{ id: 'orders', responseHeaders: { [name]: 'x' } }])).toThrow(
      new RegExp(`'${name}' \\(the unit 'orders'\\) is the kit's own`)
    )
  })

  it('refuses a malformed name, a line break and a name two sources set', () => {
    expect(() => responseHeaders([], { 'Bad Name': 'x' })).toThrow(/not a valid header name/)
    expect(() => responseHeaders([], { 'X-A': 'one\r\nX-B: two' })).toThrow(/line break/)
    expect(() => responseHeaders([orders], { 'x-orders-version': '3' })).toThrow(
      /set by both the app and the unit 'orders'/
    )
  })
})

describe('NO_INDEX', () => {
  it('sends X-Robots-Tag on app responses only when set, never on a public site', async () => {
    const on = appWith([], {}, { NO_INDEX: true })
    expect((await on.request('/plain')).headers.get('X-Robots-Tag')).toBe(NO_INDEX_ROBOTS)
    expect((await on.request('/boom')).headers.get('X-Robots-Tag')).toBe(NO_INDEX_ROBOTS)
    expect((await on.request('/site')).headers.get('X-Robots-Tag')).toBeNull()
    const off = appWith([], {}, { NO_INDEX: false })
    expect((await off.request('/plain')).headers.get('X-Robots-Tag')).toBeNull()
  })

  it('wins over a weaker robots header a unit sets', async () => {
    const app = appWith(
      [{ id: 'orders', responseHeaders: { 'X-Robots-Tag': 'noarchive' } }],
      {},
      {
        NO_INDEX: true,
      }
    )
    expect((await app.request('/plain')).headers.get('X-Robots-Tag')).toBe(NO_INDEX_ROBOTS)
  })
})
