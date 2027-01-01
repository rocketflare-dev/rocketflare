import path from 'node:path'
import {
  BASE_HOOK_TIMEOUT_MS,
  BASE_TEST_TIMEOUT_MS,
  latencyFactor,
} from '@rocketflare/kit-testkit/setup/latency'
import { runReport } from '@rocketflare/kit-tools/gate/run-report'
import { packageTestDirs } from '@rocketflare/kit-tools/gate/test-tiers'
import { defineConfig } from 'vitest/config'

const LATENCY_FACTOR = latencyFactor(process.env)

/**
 * The CLI's tests: the app's own (`tests/`) and an installed plugin package's `tests/cli/` when
 * kit-tools' `gate/test-tiers` collects it. kit-cli's own run over the test kit's fixture app
 * (`pkg-cli`), never here.
 */
export default defineConfig({
  plugins: [runReport()],
  test: {
    environment: 'node',
    include: [
      'tests/**/*.test.ts',
      'src/**/*.test.ts',
      ...packageTestDirs(path.resolve(import.meta.dirname, '../..'), 'cli').map(
        dir => `${path.relative(import.meta.dirname, dir)}/**/*.test.ts`
      ),
    ],
    // An app that removed the examples and owns no package has no tests here: that is a pass.
    passWithNoTests: true,
    // The kit's base limits, as the web app's: a test that starts the entry under tsx pays a cold
    // transform on a fresh checkout, which vitest's 5 s default does not cover.
    testTimeout: BASE_TEST_TIMEOUT_MS * LATENCY_FACTOR,
    hookTimeout: BASE_HOOK_TIMEOUT_MS * LATENCY_FACTOR,
    watch: false,
  },
})
