// The test kit's fixture app: a snapshot of the kit's `apps/web/tests/config/setup.ts`. Do not edit: it is written from the kit's own file.
/**
 * Per-file setup for both `config` projects: the same network guard as the api projects
 * (`helpers/network-guard.ts`), so a config test that stubs `fetch` and misses a call fails at once
 * instead of reaching the internet.
 *
 * `config` shares a module registry, and Vitest restores spies after each file but not stubs:
 * undo a file's `vi.stubGlobal` / `vi.stubEnv` when it ends, so the next file starts clean.
 */

import { afterAll, beforeAll, vi } from 'vitest'
import { preloadTestApp } from '../../../../src/fixtures/test-app'
import { installNetworkGuard } from '../../../../src/setup/network-guard'

installNetworkGuard()

// The app the test kit drives (`tests/test-app.ts`), when a test kit module the file imported reads it.
beforeAll(preloadTestApp)

afterAll(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
