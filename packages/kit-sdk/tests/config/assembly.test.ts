/**
 * `withRoutes` / `withPages`: a plugin's scaffold attaches its routes and pages to its engine, and
 * gets back the unit the barrels list. Pinned here: what is joined and in which order, that every
 * other slot is the engine's own (getters kept lazy), what refuses at run time, and — through
 * `@ts-expect-error`, which fails the typecheck the day the error goes away — what refuses to
 * compile.
 */

import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import { Hono, type MiddlewareHandler } from 'hono'
import { type ComponentType, lazy } from 'react'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { withRoutes } from '../../src/assembly'
import type { AnyServerPlugin, AnyUiPlugin, ServerPlugin, UiPlugin } from '../../src/plugin-types'
import { withPages } from '../../src/ui-wiring'

const shared = { id: 'orders', label: 'Orders' } as const satisfies SharedPlugin
const router = () => new Hono<AppEnv>()
const Page = lazy(async () => ({ default: (() => null) as ComponentType }))
const Icon = (() => null) as ComponentType<{ className?: string }>

describe('withRoutes', () => {
  it('puts the scaffold’s mounts after the engine’s own, and keeps every other slot', () => {
    const cube = router()
    const handlers = { 'orders.sync': async () => {} }
    const engine = { shared, mounts: [['/cubejs-api', cube]], jobHandlers: handlers } as const
    const api = router()
    const hooks = router()
    const unit = withRoutes(engine as unknown as ServerPlugin<typeof shared>, {
      mounts: [['/api/orders', api]],
      publicMounts: [['/api/hooks/orders', hooks, { rateLimit: false }]],
    })
    expect(unit.mounts?.map(m => m[0])).toEqual(['/cubejs-api', '/api/orders'])
    expect(unit.mounts?.[1]?.[1]).toBe(api)
    expect(unit.publicMounts).toEqual([['/api/hooks/orders', hooks, { rateLimit: false }]])
    expect(unit.jobHandlers).toBe(handlers)
    expect(unit.shared).toBe(shared)
    // The engine itself is not touched.
    expect(engine.mounts).toHaveLength(1)
    expect('publicMounts' in engine).toBe(false)
  })

  it('adds the scaffold’s extension entries after the engine’s, key by key', () => {
    const engine: ServerPlugin<typeof shared> = {
      shared,
      extensions: { 'orders:templates': ['engine'], 'other:x': [1] },
    }
    const unit = withRoutes(engine, {
      mounts: [['/api/orders', router()]],
      extensions: { 'orders:templates': ['scaffold'], 'orders:more': [2] },
    })
    expect(unit.extensions).toEqual({
      'orders:templates': ['engine', 'scaffold'],
      'other:x': [1],
      'orders:more': [2],
    })
  })

  it('reads a slot declared with a getter on first use, once', () => {
    let built = 0
    const engine: ServerPlugin<typeof shared> = { shared }
    const unit = withRoutes(engine, {
      get mounts() {
        built += 1
        return [['/api/orders', router()]] as const
      },
    })
    expect(built).toBe(0)
    expect(unit.mounts?.[0]?.[0]).toBe('/api/orders')
    expect(unit.mounts).toBe(unit.mounts)
    expect(built).toBe(1)
  })

  it('keeps a getter of the engine’s own a getter', () => {
    let reads = 0
    const engine = {
      shared,
      get tools() {
        reads += 1
        return () => []
      },
    } satisfies ServerPlugin<typeof shared>
    withRoutes(engine, { mounts: [['/api/orders', router()]] })
    expect(reads).toBe(0)
  })

  it('refuses a prefix outside the plugin’s namespace, and one claimed twice', () => {
    const wide = { shared: { id: 'orders' as string, label: 'Orders' } }
    expect(() => withRoutes(wide, { mounts: [['/api/billing', router()]] })).toThrow(
      /'\/api\/billing' is outside \/api\/orders/
    )
    expect(() => withRoutes(wide, { mounts: [['/api/orders-x', router()]] })).toThrow(/outside/)
    const notAHook = '/api/orders/hook' as `/api/hooks/${string}`
    expect(() => withRoutes(wide, { publicMounts: [[notAHook, router()]] })).toThrow(
      /outside \/api\/hooks\/orders/
    )
    const engine = { shared, mounts: [['/api/orders/protocol', router()]] as const }
    expect(() =>
      withRoutes(engine as unknown as AnyServerPlugin, {
        mounts: [['/api/orders/protocol', router()]],
      })
    ).toThrow(/mounted by the engine and by the scaffold/)
  })

  it('attaches a declared outside mount after the engine’s own, and alone is enough', () => {
    const hook = router()
    const engine: ServerPlugin<typeof shared> = {
      shared,
      outsideMounts: [
        { path: '/api/vendor-a', router: router(), access: 'public', reason: 'fixed by vendor A' },
      ],
    }
    const unit = withRoutes(engine, {
      outsideMounts: [
        {
          path: '/api/vendor/webhook',
          router: hook,
          access: 'public',
          reason: "the vendor's console fixes this URL",
          rateLimit: false,
        },
      ],
    })
    expect(unit.outsideMounts?.map(m => m.path)).toEqual(['/api/vendor-a', '/api/vendor/webhook'])
    expect(unit.outsideMounts?.[1]?.router).toBe(hook)
  })

  it('refuses an outside path the engine and the scaffold both declare', () => {
    const declared = {
      path: '/api/vendor/webhook',
      router: router(),
      access: 'public',
      reason: 'fixed by the vendor',
    } as const
    expect(() =>
      withRoutes({ shared, outsideMounts: [declared] }, { outsideMounts: [declared] })
    ).toThrow(/'\/api\/vendor\/webhook' is mounted by the engine and by the scaffold/)
  })

  it('points an undeclared mount outside the namespace at outsideMounts', () => {
    const wide = { shared: { id: 'orders' as string, label: 'Orders' } }
    expect(() => withRoutes(wide, { mounts: [['/api/vendor', router()]] })).toThrow(
      /declare it in outsideMounts with a reason/
    )
  })

  it('types the result as the unit the server barrel lists', () => {
    const unit = withRoutes({ shared } satisfies ServerPlugin<typeof shared>, {
      mounts: [['/api/orders/v2', router()]],
    })
    expectTypeOf(unit).toExtend<AnyServerPlugin>()
    expectTypeOf(unit.shared).toEqualTypeOf<typeof shared>()
  })

  it('refuses to compile a missing, mis-namespaced or misspelt mount', () => {
    const engine = { shared } satisfies ServerPlugin<typeof shared>
    // @ts-expect-error — an assembly attaches at least one mount
    expect(() => withRoutes(engine, {})).not.toThrow()
    // @ts-expect-error — an authed mount lives at /api/<id> or below it
    expect(() => withRoutes(engine, { mounts: [['/api/billing', router()]] })).toThrow()
    // @ts-expect-error — a public mount lives at /api/hooks/<id> or below it
    expect(() => withRoutes(engine, { publicMounts: [['/api/orders', router()]] })).toThrow()
    // @ts-expect-error — `mount` is not a slot
    expect(() => withRoutes(engine, { mount: [['/api/orders', router()]] })).not.toThrow()
    const hook = router()
    const gate: MiddlewareHandler = (_c, next) => next()
    // @ts-expect-error — an outside mount gives a reason
    withRoutes(engine, { outsideMounts: [{ path: '/api/vendor', router: hook, access: 'public' }] })
    withRoutes(engine, {
      // @ts-expect-error — an outside mount is below /api
      outsideMounts: [{ path: '/vendor', router: hook, access: 'public', reason: 'r' }],
    })
    withRoutes(engine, {
      // @ts-expect-error — a public outside mount takes the host's guards, never a feature gate
      outsideMounts: [{ path: '/api/v', router: hook, access: 'public', reason: 'r', gate }],
    })
  })
})

