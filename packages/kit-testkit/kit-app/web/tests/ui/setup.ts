// The test kit's fixture app: a snapshot of the kit's `apps/web/tests/ui/setup.ts`. Do not edit: it is written from the kit's own file.

import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, expect, vi } from 'vitest'
import { preloadTestApp } from '../../../../src/fixtures/test-app'
import { BASE_ASYNC_UTIL_TIMEOUT_MS, latencyFactor } from '../../../../src/setup/latency'

// Not `import '@testing-library/jest-dom/vitest'`: that entry extends whichever `vitest` pnpm's
// hidden hoist resolves from jest-dom's directory — vitest 4 (apps/evals) as often as vitest 5
// (here), leaving every matcher undefined. Extending THIS package's `expect` cannot miss. The
// types follow the same rule in `jest-dom-vitest.d.ts`.
expect.extend(jestDomMatchers)

// `findBy…` and `waitFor` wait 5 s (times the latency factor), not Testing Library's 1 s: a lazy
// page's chunk can take longer than that on a busy machine.
configure({ asyncUtilTimeout: BASE_ASYNC_UTIL_TIMEOUT_MS * latencyFactor(process.env) })

// jsdom has no layout, so it does not implement scrolling; `ScrollToTop` scrolls on navigation.
window.scrollTo = () => {}

// The app the test kit drives (`tests/test-app.ts`), when a test kit module the file imported reads it.
beforeAll(preloadTestApp)

// The `ui` project shares one module registry per worker (vitest.config.ts), so the app's
// module-level state outlives a file: reset each singleton, or the next file sees this one's
// toasts, socket state and cached queries (`resetKitUiState` imports them inside the call, as
// `packages/kit-testkit/src/setup/api-setup.ts` explains: a static import here would load them
// before a test file's `vi.mock` exists).
afterEach(async () => {
  cleanup()
  // Nothing is mounted from here on: a lazy page that finishes loading now updates nothing, and
  // React would still warn that it was not in `act`.
  const react = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const acting = react.IS_REACT_ACT_ENVIRONMENT
  react.IS_REACT_ACT_ENVIRONMENT = false
  await (await import('./helpers/renderWithProviders')).settleTestQueryClients()
  localStorage.clear()
  sessionStorage.clear()
  await (await import('../../../../src/fixtures/ui')).resetKitUiState()
  react.IS_REACT_ACT_ENVIRONMENT = acting
})

// Vitest restores spies after every file even in a shared registry, but not `vi.stubGlobal` or `vi.stubEnv`. Undo
// a file's stubs when it ends, not after each test: a file may stub once in `beforeAll`.
afterAll(async () => {
  ;(await import('@rocketflare/kit-ui/navigation/navigation')).overrideHardNavigateForTests(null)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
