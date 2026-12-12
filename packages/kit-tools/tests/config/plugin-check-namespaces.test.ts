/**
 * `pnpm plugin check` over the routes every installed plugin claims (`routeClaimProblems` in
 * `packages/kit-tools/src/plugins/internal/plugin-lib.mjs`, fed by `mountClaims` in
 * `plugin-sort.mjs`), on fixture sources: a mount outside `/api/<id>` and the plugin's own
 * `apiPrefixes`, a public mount outside `/api/hooks/<id>`, an `apiPrefixes` entry on a kit
 * prefix, and two plugins overlapping. The kit's prefixes are pinned to kit-core's own list.
 */

import { apiPrefixes } from '@rocketflare/kit-core/http/api-prefixes'
import { describe, expect, it } from 'vitest'
import {
  KIT_PATH_PREFIXES,
  type RouteClaimPlugin,
  routeClaimProblems,
} from '../../src/plugins/internal/plugin-lib.mjs'
import { mountClaims } from '../../src/plugins/plugin-sort.mjs'

const mount = (prefix: string, key: 'mounts' | 'publicMounts' = 'mounts') => ({
  key,
  prefix,
  file: 'server.ts',
  line: 1,
})
const prefix = (path: string) => ({ path, file: 'plugin.json', line: 2 })
const kinds = (plugins: RouteClaimPlugin[]) =>
  routeClaimProblems(plugins).map(p => `${p.id} ${p.kind} ${p.path}`)

describe('plugin check — the routes a plugin claims', () => {
  it("holds the kit's prefixes equal to kit-core's", () => {
    expect([...KIT_PATH_PREFIXES]).toEqual([...apiPrefixes([])])
  })

  it('passes routes under /api/<id>, /api/hooks/<id> and its own prefix outside the kit', () => {
    expect(
      kinds([
        {
          id: 'cubes',
          apiPrefixes: [prefix('/cubejs-api')],
          mounts: [
            mount('/api/cubes'),
            mount('/cubejs-api'),
            mount('/api/hooks/cubes/scim/v2', 'publicMounts'),
          ],
        },
        { id: 'cubes-extra', mounts: [mount('/api/cubes-extra')] },
      ])
    ).toEqual([])
  })

  it('fails a mount outside its namespace, naming the plugin, the path and the namespace', () => {
    const [problem] = routeClaimProblems([{ id: 'cubes', mounts: [mount('/api/reports')] }])
    expect(problem).toMatchObject({ id: 'cubes', kind: 'route-namespace', path: '/api/reports' })
    expect(problem?.problem).toMatch(/outside its namespace \(\/api\/cubes\)/)
    expect(kinds([{ id: 'cubes', mounts: [mount('/api/hooks/other', 'publicMounts')] }])).toEqual([
      'cubes route-namespace /api/hooks/other',
    ])
    expect(kinds([{ id: 'cubes', mounts: [mount('/api/cubes', 'publicMounts')] }])).toEqual([
      'cubes route-namespace /api/cubes',
    ])
    expect(kinds([{ id: 'cubes', mounts: [mount('/api/hooks/cubes')] }])).toEqual([
      'cubes route-namespace /api/hooks/cubes',
    ])
  })

  it('fails an apiPrefixes entry on, under or above a kit prefix, the reserved ones included', () => {
    for (const path of ['/auth', '/auth/x', '/api', '/api/cubes', '/mcp', '/oauth/x', '/']) {
      const [problem] = routeClaimProblems([
        { id: 'cubes', apiPrefixes: [prefix(path)], mounts: [mount(path)] },
      ])
      expect(problem, path).toMatchObject({ id: 'cubes', kind: 'route-prefix' })
    }
    const [problem] = routeClaimProblems([{ id: 'cubes', apiPrefixes: [prefix('/auth/*')] }])
    expect(problem?.problem).toBe("declares the API prefix /auth, which overlaps the kit's /auth")
  })

  it('fails two plugins overlapping, once per plugin, each naming the other', () => {
    const problems = routeClaimProblems([
      { id: 'cubes', apiPrefixes: [prefix('/cubejs-api')], mounts: [mount('/cubejs-api')] },
      { id: 'notes', apiPrefixes: [prefix('/cubejs-api/notes')] },
    ])
    expect(problems.map(p => [p.id, p.kind, p.others])).toEqual([
      ['cubes', 'route-collision', ['notes']],
      ['notes', 'route-collision', ['cubes']],
    ])
    expect(problems[1]?.problem).toBe(
      "claims /cubejs-api/notes, which overlaps 'cubes's /cubejs-api"
    )
    // Whole segments: /cubejs-api-v2 is not under /cubejs-api.
    expect(
      kinds([
        { id: 'cubes', apiPrefixes: [prefix('/cubejs-api')] },
        { id: 'notes', apiPrefixes: [prefix('/cubejs-api-v2')] },
      ])
    ).toEqual([])
  })
})

