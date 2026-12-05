import { brandingSchema } from '@rocketflare/kit-contracts/branding'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { apiPrefixes } from '@rocketflare/kit-core/http/api-prefixes'
import { allowedOrigins, DEV_ORIGINS } from '@rocketflare/kit-core/http/middleware/cors'
import { SESSION_COOKIE_NAME } from '@rocketflare/kit-core/identity/sessions/cookies'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { describe, expect, it } from 'vitest'
import type { AppConfig } from '@/config'

describe('GET /api/health', () => {
  it("returns ok with version and env, and the app's name as its env sets it", async () => {
    const res = await request('/api/health')
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({
      status: 'ok',
      version: 'test',
      env: 'development',
      name: createTestEnv().APP_NAME,
    })
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('X-Request-Id')).toBeTruthy()
  })

  it("carries the deployment's branding in the shape the shared contract parses", async () => {
    const env = createTestEnv({
      APP_NAME: 'Front Desk',
      APP_TAGLINE: 'Rooms, guests, done.',
      LOGIN_PANEL_ART: 'type',
      APP_LOGO_URL: 'https://cdn.example.com/mark.svg',
      APP_FAVICON_URL: '/brand/favicon.svg',
    })
    const body = await json(await request('/api/health', {}, { env }))
    expect(body).toMatchObject({
      name: 'Front Desk',
      tagline: 'Rooms, guests, done.',
      loginPanelArt: 'type',
      logoUrl: 'https://cdn.example.com/mark.svg',
      faviconUrl: '/brand/favicon.svg',
    })
    expect(brandingSchema.safeParse(body).success).toBe(true)
  })
})

describe('GET /api/ready', () => {
  it('runs SELECT 1 through the per-request client', async () => {
    const res = await request('/api/ready')
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ status: 'ready' })
  })
})

describe('not found', () => {
  it('unknown /api path → 404 JSON envelope', async () => {
    const res = await request('/api/nope')
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ statusCode: 404, code: ERROR_CODES.notFound })
  })

  // Reserved prefixes never fall through to the SPA — always the JSON envelope, never index.html.
  it.each([
    ['/auth/x', 404],
    ['/ws/x', 404],
  ])('%s → JSON %i', async (path, status) => {
    const res = await request(path)
    expect(res.status).toBe(status)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await json(res)).toMatchObject({ statusCode: status })
  })

  /**
   * The same guarantee for every prefix an installed PLUGIN owns. It is asserted over
   * `apiPrefixes(units)` rather than a list of literals, because core cannot know what is installed —
   * and because the point of the guard is structural: a plugin prefix missing from that list is
   * silently served `index.html`, which reads as "the route works" until somebody parses it.
   *
   * A path under a plugin prefix is an envelope, never HTML. Whether it is 401 (a mount behind
   * `authMiddleware`) or 404 (a prefix with no route there) is the plugin's business; both are
   * JSON, and that is what this checks.
   */
  it('every prefix API_PREFIXES names answers an envelope, not the SPA', async () => {
    const pluginPrefixes = apiPrefixes(testHost.units).filter(
      p => !['/api', '/auth', '/ws'].includes(p)
    )
    for (const prefix of pluginPrefixes) {
      for (const path of [prefix, `${prefix}/nope`]) {
        const res = await request(path)
        expect(res.headers.get('content-type'), path).toContain('application/json')
        expect(await json(res), path).toMatchObject({ statusCode: expect.any(Number) })
      }
    }
  })

  // `wrangler dev` sends its reload control to the Worker on /cdn-cgi/ProxyWorker/pause|play
  // whenever its internal auth header does not match. Answering those from the SPA catch-all gave
  // them a 200 and index.html, and put a line in the app's log for every reload.
  it.each(['/cdn-cgi/ProxyWorker/pause', '/cdn-cgi/ProxyWorker/play', '/cdn-cgi/anything'])(
    '%s → an empty 404, never the SPA',
    async path => {
      const res = await request(path)
      expect(res.status).toBe(404)
      expect(await res.text()).toBe('')
    }
  )

  it('/cdn-cgifoo is not a runtime path', async () => {
    expect(await (await request('/cdn-cgifoo')).text()).toContain('ASSETS stub')
  })

  it('non-API path falls through to the ASSETS binding', async () => {
    const res = await request('/some/spa/route')
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('ASSETS stub')
  })

  it('/apifoo is not an API path', async () => {
    const res = await request('/apifoo')
    expect(await res.text()).toContain('ASSETS stub')
  })
})

