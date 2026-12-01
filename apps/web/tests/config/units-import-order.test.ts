// @vitest-isolate
// Mocks the plugin barrel, so this file needs its own module registry.
/**
 * The import-order failure the unit lists used to have: a module that imports a plugin entry before
 * the barrel leaves the barrel holding `undefined`, and every registry that read the list at import
 * crashed with "Cannot read properties of undefined (reading 'shared')". Two halves:
 *
 * - no module on the job, cron or email path — the kit's, the app's host and its registries — nor
 *   on the grants, features, Home and upload-target path, nor on the hooks and event-subscriber
 *   path, reads a unit list when it is imported: they are imported here while reading the list
 *   throws;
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
        import('@/kit'),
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

describe('the hooks and event-subscriber path', () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('@/api/services/events/subscribers'),
        import('@/api/services/events/emit'),
        import('@/api/queues/handlers/event-deliver'),
        import('@/api/queues/handlers/tenant-purge'),
        import('@/api/services/unit-hooks'),
        import('@/api/utils/db/tenant-helpers'),
        import('@/api/services/admin'),
        import('@/api/services/admin-console'),
        import('@/api/services/members'),
        import('@/api/services/idp-tenancy'),
        import('@/api/services/auth'),
        import('@/api/services/tenant-admin'),
        import('@/api/services/agents/triggers'),
        import('@/api/auth/oauth-sign-in'),
        import('@/api/auth/magic-link-sign-in'),
        import('@/api/auth/dev-login'),
        import('@/api/routes/admin'),
        import('@/api/routes/members'),
        import('@/api/routes/tenants'),
        import('@/api/routes/identity-events'),
      ])
    ).resolves.toHaveLength(20)
  })
})

describe('the app and the readers that take the list', () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('@/api/index'),
        import('@/api/utils/routes/api-prefixes'),
        import('@/api/middleware/public-sites'),
        import('@/api/services/prompts'),
        import('@/api/services/budgets'),
        import('@/api/services/ai/prompt-admin'),
        import('@/api/services/ai/agent-models'),
        import('@/api/services/ai/tools'),
        import('@/api/services/ai/tools/egress'),
        import('@/api/services/ai/chat-turn'),
        import('@/api/services/ai/contextualize'),
        import('@/api/services/ai/ingest'),
        import('@/api/services/ai/documents'),
        import('@/api/services/agents/autonomy-limits'),
        import('@/api/services/agents/inventory'),
        import('@/api/services/agents/runtime'),
        import('@/api/services/agents/replay'),
        import('@/api/services/agents/runs'),
        import('@/api/services/knowledge/registry'),
        import('@/api/services/knowledge/extract'),
        import('@/api/services/knowledge/facts-read'),
        import('@/api/services/knowledge/review'),
        import('@/api/services/knowledge/lookup'),
        import('@/api/services/mcp/tools'),
        import('@/api/services/mcp/admin'),
        import('@/api/workflows/agent-run-body'),
        import('@/plugins/api'),
        import('@/plugins/api/knowledge'),
        import('@/plugins/api/chat'),
        import('@/plugins/api/http'),
        import('@/units/app-units'),
      ])
    ).resolves.toHaveLength(31)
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
    const { kit } = await import('@/kit')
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
    await expect(dispatchScheduled(kit, inv as never, '0 4 * * *')).rejects.toThrow(
      /serverPlugins \(src\/plugins\/server\.ts\)\[0\] is undefined/
    )
  })
})
