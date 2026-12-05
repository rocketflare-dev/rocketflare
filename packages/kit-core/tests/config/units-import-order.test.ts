// @vitest-isolate
// Mocks the plugin barrel, so this file needs its own module registry.
/**
 * The import-order failure the unit lists used to have: a module that imports a plugin entry before
 * the barrel leaves the barrel holding `undefined`, and every registry that read the list at import
 * crashed with "Cannot read properties of undefined (reading 'shared')". No kit module on the job,
 * cron or email path, nor on the grants, features, Home and upload-target path, nor on the hooks
 * and event-subscriber path, nor any reader that takes the list, reads a unit list when it is
 * imported: they are imported here while reading the list throws, and a cron tick over a list with
 * an `undefined` entry stops before any task runs. The app's own modules, and where an undefined
 * unit fails, are the app's test (`apps/web/tests/config/units-import-order.test.ts`).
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
        import('../../src/jobs/internal/scheduled'),
        import('../../src/jobs/internal/consumer'),
        import('../../src/email/internal/inbound'),
        import('../../src/unit'),
        import('@rocketflare/kit-ai/unit'),
        import('@rocketflare/kit-agents/unit'),
        import('@rocketflare/kit-mcp/unit'),
        import('@rocketflare/kit-platform-cloudflare/queue'),
        import('@rocketflare/kit-platform-cloudflare/scheduled'),
        import('@rocketflare/kit-platform-cloudflare/email'),
        // The app's kit, which every list read goes through.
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
        import('../../src/permissions/internal/abilities'),
        import('../../src/features/internal/resolve'),
        import('../../src/http/middleware/units'),
        import('../../src/http/middleware/auth'),
        import('../../src/org/internal/domain-grants'),
        import('../../src/org/internal/domain-settings'),
        import('../../src/org/domain-grant-admin'),
        import('../../src/features/internal/features'),
        import('../../src/permissions/internal/member-ability'),
        import('../../src/home/home'),
        import('@rocketflare/kit-ai/chat/internal/home-sections'),
        import('@rocketflare/kit-ai/knowledge/documents/internal/upload-target'),
        import('../../src/files/upload-targets'),
        import('../../src/files/uploads'),
        import('@rocketflare/kit-mcp/internal/caller'),
      ])
    ).resolves.toHaveLength(15)
  })
})

describe('the hooks and event-subscriber path', () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('../../src/events/internal/subscribers'),
        import('../../src/events/internal/emit'),
        import('../../src/events/event-deliver'),
        import('../../src/org/tenant-purge'),
        import('../../src/units/unit-hooks'),
        import('../../src/org/internal/tenant-creation'),
        import('../../src/admin/internal/admin'),
        import('../../src/admin/admin-console'),
        import('../../src/org/members'),
        import('../../src/identity/idp/internal/idp-tenancy'),
        import('../../src/identity/admission'),
        import('../../src/org/tenant-admin'),
        import('@rocketflare/kit-agents/runs/triggers'),
        import('../../src/identity/sign-in/oauth-sign-in'),
        import('../../src/identity/sign-in/magic-link-sign-in'),
        import('../../src/identity/sign-in/dev-login'),
        import('../../src/identity/idp/identity-events-router'),
      ])
    ).resolves.toHaveLength(17)
  })
})

describe('the app and the readers that take the list', () => {
  it('reads no unit list at import', async () => {
    state.readAtImport = true
    await expect(
      Promise.all([
        import('../../src/http/api-prefixes'),
        import('../../src/http/middleware/public-sites'),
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
        import('@rocketflare/kit-ai/knowledge/facts/internal/facts-read'),
        import('@rocketflare/kit-ai/knowledge/facts/internal/review'),
        import('@rocketflare/kit-ai/knowledge/facts/internal/lookup'),
        import('@rocketflare/kit-mcp/internal/tools'),
        import('@rocketflare/kit-mcp/admin'),
        import('@rocketflare/kit-agents/runtime/internal/agent-run-body'),
        import('@rocketflare/kit-sdk/knowledge'),
        import('@rocketflare/kit-sdk/chat'),
        import('@rocketflare/kit-sdk/http'),
      ])
    ).resolves.toHaveLength(28)
  })
})

describe('an undefined unit', () => {
  it('stops a cron tick before any task runs', async () => {
    const { dispatchScheduled } = await import('../../src/jobs/internal/scheduled')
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