describe('CSRF', () => {
  it('POST without a session cookie passes through (nothing to forge) → 404', async () => {
    const res = await request('/api/anything', { method: 'POST' })
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.notFound })
  })

  it('POST with session cookie + cross-site Origin → 403 csrf_failed', async () => {
    const res = await request('/api/anything', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=abc`, Origin: 'https://evil.example' },
    })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ statusCode: 403, code: ERROR_CODES.csrf })
  })

  it('POST with session cookie + Sec-Fetch-Site: cross-site → 403 csrf_failed', async () => {
    const res = await request('/api/anything', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=abc`, 'Sec-Fetch-Site': 'cross-site' },
    })
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.csrf })
  })

  it('POST with session cookie + allowed Origin passes', async () => {
    const res = await request('/api/anything', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=abc`, Origin: 'http://localhost:3001' },
    })
    expect(res.status).toBe(404)
  })
})

describe('CORS', () => {
  it('answers a preflight from the dev UI origin', async () => {
    const res = await request('/api/health', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET' },
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  })

  it('does not echo an unknown origin', async () => {
    const res = await request('/api/health', { headers: { Origin: 'https://evil.example' } })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  // DEV_UI_PORT / DEV_API_PORT (packages/kit-tools/src/setup/dev-ports.mjs): only APP_URL follows the UI port, the
  // Worker never sees the shell — so the allow-list is derived from APP_URL and the request.
  it('allows a custom dev UI port from APP_URL, and its 127.0.0.1 twin', async () => {
    const env = createTestEnv({ APP_URL: 'http://localhost:5199' })
    for (const origin of ['http://localhost:5199', 'http://127.0.0.1:5199']) {
      const res = await request(
        '/api/health',
        { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } },
        { env }
      )
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin)
    }
    // The defaults stay allowed, a stranger on another loopback port does not.
    const still = await request(
      '/api/health',
      { headers: { Origin: 'http://localhost:3000' } },
      {
        env,
      }
    )
    expect(still.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    const other = await request(
      '/api/health',
      { headers: { Origin: 'http://localhost:6000' } },
      {
        env,
      }
    )
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('passes CSRF for a browser on a custom wrangler dev port (the request’s own origin)', async () => {
    const env = createTestEnv({ APP_URL: 'http://localhost:5199' })
    const res = await request(
      'http://localhost:8799/api/anything',
      {
        method: 'POST',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=abc`, Origin: 'http://127.0.0.1:8799' },
      },
      { env }
    )
    expect(res.status).toBe(404)
  })
})

describe('allowedOrigins', () => {
  // allowedOrigins reads APP_ENV and APP_URL only.
  const cfg = (APP_ENV: AppConfig['APP_ENV'], APP_URL: string) =>
    ({ APP_ENV, APP_URL }) as AppConfig

  it('is APP_URL alone in production — no dev origins, no loopback twins', () => {
    const allowed = allowedOrigins(
      cfg('production', 'http://localhost:5199'),
      'http://localhost:8799/x'
    )
    expect([...allowed]).toEqual(['http://localhost:5199'])
  })

  it('adds no twin for a non-loopback APP_URL or request', () => {
    const allowed = allowedOrigins(
      cfg('staging', 'https://staging.example.com'),
      'https://staging.example.com/api'
    )
    expect([...allowed].sort()).toEqual(['https://staging.example.com', ...DEV_ORIGINS].sort())
  })
})

describe('body limit', () => {
  it('rejects a >1MB body with a 413 envelope', async () => {
    const res = await request('/api/anything', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(2 * 1024 * 1024) },
      body: 'x'.repeat(2 * 1024 * 1024),
    })
    expect(res.status).toBe(413)
    expect(await json(res)).toMatchObject({ statusCode: 413, code: 'payload_too_large' })
  })
})
