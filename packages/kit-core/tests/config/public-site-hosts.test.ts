/**
 * A public site's hosts var, as every unit's is read (`http/internal/public-site-hosts.ts`): what each
 * entry binds in either tenancy mode, and which mistakes refuse the whole var.
 */
import { describe, expect, it } from 'vitest'
import { publicSiteHosts } from '../../src/http/internal/public-site-hosts'

const TENANT = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b'
const OTHER = 'a1b2c3d4-0000-4000-8000-000000000001'

const read = (mode: 'single' | 'multi', hosts?: string) =>
  publicSiteHosts(
    { TENANCY_MODE: mode, APP_URL: 'https://app.x.com', SITES_HOSTS: hosts } as never,
    'SITES_HOSTS'
  )
const bound = (mode: 'single' | 'multi', hosts?: string) => {
  const result = read(mode, hosts)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return [...result.bindings.values()]
}
const codes = (mode: 'single' | 'multi', hosts: string) => {
  const result = read(mode, hosts)
  return result.ok ? [] : result.problems.map(p => p.code)
}

describe('what an entry binds', () => {
  it('single: today’s forms, to the one tenant', () => {
    expect(bound('single', 'www.x.com=www, docs.x.com=docs,partners.x.com')).toEqual([
      { host: 'www.x.com', tenant: { by: 'single' }, siteKey: 'www' },
      { host: 'docs.x.com', tenant: { by: 'single' }, siteKey: 'docs' },
      { host: 'partners.x.com', tenant: { by: 'single' } },
    ])
  })

  it('multi: today’s forms name no tenant, and say so', () => {
    expect(bound('multi', 'www.x.com=www,docs.x.com')).toEqual([
      { host: 'www.x.com', tenant: { by: 'unit' }, siteKey: 'www' },
      { host: 'docs.x.com', tenant: { by: 'unit' } },
    ])
  })

  it('multi: a UUID is a tenant id, with or without a site key, in either case', () => {
    expect(bound('multi', `a.x.com=${TENANT},b.x.com=${OTHER.toUpperCase()}:docs`)).toEqual([
      { host: 'a.x.com', tenant: { by: 'id', tenantId: TENANT } },
      { host: 'b.x.com', tenant: { by: 'id', tenantId: OTHER }, siteKey: 'docs' },
    ])
  })

  it('multi: only a UUID is, so a slug or a mistyped id binds the host to no tenant', () => {
    for (const value of ['acme', TENANT.slice(1), `${TENANT}0`, `x${TENANT}:docs`, 'acme:docs']) {
      expect(bound('multi', `a.x.com=${value}`), value).toEqual([
        { host: 'a.x.com', tenant: { by: 'unit' }, siteKey: value },
      ])
    }
  })

  it('an unset or blank var binds nothing', () => {
    for (const hosts of [undefined, '', ' ', ' , ']) expect(bound('single', hosts)).toEqual([])
  })

  it('hands out one frozen object, so no unit can move a host to another tenant', () => {
    const [binding] = bound('multi', `a.x.com=${TENANT}`)
    expect(() => Object.assign(binding as object, { host: 'b.x.com' })).toThrow(TypeError)
    expect(() => Object.assign(binding?.tenant as object, { tenantId: OTHER })).toThrow(TypeError)
  })
})

describe('what refuses the var', () => {
  it.each([
    ['www.x.com=www,www.x.com=docs', 'duplicate_host'],
    ['www.x.com=www,www.x.com=www', 'duplicate_host'],
    [`www.x.com=${TENANT},www.x.com=${OTHER}`, 'duplicate_host'],
    ['app.x.com=www', 'app_host'],
    ['WWW.x.com=www', 'malformed_entry'],
    ['www.x.com:8080=www', 'malformed_entry'],
    ['https://www.x.com', 'malformed_entry'],
    ['www.x.com=', 'malformed_entry'],
    ['www.x.com=a=b', 'malformed_entry'],
    ['=www', 'malformed_entry'],
    [`www.x.com=${TENANT}:`, 'malformed_entry'],
  ])('%s', (hosts, code) => {
    expect(codes('multi', hosts)).toEqual([code])
  })

  it('single: a tenant id, rather than serving the one tenant under another’s id', () => {
    expect(codes('single', `a.x.com=${TENANT}`)).toEqual(['tenant_not_allowed'])
    expect(codes('single', `a.x.com=${TENANT}:www`)).toEqual(['tenant_not_allowed'])
  })

  it('reports every bad entry, naming the var', () => {
    const result = read('single', 'ok.x.com=www,app.x.com,bad_host=1')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.problems.map(p => p.code)).toEqual(['app_host', 'malformed_entry'])
    for (const problem of result.problems) expect(problem.message).toContain('SITES_HOSTS')
  })
})
