/**
 * Per-FILE setup and teardown for the api projects. Setup: the network guard
 * (`./network-guard.ts`). Teardown (`packages/kit-testkit/src/setup/setup.ts` is the per-RUN one): end every
 * pooled script handle so a fork's connection count does not climb file after file
 * (`53300 too many clients` is what that looks like). Handles are rebuilt on demand.
 *
 * The client is imported INSIDE the hook, not at the top: a setup file shares the test file's
 * module registry, so a static import here would evaluate `@/db/client` — and through the schema,
 * `@rocketflare/shared/ai/agents` and the plugin barrels — before the test file's `vi.mock` calls
 * exist, and a mocked barrel (`packages/kit-testkit/src/internal/fixture-events.ts`) would never be read.
 */
import { afterAll, beforeAll, vi } from 'vitest'
import { preloadTestApp } from '../fixtures/test-app'
import { installNetworkGuard } from './network-guard'

// No api test reaches the internet: a non-local request fails at once, naming its URL.
installNetworkGuard()

// The app the test kit drives, handed in by `tests/test-app.ts`: loaded after the file's mocks.
beforeAll(preloadTestApp)

// Requests share the file's connections, as they share Hyperdrive's in production.
beforeAll(async () => {
  const { lendClientsForTests } = await import('@rocketflare/kit-core/db/internal/lent-clients')
  lendClientsForTests(true)
})

afterAll(async () => {
  // `api` shares a module registry, and Vitest undoes spies after each file but not stubs.
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  // A file's fake chat or decisions client must not answer the next file's calls.
  // (A file that mocks the module whole may not carry the setter.)
  const resolve = await import('@rocketflare/kit-ai/models/internal/resolve')
  if (typeof resolve.overrideResolveChatForTests === 'function') {
    resolve.overrideResolveChatForTests(null)
  }
  if (typeof resolve.overrideResolveDecisionsForTests === 'function') {
    resolve.overrideResolveDecisionsForTests(null)
  }
  // Nor a file's fixture knowledge entity types be the next file's registry.
  const registry = await import('@rocketflare/kit-ai/knowledge/facts/internal/registry')
  if (typeof registry.overrideKnowledgeEntityTypesForTests === 'function') {
    registry.overrideKnowledgeEntityTypesForTests(null)
  }
  const { closeAllDatabases } = await import('@rocketflare/kit-core/db/client')
  await closeAllDatabases()
})
