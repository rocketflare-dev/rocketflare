// @vitest-isolate
// Mocks the plugin barrel, so this file needs its own module registry.
/**
 * The import-order failure the unit lists used to have: a module that imports a plugin entry before
 * the barrel leaves the barrel holding `undefined`, and every registry that read the list at import
 * crashed with "Cannot read properties of undefined (reading 'shared')". Two halves:
 *
 * - no module on the job, cron or email path — the kit's, the app's host and its registries — nor
 *   on the grants, features, Home and upload-target path reads a unit list when it is imported:
 *   they are imported here while reading the list throws;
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

describe('the dispatch path', () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('@/api/scheduled'),
        import('@/api/queues/jobs'),
        import('@/api/email'),
        import('@/api/kit-unit'),
        import('@/api/services/ai/kit-unit'),
        import('@/api/services/agents/kit-unit'),
        import('@/api/services/mcp/kit-unit'),
        import('@/platform/cloudflare/queue'),
        import('@/platform/cloudflare/scheduled'),
        import('@/platform/cloudflare/email'),
        import('@/host'),
      ])
    ).resolves.toHaveLength(11)
  })
})

describe('the grants, features, Home and upload-target path', () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('@/permissions/abilities'),
        import('@/permissions/features'),
        import('@/api/middleware/units'),
        import('@/api/middleware/auth'),
        import('@/api/services/domain-grants'),
        import('@/api/services/domain-settings'),
        import('@/api/services/domain-grant-admin'),
        import('@/api/services/features'),
        import('@/api/services/member-ability'),
        import('@/api/services/home'),
        import('@/api/services/ai/home-sections'),
        import('@/api/services/ai/upload-target'),
        import('@/api/services/uploads/targets'),
        import('@/api/services/uploads/service'),
        import('@/api/services/mcp/caller'),
        import('@/api/routes/home'),
        import('@/api/routes/domain-grants'),
      ])
    ).resolves.toHaveLength(17)
  })
})

describe('an undefined unit', () => {
  it('fails where the list is read, naming the barrel and its position', async () => {
    const { serverUnits } = await import('@/units/server')
    const { UnitListError } = await import('@/api/units')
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

  it('stops a cron tick before any task runs', async () => {
    const { dispatchScheduled } = await import('@/api/scheduled')
    const { host } = await import('@/host')
    state.plugins = [undefined]
    const inv = {
      env: {},
      config: {},
      platform: {},
      openDatabase: () => {
        throw new Error('no task may run')
      },
      waitUntil: () => {},
      closeWhenSettled: async () => {},
    }
    await expect(dispatchScheduled(host, inv as never, '0 4 * * *')).rejects.toThrow(
      /serverPlugins \(src\/plugins\/server\.ts\)\[0\] is undefined/
    )
  })
})