describe('reading the mounts a plugin declares', () => {
  const sources = [
    {
      file: 'packages/plugin-sso/src/contracts/index.ts',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the fixture's own template literal
      text: "const ROOT = '/api/hooks/sso'\nexport const SAML = `${ROOT}/saml`\n",
    },
    {
      file: 'apps/web/src/plugins/sso/server.ts',
      text: [
        "import { SAML } from '@rocketflare/plugin-sso/contracts'",
        'export const a = withRoutes(engine, {',
        "  mounts: [['/api/sso/', router]],",
        "  publicMounts: [[SAML, saml, { bodyLimitBytes: 1 }], ['/api/hooks/sso', start]],",
        '})',
        'export const b = withRoutes(engine, {',
        '  get mounts() {',
        "    return [['/api/guide', guide()]] as const",
        '  },',
        '})',
        'export const c = withRoutes(engine, { mounts, publicMounts: [[pathOf(), r]] })',
      ].join('\n'),
    },
    { file: 'apps/web/src/plugins/sso/tests/x.test.ts', text: "x({ mounts: [['/nope', r]] })" },
  ]

  it('reads literals, constants through the package entries and getters, and names what it cannot', () => {
    expect(mountClaims(sources).map(m => [m.key, m.prefix, m.line])).toEqual([
      ['mounts', '/api/sso', 3],
      ['publicMounts', '/api/hooks/sso/saml', 4],
      ['publicMounts', '/api/hooks/sso', 4],
      ['mounts', '/api/guide', 8],
      ['mounts', null, 11],
      ['publicMounts', null, 11],
    ])
  })

  it('reads a declared outside mount with its access and reason', () => {
    const declared = [
      {
        file: 'apps/web/src/plugins/payments/server.ts',
        text: [
          "const HOOK = '/api/vendor/webhook'",
          'export const s = withRoutes(engine, {',
          '  outsideMounts: [',
          '    {',
          '      path: HOOK,',
          '      router: hook,',
          "      access: 'public',",
          '      reason: "the vendor\'s console fixes this URL",',
          '    },',
          "    { path: '/api/vendor-console', router: r, access: 'authed', reason: 'an older client' },",
          '    outsideHook,',
          '  ],',
          '})',
        ].join('\n'),
      },
    ]
    expect(mountClaims(declared)).toEqual([
      {
        key: 'outsideMounts',
        prefix: '/api/vendor/webhook',
        access: 'public',
        reason: "the vendor's console fixes this URL",
        file: 'apps/web/src/plugins/payments/server.ts',
        line: 4,
      },
      {
        key: 'outsideMounts',
        prefix: '/api/vendor-console',
        access: 'authed',
        reason: 'an older client',
        file: 'apps/web/src/plugins/payments/server.ts',
        line: 10,
      },
      {
        key: 'outsideMounts',
        prefix: null,
        access: null,
        reason: null,
        file: 'apps/web/src/plugins/payments/server.ts',
        line: 11,
      },
    ])
  })
})

describe('plugin check — a declared outside mount', () => {
  const outside = (path: string) => ({ ...mount(path), key: 'outsideMounts' as const })

  it('is not held to the namespace, which an undeclared mount there still is', () => {
    expect(kinds([{ id: 'payments', mounts: [outside('/api/vendor/webhook')] }])).toEqual([])
    expect(kinds([{ id: 'payments', mounts: [mount('/api/vendor/webhook')] }])).toEqual([
      'payments route-namespace /api/vendor/webhook',
    ])
  })

  it("fails one overlapping another plugin's route or outside path", () => {
    expect(
      kinds([
        { id: 'payments', mounts: [outside('/api/vendor')] },
        { id: 'billing', mounts: [outside('/api/vendor/webhook')] },
      ])
    ).toEqual([
      'payments route-collision /api/vendor',
      'billing route-collision /api/vendor/webhook',
    ])
    expect(
      kinds([
        { id: 'payments', mounts: [outside('/api/orders/stripe')] },
        { id: 'orders', mounts: [mount('/api/orders')] },
      ])
    ).toEqual(['payments route-collision /api/orders/stripe', 'orders route-collision /api/orders'])
  })
})
