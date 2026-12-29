/**
 * A unit's OUTSIDE mounts (`outsideMounts`, `packages/kit-core/src/http/outside-mounts.ts`): an
 * exact path below `/api` that is not the unit's own prefix, declared with a reason. What this file
 * pins, with no database:
 *
 *   - the checks `api/index.ts` runs when the app is built: a path that is not exact and safe, no
 *     reason, a path inside the unit's own prefix or under `/api/hooks`, and a collision with a
 *     kit route, another unit's `/api/<id>` or mounts, or another outside path are each refused,
 *     naming the unit and the path;
 *   - the split into the two tables the host already mounts: a public one joins the public mounts
 *     (rate limit, body cap, the unit's stamp), an authed one the authed table (auth, the unit's
 *     stamp and door, its gate), each carrying its unit's id;
 *   - a public outside mount through `mountPublicRoutes`: rate-limited per IP and stamped with its
 *     unit, which `publicCtx` reads for the kill switch.
 *
 * The routes reached through the real app (auth, the door, the kill switch) are
 * `tests/api/outside-mounts.test.ts`.
 */

import { cloudflareRateLimiter } from '@rocketflare/kit-platform-cloudflare/internal/rate-limits'
import { MemoryKV } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import type { Hono, MiddlewareHandler } from 'hono'
import { describe, expect, it } from 'vitest'
import { errorHandler } from '../../src/http/middleware/error-handler'
import { platformMiddleware } from '../../src/http/middleware/platform'
import { mountPublicRoutes } from '../../src/http/middleware/public-mounts'
import {
  assertOutsideMounts,
  kitApiPrefixes,
  type OutsideMountUnit,
  outsideMountProblems,
  outsideMountTables,
  type UnitOutsideMount,
} from '../../src/http/outside-mounts'
import { createRouter } from '../../src/http/router'
import type { AppEnv } from '../../src/http/types'
import { EMPTY_PLATFORM } from '../../src/platform/types'

const router = () => {
  const r = createRouter()
  r.all('/*', c => c.json({ unitId: c.get('unitId') ?? null }))
  return r
}
const webhook = (path: string, extra: Partial<UnitOutsideMount> = {}): UnitOutsideMount =>
  ({
    path,
    router: router(),
    access: 'public',
    reason: "the vendor's console fixes the URL",
    ...extra,
  }) as UnitOutsideMount
const KIT_PATHS = ['/api/me', '/api/tenant', '/api/admin', '/api/hooks', '/api/health']

const problems = (units: OutsideMountUnit[]) => outsideMountProblems(units, KIT_PATHS)

