/**
 * The two content-security policies (`config` project, no database). Every response gets
 * `frame-ancestors 'none'` except ONE class a route opts into — a PDF byte stream from
 * `/api/files/:id`, which the document viewer frames. The risk in a second policy is that it
 * drifts: somebody tightens `script-src` in the default one and the relaxed one quietly keeps the
 * old rule, on the only responses where framing is allowed. Both are built from one `CSP_BASE`,
 * and this is the test that says so — they must differ in `frame-ancestors` and in nothing else.
 */

import {
  EMBEDDABLE_IMAGE_MIME_TYPES,
  EMBEDDABLE_MIME_TYPES,
  INLINE_MIME_TYPES,
} from '@rocketflare/kit-contracts/files'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { CoreConfig } from '../../src/config'
import {
  CONTENT_SECURITY_POLICY,
  createSecurityHeaders,
  DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY,
  EMBEDDABLE_CONTENT_SECURITY_POLICY,
  securityHeaders,
} from '../../src/http/middleware/security-headers'
import type { AppEnv } from '../../src/http/types'

const directives = (policy: string) => policy.split('; ').map(d => d.trim())

describe('content security policies', () => {
  it('differ in exactly the frame-ancestors directive', () => {
    const strict = directives(CONTENT_SECURITY_POLICY)
    const embeddable = directives(EMBEDDABLE_CONTENT_SECURITY_POLICY)
    expect(strict).toContain("frame-ancestors 'none'")
    expect(embeddable).toContain("frame-ancestors 'self'")
    expect(strict.filter(d => !d.startsWith('frame-ancestors'))).toEqual(
      embeddable.filter(d => !d.startsWith('frame-ancestors'))
    )
    // Exactly one of each, so neither policy can be read two ways.
    expect(strict.filter(d => d.startsWith('frame-ancestors'))).toHaveLength(1)
    expect(embeddable.filter(d => d.startsWith('frame-ancestors'))).toHaveLength(1)
  })
})

describe('the development HTML policy', () => {
  it('differs from the strict one in script-src alone, which adds inline script', () => {
    const strict = directives(CONTENT_SECURITY_POLICY)
    const dev = directives(DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY)
    expect(dev).toContain("script-src 'self' 'unsafe-inline'")
    expect(dev.filter(d => !d.startsWith('script-src'))).toEqual(
      strict.filter(d => !d.startsWith('script-src'))
    )
  })

  /** One response through the middleware, under `env`, with `type` as its content type. */
  async function policyFor(
    env: string,
    type: string,
    extra?: (c: { set: (key: string, value: unknown) => void }) => void
  ) {
    const app = new Hono<AppEnv>()
    app.use(async (c, next) => {
      const vars = c as unknown as { set: (key: string, value: unknown) => void }
      vars.set('config', { APP_ENV: env, APP_URL: 'http://localhost:3000' } as CoreConfig)
      extra?.(vars)
      await next()
    })
    app.use(securityHeaders)
    app.get('/', c => c.body('<!doctype html>', 200, { 'Content-Type': type }))
    const res = await app.request('http://localhost:3000/')
    return res.headers.get('Content-Security-Policy')
  }

  it('is sent on HTML in development only', async () => {
    expect(await policyFor('development', 'text/html; charset=utf-8')).toBe(
      DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY
    )
    for (const env of ['staging', 'production']) {
      expect(await policyFor(env, 'text/html; charset=utf-8')).toBe(CONTENT_SECURITY_POLICY)
    }
  })

  it('never relaxes a non-HTML response, an embeddable one or a public site', async () => {
    expect(await policyFor('development', 'application/json')).toBe(CONTENT_SECURITY_POLICY)
    expect(await policyFor('development', 'text/html', c => c.set('embeddable', true))).toBe(
      EMBEDDABLE_CONTENT_SECURITY_POLICY
    )
    const site = "default-src 'none'"
    expect(await policyFor('development', 'text/html', c => c.set('publicSiteCsp', site))).toBe(
      site
    )
  })
})

describe('Cache-Control: no-store on an API answer', () => {
  /** What `path` is answered with by a handler that sets no `Cache-Control`. */
  async function cacheControl(path: string, publicSiteCsp?: string) {
    const app = new Hono<AppEnv>()
    app.use(async (c, next) => {
      if (publicSiteCsp) c.set('publicSiteCsp', publicSiteCsp)
      await next()
    })
    app.use(createSecurityHeaders([{ id: 'vendor', apiPrefixes: ['/vendor-api'] }]))
    app.get('*', c => c.text('ok'))
    return (await app.request(`http://localhost:3000${path}`)).headers.get('Cache-Control')
  }

  it('is by prefix, a unit’s own included, and not by a path that only starts alike', async () => {
    for (const path of ['/api', '/api/x', '/auth/session', '/oauth/token', '/vendor-api/x']) {
      expect(await cacheControl(path), path).toBe('no-store')
    }
    for (const path of [
      '/',
      '/apiary',
      '/assets/index-abc.js',
      '/.well-known/openid-configuration',
    ]) {
      expect(await cacheControl(path), path).toBeNull()
    }
  })

  it('is never added on a public site’s host, whose router owns every path', async () => {
    expect(await cacheControl('/api/page', "default-src 'none'")).toBeNull()
  })
})

describe('inline vs embeddable media types', () => {
  it('are separate lists, and everything framable is also inline', () => {
    // The direction that matters: a type may render in place without being framable (an avatar),
    // but a framable type that downloads would be unreachable.
    for (const type of EMBEDDABLE_MIME_TYPES) {
      expect(INLINE_MIME_TYPES as readonly string[]).toContain(type)
    }
    // And the lists are not the same object — an app adding an inline type must not widen framing.
    expect(EMBEDDABLE_MIME_TYPES.length).toBeLessThan(INLINE_MIME_TYPES.length)
    expect(EMBEDDABLE_MIME_TYPES).toEqual(['application/pdf'])
    // The raster images a plugin route may frame are their own list, and never an SVG.
    expect(EMBEDDABLE_IMAGE_MIME_TYPES).toEqual([
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
    ])
    expect(EMBEDDABLE_IMAGE_MIME_TYPES as readonly string[]).not.toContain('image/svg+xml')
  })
})
