// @vitest-isolate
// Drops the module registry, so each case enters the UI graph from a unit's UI entry first.
/**
 * A unit's UI entry imported before anything else of the app — a plugin's own test, a domain's
 * page test, the lazy chunk that opens first — must load: it imports the UI wiring, and nothing
 * the wiring loads may come back round to the unit lists while the entry is still evaluating.
 */
import { describe, expect, it, vi } from 'vitest'

describe('a unit’s UI entry imported first', () => {
  it.each([
    ['a domain’s', () => import('@/example-hr/ui').then(m => m.exampleHrUi)],
    ['the other domain’s', () => import('@/example-sales/ui').then(m => m.exampleSalesUi)],
    ['a plugin’s', () => import('@/plugins/example-feature/ui').then(m => m.exampleFeatureUi)],
  ])('%s entry loads, and so do the lists that name it', async (_, load) => {
    vi.resetModules()
    const entry = await load()
    expect(entry.shared.id).toMatch(/^example-/)
    const { uiUnits } = await import('@/units/ui')
    expect(uiUnits.map(u => u.id)).toContain(entry.shared.id)
  })
})
