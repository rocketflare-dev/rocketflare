/**
 * The app's own mount given as a loader (docs/CONCEPTS.md §10, "Worker startup"): the example-feature
 * plugin's routes reach the app through `() => import('./api/routes')`, so nothing of its router is
 * in the app's route table until its first request. Its route tests (`plugins/example-feature/
 * tests/api/routes/`) drive it through the real app, loaded that way. How a loader answers against
 * an eager mount is kit-core's `tests/config/lazy-router.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import { createApp } from '@/api/index'
import { kit } from '@/kit'

describe('the app’s lazy mount', () => {
  it('registers the example-feature plugin through a loader, one handler on its prefix', () => {
    const unit = kit.units.find(u => u.id === 'example-feature')
    const mount = unit?.mounts?.find(([prefix]) => prefix === '/api/example-feature')
    if (!mount) return // an app that removed the plugin
    expect(typeof mount[1]).toBe('function')
    const routes = createApp(kit.units).routes.filter(r =>
      r.path.startsWith('/api/example-feature')
    )
    // Auth, the unit's stamp and door, the feature gate, then the loader's one handler.
    expect(routes.map(r => `${r.method} ${r.path}`)).toEqual(
      Array(5).fill('ALL /api/example-feature/*')
    )
  })
})
