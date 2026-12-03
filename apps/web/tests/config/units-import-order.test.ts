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
        import('@rocketflare/kit-core/jobs/internal/scheduled'),
        import('@rocketflare/kit-core/jobs/internal/consumer'),
        import('@rocketflare/kit-core/email/internal/inbound'),
        import('@rocketflare/kit-core/unit'),
        import('@rocketflare/kit-ai/unit'),
        import('@rocketflare/kit-agents/unit'),
        import('@rocketflare/kit-mcp/unit'),
        import('@rocketflare/kit-platform-cloudflare/queue'),
        import('@rocketflare/kit-platform-cloudflare/scheduled'),
        import('@rocketflare/kit-platform-cloudflare/email'),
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
        import('@rocketflare/kit-core/permissions/internal/abilities'),
        import('@rocketflare/kit-core/features/internal/resolve'),
        import('@rocketflare/kit-core/http/middleware/units'),
        import('@rocketflare/kit-core/http/middleware/auth'),
        import('@rocketflare/kit-core/org/internal/domain-grants'),
        import('@rocketflare/kit-core/org/internal/domain-settings'),
        import('@rocketflare/kit-core/org/domain-grant-admin'),
        import('@rocketflare/kit-core/features/internal/features'),
        import('@rocketflare/kit-core/permissions/internal/member-ability'),
        import('@rocketflare/kit-core/home/home'),
        import('../../../../packages/kit-ai/src/chat/home-sections'),
        import('../../../../packages/kit-ai/src/knowledge/documents/upload-target'),
        import('@rocketflare/kit-core/files/upload-targets'),
        import('@rocketflare/kit-core/files/uploads'),
        import('../../../../packages/kit-mcp/src/caller'),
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
        import('@rocketflare/kit-core/events/internal/subscribers'),
        import('@rocketflare/kit-core/events/internal/emit'),
        import('../../../../packages/kit-core/src/events/event-deliver'),
        import('../../../../packages/kit-core/src/org/tenant-purge'),
        import('../../../../packages/kit-core/src/units/unit-hooks'),
        import('@rocketflare/kit-core/org/internal/tenant-creation'),
        import('@rocketflare/kit-core/admin/internal/admin'),
        import('@rocketflare/kit-core/admin/admin-console'),
        import('@rocketflare/kit-core/org/members'),
        import('@rocketflare/kit-core/identity/idp/internal/idp-tenancy'),
        import('@rocketflare/kit-core/identity/admission'),
        import('@rocketflare/kit-core/org/tenant-admin'),
        import('@rocketflare/kit-agents/runs/triggers'),
        import('@rocketflare/kit-core/identity/sign-in/oauth-sign-in'),
        import('@rocketflare/kit-core/identity/sign-in/magic-link-sign-in'),
        import('@rocketflare/kit-core/identity/sign-in/dev-login'),
        import('@/api/routes/admin'),
        import('@/api/routes/members'),
        import('@/api/routes/tenants'),
        import('@rocketflare/kit-core/identity/idp/identity-events-router'),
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
        import('@rocketflare/kit-core/http/api-prefixes'),
        import('@rocketflare/kit-core/http/middleware/public-sites'),
        import('@rocketflare/kit-ai/prompts/internal/registry'),
        import('@rocketflare/kit-agents/budgets/budgets'),
        import('@rocketflare/kit-ai/prompts/prompt-admin'),
        import('@rocketflare/kit-ai/models/agent-models'),
        import('@rocketflare/kit-ai/knowledge/tools'),
        import('@rocketflare/kit-ai/tool-loop/internal/egress'),
        import('@rocketflare/kit-ai/chat/chat-turn'),
        import('@rocketflare/kit-ai/knowledge/documents/internal/contextualize'),
        import('@rocketflare/kit-ai/knowledge/documents/ingest'),
        import('@rocketflare/kit-ai/knowledge/documents/documents'),
        import('@rocketflare/kit-agents/governance/autonomy-limits'),
        import('@rocketflare/kit-agents/governance/inventory'),
        import('@rocketflare/kit-agents/runtime/internal/runtime'),
        import('@rocketflare/kit-agents/runtime/internal/replay'),
        import('@rocketflare/kit-agents/runs/internal/runs'),
        import('@rocketflare/kit-ai/knowledge/facts/internal/registry'),
        import('@rocketflare/kit-ai/knowledge/facts/internal/extract'),
        import('../../../../packages/kit-ai/src/knowledge/facts/facts-read'),
        import('../../../../packages/kit-ai/src/knowledge/facts/review'),
        import('../../../../packages/kit-ai/src/knowledge/facts/lookup'),
        import('../../../../packages/kit-mcp/src/tools'),
        import('@rocketflare/kit-mcp/admin'),
        import('@rocketflare/kit-agents/runtime/internal/agent-run-body'),
        import('@/plugins/api'),
        import('@rocketflare/kit-sdk/knowledge'),
        import('@rocketflare/kit-sdk/chat'),
        import('@rocketflare/kit-sdk/http'),
        import('@/units/app-units'),
      ])
    ).resolves.toHaveLength(31)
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

  it('stops a cron tick before any task runs', async () => {
    const { dispatchScheduled } = await import('@rocketflare/kit-core/jobs/internal/scheduled')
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
