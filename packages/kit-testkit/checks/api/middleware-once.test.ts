// @vitest-isolate
/**
 * Every middleware the app registers runs ONCE for a request, a kit check. Hono's `/x/*` also
 * matches `/x`, so registering one middleware on both `/x` and `/x/*` runs it twice for a request
 * to the mount's own path (a list route, the most common call): auth resolved the session twice,
 * and its touch writes and the unit door and feature gate ran twice with it. Asked of the router
 * for every path the app registers a middleware under, the path itself and one segment beneath it;
 * the paths are read from the app (`testApp().app()`), and held to include every prefix its units
 * mount (no fixed count: an app that removed optional units has fewer).
 *
 * Isolated (`@vitest-isolate`): the app is imported fresh for this file, so its routes are built
 * over the units the app composes, never over a fixture another file spliced in first.
 *
 * A kit choice: the app's own `api/index.ts` decides its mounts, and a doubled middleware costs
 * work, not isolation. It fails in the kit and warns in an app (`⚠ [kit-check] middleware-once`).
 */

import type { AppEnv } from '@rocketflare/kit-core/http/types'
import type { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { testHost } from '../../src/fixtures/entry-points'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { testApp } from '../../src/fixtures/test-app'

describe('the app’s middleware, per request', () => {
  it('runs each middleware at most once on every mount’s own path and beneath it', async () => {
    // The app the Worker serves, built over the units composed at its import.
    const app = (await testApp().app()) as Hono<AppEnv>
    const bases = new Set<string>()
    for (const route of app.routes) {
      if (route.method !== 'ALL' || !route.path.endsWith('/*')) continue
      const base = route.path.slice(0, -2)
      if (base && !base.includes(':')) bases.add(base)
    }
    // The scan sees every mount: `/api` (the body limit) and each prefix a composed unit mounts,
    // its outside mounts included, however few an app keeps.
    const mounted = testHost.units.flatMap(u => {
      const unit = u as {
        readonly mounts?: readonly (readonly [string, unknown])[]
        readonly outsideMounts?: readonly { readonly path: string }[]
      }
      return [
        ...(unit.mounts ?? []).map(([prefix]) => prefix),
        ...(unit.outsideMounts ?? []).map(m => m.path),
      ]
    })
    expect([...bases]).toEqual(expect.arrayContaining(['/api', ...mounted]))
    const twice: string[] = []
    for (const base of bases) {
      for (const path of [base, `${base}/x`]) {
        for (const method of ['GET', 'POST']) {
          const [matched] = app.router.match(method, path)
          const seen = new Set<unknown>()
          for (const [entry] of matched as [[unknown, unknown], unknown][]) {
            const handler = entry[0]
            if (seen.has(handler)) twice.push(`${method} ${path}: a middleware runs twice`)
            seen.add(handler)
          }
        }
      }
    }
    expect(kitChoice('middleware-once', twice)).toEqual([])
  })
})
