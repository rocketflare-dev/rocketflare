import path from 'node:path'
import { packageTestDirs } from '@rocketflare/kit-tools/gate/test-tiers'
import { defineConfig } from 'vitest/config'

/**
 * The CLI's tests: the app's own (`tests/`) and kit-cli's, which live in the package they test
 * (`packages/kit-cli/tests/cli/`) and run here, where the app's CLI is their host. kit-cli's are
 * collected when kit-tools' `gate/test-tiers` says so: always in the kit, in an app only when it
 * patched or ejected kit-cli (or names it in `TEST_SEALED_PACKAGES`).
 */
export default defineConfig({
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
    watch: false,
  },
})
