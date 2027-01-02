// @vitest-isolate
// Drops the module registry, so each case enters the UI graph from a unit's UI entry first.
/**
 * A unit's UI entry imported before anything else of the app — a plugin's own test, a domain's
 * page test, the lazy chunk that opens first — must load: it imports the UI wiring, and nothing
 * the wiring loads may come back round to the unit lists while the entry is still evaluating.
 *
 * The entries are whatever the app has: every domain's `src/<id>/ui/index.ts` and every installed
 * plugin's `src/plugins/<id>/ui/index.ts`, found on disk, so a copy that deletes the examples (or
 * the vendored plugin) runs the same check over what it kept.
 */
import { describe, expect, it, vi } from 'vitest'

const ENTRIES = {
  ...import.meta.glob('../../src/*/ui/index.ts'),
  ...import.meta.glob('../../src/plugins/*/ui/index.ts'),
}

/** The unit a UI entry exports: the one value carrying its `shared` half. */
function unitOf(module: Record<string, unknown>): { shared: { id: string } } {
  const unit = Object.values(module).find(
    (v): v is { shared: { id: string } } =>
      typeof v === 'object' && v !== null && 'shared' in v && typeof v.shared === 'object'
  )
  if (!unit) throw new Error('a UI entry exports no unit (`defineDomainUi` / a UI plugin)')
  return unit
}

describe('a unit’s UI entry imported first', () => {
  const cases = Object.entries(ENTRIES).map(([file, load]) => [file, load] as const)

  it.skipIf(cases.length > 0)('(the app lists no unit with a UI)', () => {})

  it.each(cases)('%s loads, and so do the lists that name it', async (_, load) => {
    vi.resetModules()
    const entry = unitOf((await load()) as Record<string, unknown>)
    const { uiUnits } = await import('@/units/ui')
    expect(uiUnits.map(u => u.id)).toContain(entry.shared.id)
  })
})
