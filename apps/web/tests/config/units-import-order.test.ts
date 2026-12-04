// @vitest-isolate
// Mocks the plugin barrel, so this file needs its own module registry.
/**
 * The import-order failure the unit lists used to have: a module that imports a plugin entry before
 * the barrel leaves the barrel holding `undefined`, and every registry that read the list at import
 * crashed with "Cannot read properties of undefined (reading 'shared')". Two halves:
 *
 * - none of the app's own modules on the dispatch, grants, hooks and route paths (its kit, its
 *   routes, its unit lists, its plugin API) reads a unit list when it is imported: they are
 *   imported here while reading the list throws (the kit's modules are kit-core's test,
 *   `packages/kit-core/tests/config/units-import-order.test.ts`);
 * - a list with an `undefined` entry fails where the list is read, naming the list and the
 *   position (`UnitListError`), not in whichever registry reads it first.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  plugins: [] as unknown[] | undefined,
  readAtImport: false,
}))

vi.mock('@/plugins/server', () => ({
  SERVER_PLUGINS: [],
  get serverPlugins() {
    if (state.readAtImport) throw new Error('the plugin list was read at import')
    return state.plugins
  },
}))

afterEach(() => {
  state.readAtImport = false
  state.plugins = []
})

describe("the app's modules", () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('@/kit'),
        import('@/api/routes/home'),
        import('@/api/routes/domain-grants'),
        import('@/api/routes/admin'),
        import('@/api/routes/members'),
        import('@/api/routes/tenants'),
        import('@/api/index'),
        import('@/plugins/api'),
        import('@/units/app-units'),
      ])
    ).resolves.toHaveLength(9)
  })
})

describe('an undefined unit', () => {
  it('fails where the list is read, naming the barrel and its position', async () => {
    const { serverUnits } = await import('@/units/server')
    const { UnitListError } = await import('@rocketflare/kit-core/units/units')
    state.plugins = [{ shared: { id: 'first', label: 'First' } }, undefined]
    expect(() => [...serverUnits]).toThrow(UnitListError)
    expect(() => serverUnits.length).toThrow(
      /^serverPlugins \(src\/plugins\/server\.ts\)\[1\] is undefined\. .*import/
    )
  })

  it('names the whole barrel when the barrel itself is unset', async () => {
    const { serverUnits } = await import('@/units/server')
    state.plugins = undefined
    expect(() => serverUnits.map(u => u.id)).toThrow(
      /^serverPlugins \(src\/plugins\/server\.ts\) is undefined\./
    )
  })
})
