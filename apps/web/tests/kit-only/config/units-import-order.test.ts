// @vitest-isolate
// Mocks the plugin barrel, so this file needs its own module registry.
/**
 * The app joins its unit list once, when `units/server.ts` loads: nothing a plugin or a domain
 * imports reaches back for the app's assembly, so both barrels have evaluated by then. A module that
 * imports a plugin entry before the barrel would leave the barrel holding `undefined`; the join
 * fails at once, naming the list and the position (`UnitListError`), not in whichever registry
 * reads the list first.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ plugins: [] as unknown[] | undefined }))

vi.mock('@/plugins/server', () => ({
  SERVER_PLUGINS: [],
  get serverPlugins() {
    return state.plugins
  },
}))

afterEach(() => {
  state.plugins = []
  vi.resetModules()
})

describe('an undefined unit', () => {
  it('fails when the list is joined, naming the barrel and its position', async () => {
    state.plugins = [{ shared: { id: 'first', label: 'First' } }, undefined]
    await expect(import('@/units/server')).rejects.toThrow(
      /^serverPlugins \(src\/plugins\/server\.ts\)\[1\] is undefined\. .*import/
    )
  })

  it('names the whole barrel when the barrel itself is unset', async () => {
    state.plugins = undefined
    await expect(import('@/units/server')).rejects.toThrow(
      /^serverPlugins \(src\/plugins\/server\.ts\) is undefined\./
    )
  })

  it('joins the installed plugins and the app’s domains when every entry is defined', async () => {
    state.plugins = []
    const { serverUnits } = await import('@/units/server')
    const { APP_DOMAINS } = await import('@/app')
    // Typed as its entries: an app with no domains of its own types the list `never[]`.
    const domains: readonly { id: string }[] = APP_DOMAINS
    expect(serverUnits.map(u => u.id)).toEqual(domains.map(d => d.id))
  })
})