describe('withPages', () => {
  const ui = { shared, queryKeys: { 'orders:list': ['orders:list'] } } satisfies Omit<
    UiPlugin<typeof shared>,
    'routes'
  >

  it('attaches the pages and the places that open them, after the engine’s own', () => {
    const header = { id: 'engine', Component: Page, placement: 'end' as const }
    const engine = { ...ui, header: [header] }
    const unit = withPages(engine, {
      routes: [{ path: '/orders', Component: Page }],
      nav: [{ items: [{ to: '/orders', label: 'Orders', icon: Icon }] }],
      homeLinks: [{ to: '/orders', label: 'Orders', description: 'Every order', icon: Icon }],
      header: [{ id: 'scaffold', Component: Page }],
    })
    expect(unit.routes.map(r => r.path)).toEqual(['/orders'])
    expect(unit.nav).toHaveLength(1)
    expect(unit.homeLinks).toHaveLength(1)
    expect(unit.header?.map(h => h.id)).toEqual(['engine', 'scaffold'])
    expect(unit.queryKeys).toBe(ui.queryKeys)
    expectTypeOf(unit).toExtend<AnyUiPlugin>()
    // The engine's own query families keep their type, for the UI assembly's merged keys.
    expectTypeOf(unit.queryKeys).toEqualTypeOf<typeof ui.queryKeys>()
  })

  it('joins the settings tabs of both halves into one function', () => {
    const tab = (id: string) => ({ id, label: id, content: null })
    const unit = withPages(
      { ...ui, settingsTabs: () => [tab('engine')] },
      { settingsTabs: () => [tab('scaffold')] }
    )
    expect(unit.settingsTabs?.({ can: () => true }).map(t => t.id)).toEqual(['engine', 'scaffold'])
  })

  it('hands back an empty route list when neither half has pages', () => {
    // `UiPlugin.routes` is required: the shell flat-maps it over every unit.
    const unit = withPages(ui, { settingsTabs: () => [] })
    expect(unit.routes).toEqual([])
  })

  it('refuses a page path declared twice', () => {
    expect(() =>
      withPages(
        { ...ui, routes: [{ path: '/orders', Component: Page }] },
        { routes: [{ path: '/orders', Component: Page }] }
      )
    ).toThrow(/the page \/orders is declared twice/)
  })

  it('refuses to compile an empty or misspelt assembly', () => {
    // @ts-expect-error — an assembly attaches at least one page slot
    expect(() => withPages(ui, {})).not.toThrow()
    // @ts-expect-error — `route` is not a slot
    expect(() => withPages(ui, { route: [] })).not.toThrow()
  })
})