describe('outside mounts — what the app refuses when it is built', () => {
  it('passes an exact path below /api clear of everything else, public or authed', () => {
    expect(
      problems([
        {
          id: 'payments',
          mounts: [['/api/payments', router()]],
          outsideMounts: [
            webhook('/api/vendor/webhook'),
            webhook('/api/vendor-legacy/notify', { access: 'authed' }),
          ],
        },
        { id: 'orders', mounts: [['/api/orders', router()]] },
      ])
    ).toEqual([])
  })

  it('refuses an empty, wildcard, parameter, dot-segment or non-/api path', () => {
    for (const path of [
      '',
      '/api',
      '/api/',
      '/api/vendor/',
      '/api/vendor/*',
      '/api/vendor/:id',
      '/api/../auth',
      '/api/./vendor',
      '/api//vendor',
      '/auth/vendor',
      '/vendor/webhook',
      'api/vendor',
      '/api/vendor?x=1',
    ]) {
      const found = problems([{ id: 'payments', outsideMounts: [webhook(path)] }])
      expect(found, JSON.stringify(path)).toHaveLength(1)
      expect(found[0], path).toMatch(/^payments: outside mount/)
    }
  })

  it('refuses one with no reason, or no access', () => {
    expect(
      problems([{ id: 'payments', outsideMounts: [webhook('/api/vendor', { reason: '  ' })] }])
    ).toEqual(["payments: outside mount '/api/vendor' gives no reason"])
    expect(
      problems([
        { id: 'payments', outsideMounts: [webhook('/api/vendor', { access: 'open' as never })] },
      ])[0]
    ).toMatch(/access must be 'public' or 'authed'/)
  })

  it('refuses an authed path inside its own prefix or any under /api/hooks: those have their own slots', () => {
    expect(
      problems([
        {
          id: 'payments',
          outsideMounts: [webhook('/api/payments/webhook', { access: 'authed' } as never)],
        },
      ])[0]
    ).toMatch(/inside its own \/api\/payments/)
    expect(
      problems([{ id: 'payments', outsideMounts: [webhook('/api/hooks/vendor')] }])[0]
    ).toMatch(/under \/api\/hooks/)
  })

  it('passes a public path inside its own prefix: a vendor-held URL older than /api/hooks/<id> (F86)', () => {
    expect(problems([{ id: 'payments', outsideMounts: [webhook('/api/payments/media')] }])).toEqual(
      []
    )
    // Still one table with everything else: another unit's path, or its own declared twice, is refused.
    expect(
      problems([
        { id: 'payments', outsideMounts: [webhook('/api/payments/media')] },
        { id: 'billing', outsideMounts: [webhook('/api/payments/media/x')] },
      ]).join('\n')
    ).toMatch(
      /billing: outside mount '\/api\/payments\/media\/x' overlaps unit 'payments''s \/api\/payments/
    )
  })

  it('refuses a public path at exactly its own prefix: the whole unit would be public', () => {
    for (const path of ['/api/payments', '/api/Payments'] as const) {
      expect(problems([{ id: 'payments', outsideMounts: [webhook(path)] }])[0], path).toMatch(
        /is its unit's whole prefix \/api\/payments/
      )
    }
  })

  it("refuses a public path over its own unit's deeper mounts: it would take their auth away", () => {
    const unit = (path: `/api/${string}`): OutsideMountUnit => ({
      id: 'payments',
      mounts: [
        ['/api/payments', router()],
        ['/api/payments/media/admin', router()],
      ],
      outsideMounts: [webhook(path)],
    })
    for (const path of ['/api/payments/media', '/api/payments/media/admin/x'] as const) {
      expect(problems([unit(path)]), path).toEqual([
        expect.stringMatching(/overlaps its own unit's mount \/api\/payments\/media\/admin/),
      ])
    }
    // Beside it, and under the prefix's own mount, is fine.
    expect(problems([unit('/api/payments/media/public')])).toEqual([])
  })

  it('refuses a collision with a kit route, on it, below it or above it', () => {
    for (const path of ['/api/me', '/api/me/profile', '/api/admin/x']) {
      expect(problems([{ id: 'payments', outsideMounts: [webhook(path)] }])[0], path).toMatch(
        /overlaps the kit's/
      )
    }
    // Case does not slip past: Hono routes are case-sensitive, a vendor's URL may not be.
    expect(problems([{ id: 'payments', outsideMounts: [webhook('/api/ME')] }])[0]).toMatch(
      /overlaps the kit's \/api\/me/
    )
  })

  it("refuses a collision with another unit's prefix, its mounts or its public mounts", () => {
    const others: OutsideMountUnit[] = [
      { id: 'orders' },
      { id: 'billing', mounts: [['/cubejs-api', router()]] },
    ]
    expect(
      problems([{ id: 'payments', outsideMounts: [webhook('/api/orders/stripe')] }, ...others])
    ).toEqual(["payments: outside mount '/api/orders/stripe' overlaps unit 'orders''s /api/orders"])
    expect(
      problems([{ id: 'payments', outsideMounts: [webhook('/api/billing')] }, ...others])[0]
    ).toMatch(/overlaps unit 'billing''s \/api\/billing/)
  })

  it("refuses a collision with another outside path, its own or another unit's", () => {
    expect(
      problems([
        { id: 'payments', outsideMounts: [webhook('/api/vendor')] },
        { id: 'orders', outsideMounts: [webhook('/api/vendor/webhook', { access: 'authed' })] },
      ])
    ).toEqual([
      "payments: outside mount '/api/vendor' overlaps unit 'orders''s outside mount /api/vendor/webhook",
      "orders: outside mount '/api/vendor/webhook' overlaps unit 'payments''s outside mount /api/vendor",
    ])
    expect(
      problems([
        { id: 'payments', outsideMounts: [webhook('/api/vendor'), webhook('/api/vendor')] },
      ])
    ).toEqual(["payments: outside mount '/api/vendor' is declared twice"])
  })

  it('stops the app at build, naming every problem', () => {
    expect(() =>
      assertOutsideMounts([{ id: 'payments', outsideMounts: [webhook('/api/me')] }], KIT_PATHS)
    ).toThrow(/payments: outside mount '\/api\/me' overlaps the kit's \/api\/me/)
    expect(() =>
      assertOutsideMounts(
        [{ id: 'payments', outsideMounts: [webhook('/api/vendor')] }, { id: 'orders' }],
        KIT_PATHS
      )
    ).not.toThrow()
  })

  it('reads the kit paths only when a unit declares an outside mount', () => {
    let read = 0
    const kitPaths = () => {
      read += 1
      return ['/api/me']
    }
    assertOutsideMounts([{ id: 'orders' }], kitPaths)
    expect(read).toBe(0)
    expect(() =>
      assertOutsideMounts([{ id: 'payments', outsideMounts: [webhook('/api/me/x')] }], kitPaths)
    ).toThrow(/overlaps the kit's \/api\/me/)
    expect(read).toBe(1)
  })
})

describe('kitApiPrefixes — the kit routes, read from the app', () => {
  it('takes each route below /api up to its first parameter or wildcard, whenever it was added', () => {
    const app = createRouter()
    app.use('*', (_c, next) => next())
    app.use('/api/*', (_c, next) => next())
    const health = createRouter()
    health.get('/health', c => c.text('ok'))
    app.route('/api', health)
    app.use('/api/invite/:token/accept', (_c, next) => next())
    app.get('/auth/session', c => c.text('ok'))
    const tenants = createRouter()
    tenants.get('/:id', c => c.text('ok'))
    app.route('/api/tenants', tenants)
    // Registered last, as the authed table is: still read.
    app.get('/api/late/route', c => c.text('ok'))
    expect(kitApiPrefixes(app).sort()).toEqual([
      '/api/health',
      '/api/invite',
      '/api/late/route',
      '/api/tenants',
    ])
  })
})

describe('outside mounts — the tables the host mounts them in', () => {
  it('puts a public one with the public mounts and an authed one in the authed table, each with its unit', () => {
    const gate: MiddlewareHandler = (_c, next) => next()
    const hook = webhook('/api/vendor/webhook', { rateLimit: false, bodyLimitBytes: 2048 })
    const authed = webhook('/api/vendor-admin', { access: 'authed', gate } as never)
    const tables = outsideMountTables([
      { id: 'payments', outsideMounts: [hook, authed] },
      { id: 'orders' },
    ])
    expect(tables.public).toEqual([
      ['/api/vendor/webhook', hook.router, { rateLimit: false, bodyLimitBytes: 2048 }, 'payments'],
    ])
    expect(tables.authed).toEqual([['/api/vendor-admin', authed.router, gate, 'payments']])
  })

  it('rate-limits a public one per IP and stamps its unit, as /api/hooks/<id> is', async () => {
    const app: Hono<AppEnv> = createRouter()
    app.onError(errorHandler)
    app.use(
      '*',
      platformMiddleware(c => ({
        ...EMPTY_PLATFORM,
        rateLimiter: cloudflareRateLimiter(c.env, { APP_URL: 'http://localhost:3000' }),
      }))
    )
    const tables = outsideMountTables([
      {
        id: 'payments',
        outsideMounts: [
          webhook('/api/vendor/webhook', { rateLimit: { max: 2, windowSeconds: 60 } }),
        ],
      },
    ])
    mountPublicRoutes(app, tables.public)
    const env = { RATE_LIMIT_KV: new MemoryKV() } as unknown as AppEnv['Bindings']
    const from = { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9' } }
    const first = await app.request('/api/vendor/webhook', from, env)
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ unitId: 'payments' })
    expect((await app.request('/api/vendor/webhook', from, env)).status).toBe(200)
    expect((await app.request('/api/vendor/webhook', from, env)).status).toBe(429)
  })
})
