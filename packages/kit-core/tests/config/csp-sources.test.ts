/**
 * The app's and the units' extra content-security sources (`cspSources`, `config` project, no
 * database): an https origin added to a named directive of the kit's policy, on every one of the
 * app's policies alike (strict, embeddable, development HTML), never on a public site's. Every
 * source is checked when the middleware is built, and anything that would weaken the policy is
 * refused there, naming the source and who declared it: a keyword (`'unsafe-inline'`, a nonce, a
 * hash, `'self'`…), a wildcard, a scheme other than https (`data:`, `blob:`, `http:`…), a path, a
 * host that is not a public DNS name, anything that could smuggle another source or directive, a
 * directive the slot does not open, and a source two declarations name.
 */
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import {
  CONTENT_SECURITY_POLICY,
  type CspSources,
  type CspSourcesUnit,
  contentSecurityPolicies,
  createSecurityHeaders,
  DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY,
  EMBEDDABLE_CONTENT_SECURITY_POLICY,
} from '../../src/http/middleware/security-headers'
import type { AppEnv } from '../../src/http/types'

const directives = (policy: string) => policy.split('; ').map(d => d.trim())
const directive = (policy: string, name: string) =>
  directives(policy).filter(d => d === name || d.startsWith(`${name} `))

const PAY: CspSourcesUnit = {
  id: 'pay',
  cspSources: {
    scriptSrc: ['https://js.pay.example'],
    frameSrc: ['https://js.pay.example', 'https://hooks.pay.example'],
  },
}
const APP: CspSources = {
  scriptSrc: ['https://www.tags.example'],
  connectSrc: ['https://api.example.com:8443'],
}

describe('cspSources', () => {
  it("appends each source to its directive of the kit's policy, the app's first", () => {
    const { strict } = contentSecurityPolicies([PAY], APP)
    expect(directive(strict, 'script-src')).toEqual([
      "script-src 'self' https://www.tags.example https://js.pay.example",
    ])
    // A directive the kit's policy leaves to default-src starts from what default-src allows.
    expect(directive(strict, 'frame-src')).toEqual([
      "frame-src 'self' https://js.pay.example https://hooks.pay.example",
    ])
    expect(directive(strict, 'connect-src')).toEqual([
      "connect-src 'self' wss: https: https://api.example.com:8443",
    ])
    // Every other directive is the kit's, and there is one of each.
    const untouched = (p: string) =>
      directives(p).filter(d => !/^(script|frame|connect)-src /.test(d))
    expect(untouched(strict)).toEqual(untouched(CONTENT_SECURITY_POLICY))
    const names = directives(strict).map(d => d.split(' ')[0])
    expect(new Set(names).size).toBe(names.length)
  })

  it('with none, are the kit policies exactly', () => {
    for (const p of [contentSecurityPolicies([]), contentSecurityPolicies([{ id: 'x' }], {})]) {
      expect(p).toEqual({
        strict: CONTENT_SECURITY_POLICY,
        embeddable: EMBEDDABLE_CONTENT_SECURITY_POLICY,
        developmentHtml: DEVELOPMENT_HTML_CONTENT_SECURITY_POLICY,
      })
    }
  })

  it('reach the embeddable and development policies alike, which still differ only as before', () => {
    const { strict, embeddable, developmentHtml } = contentSecurityPolicies([PAY], APP)
    const without = (p: string, name: string) =>
      directives(p).filter(d => !d.startsWith(`${name} `))
    expect(without(embeddable, 'frame-ancestors')).toEqual(without(strict, 'frame-ancestors'))
    expect(directive(embeddable, 'frame-ancestors')).toEqual(["frame-ancestors 'self'"])
    expect(directive(strict, 'frame-ancestors')).toEqual(["frame-ancestors 'none'"])
    // Development HTML: the strict script-src, sources included, plus inline script; nothing else.
    expect(directive(developmentHtml, 'script-src')).toEqual([
      `${directive(strict, 'script-src')[0]} 'unsafe-inline'`,
    ])
    expect(without(developmentHtml, 'script-src')).toEqual(without(strict, 'script-src'))
  })

  describe('refuses, when built, naming the source and who declared it', () => {
    const refused = (sources: CspSources, owner: 'app' | 'unit' = 'unit') =>
      owner === 'app'
        ? () => contentSecurityPolicies([], sources)
        : () => contentSecurityPolicies([{ id: 'shop', cspSources: sources }])

    it('a keyword: unsafe, nonce, hash, self, none, strict-dynamic', () => {
      for (const source of [
        "'unsafe-inline'",
        "'unsafe-eval'",
        "'unsafe-hashes'",
        "'wasm-unsafe-eval'",
        "'nonce-abc123'",
        "'sha256-AAAA'",
        "'self'",
        "'none'",
        "'strict-dynamic'",
        "'report-sample'",
      ]) {
        expect(refused({ scriptSrc: [source] }), source).toThrow(
          new RegExp(`"${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" \\(the unit 'shop'\\)`)
        )
      }
      expect(refused({ imgSrc: ["'unsafe-inline'"] }, 'app')).toThrow(/\(the app\)/)
    })

    it('a wildcard, anywhere', () => {
      for (const source of [
        '*',
        'https://*',
        '*.pay.example',
        'https://*.pay.example',
        'https://js.*.example',
        'https://js.pay.example:*',
      ]) {
        expect(refused({ frameSrc: [source] }), source).toThrow(/wildcard/)
      }
    })

    it('a scheme other than https, or a bare scheme', () => {
      for (const source of [
        'http://js.pay.example',
        'data:',
        'blob:',
        'https:',
        'wss://ws.pay.example',
        'javascript:alert(1)',
        'filesystem:',
        '//js.pay.example',
        'js.pay.example',
      ]) {
        expect(refused({ scriptSrc: [source] }), source).toThrow(/https origin/)
      }
      for (const source of ['data:', 'blob:']) {
        expect(refused({ imgSrc: [source] }), source).toThrow(/https origin/)
      }
    })

    it('a path, a query, a fragment or a trailing slash: an origin only', () => {
      for (const source of [
        'https://js.pay.example/',
        'https://js.pay.example/v3',
        'https://js.pay.example?x=1',
        'https://js.pay.example#x',
      ]) {
        expect(refused({ scriptSrc: [source] }), source).toThrow(/origin only/)
      }
    })

    it('anything that could add a source or a directive of its own', () => {
      for (const source of [
        'https://js.pay.example https://evil.example',
        'https://js.pay.example;script-src *',
        'https://js.pay.example; object-src *',
        'https://js.pay.example,https://evil.example',
        'https://js.pay.example\nscript-src *',
        'https://js.pay.example\t',
      ]) {
        expect(refused({ scriptSrc: [source] }), JSON.stringify(source)).toThrow(/https origin/)
      }
    })

    it('a host that is not a public DNS name, credentials, or upper case', () => {
      for (const source of [
        'https://localhost',
        'https://127.0.0.1',
        'https://[::1]',
        'https://user@js.pay.example',
        'https://user:pw@js.pay.example',
        'https://-js.pay.example',
        'https://js..pay.example',
        'https://JS.Pay.Example',
        'https://js.pay.example:99999',
        'https://js.pay.example:',
        '',
      ]) {
        expect(refused({ scriptSrc: [source] }), source).toThrow(/https origin/)
      }
      expect(refused({ scriptSrc: [42 as never] })).toThrow(/https origin/)
    })

    it('a directive the slot does not open, or a value that is not a list', () => {
      for (const key of [
        'defaultSrc',
        'formAction',
        'frameAncestors',
        'baseUri',
        'objectSrc',
        'script-src',
      ]) {
        expect(refused({ [key]: ['https://js.pay.example'] } as never), key).toThrow(
          /is not a directive cspSources may add to \(scriptSrc, styleSrc, imgSrc, fontSrc, connectSrc, frameSrc\)/
        )
      }
      expect(refused({ scriptSrc: 'https://js.pay.example' as never })).toThrow(/a list/)
    })

    it('a source two declarations name, or one declaration twice', () => {
      expect(() =>
        contentSecurityPolicies([PAY], { scriptSrc: ['https://js.pay.example'] })
      ).toThrow(
        /https:\/\/js\.pay\.example in scriptSrc is declared by both the app and the unit 'pay'/
      )
      expect(() => contentSecurityPolicies([PAY, { ...PAY, id: 'pay-two' }])).toThrow(
        /both the unit 'pay' and the unit 'pay-two'/
      )
      expect(refused({ frameSrc: ['https://a.pay.example', 'https://a.pay.example'] })).toThrow(
        /https:\/\/a\.pay\.example in frameSrc is listed twice by the unit 'shop'/
      )
      // The same origin in two directives is two sources, not a collision.
      expect(() =>
        contentSecurityPolicies([], {
          scriptSrc: ['https://a.pay.example'],
          frameSrc: ['https://a.pay.example'],
        })
      ).not.toThrow()
    })

    it('in createSecurityHeaders, before any request', () => {
      expect(() => createSecurityHeaders([], { scriptSrc: ["'unsafe-eval'"] })).toThrow(
        /'unsafe-eval'/
      )
    })
  })

  it('accepts a port and an internationalised (punycode) name', () => {
    const { strict } = contentSecurityPolicies([], {
      imgSrc: ['https://img.pay.example:8443', 'https://xn--bcher-kva.example'],
    })
    expect(directive(strict, 'img-src')).toEqual([
      "img-src 'self' https: data: https://img.pay.example:8443 https://xn--bcher-kva.example",
    ])
  })
})

describe('createSecurityHeaders', () => {
  function appWith(env: string) {
    const hono = new Hono<AppEnv>()
    hono.use('*', async (c, next) => {
      c.set('config', { APP_ENV: env, APP_URL: 'http://localhost:3000' } as never)
      await next()
    })
    hono.use('*', createSecurityHeaders([PAY], APP))
    hono.get('/json', c => c.json({ ok: true }))
    hono.get('/html', c => c.html('<!doctype html>'))
    hono.get('/frame', c => {
      c.set('embeddable', true)
      return c.body('%PDF', 200, { 'Content-Type': 'application/pdf' })
    })
    hono.get('/site', c => {
      c.set('publicSiteCsp', "default-src 'none'")
      return c.html('site')
    })
    return hono
  }
  const policy = async (hono: Hono<AppEnv>, path: string) =>
    (await hono.request(`http://localhost:3000${path}`)).headers.get('Content-Security-Policy')

  it("sends the app's policies, and never touches a public site's", async () => {
    const built = contentSecurityPolicies([PAY], APP)
    const prod = appWith('production')
    expect(await policy(prod, '/json')).toBe(built.strict)
    expect(await policy(prod, '/html')).toBe(built.strict)
    expect(await policy(prod, '/frame')).toBe(built.embeddable)
    expect(await policy(prod, '/site')).toBe("default-src 'none'")
    const dev = appWith('development')
    expect(await policy(dev, '/html')).toBe(built.developmentHtml)
    expect(await policy(dev, '/json')).toBe(built.strict)
  })
})
