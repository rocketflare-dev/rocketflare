import path from 'node:path'
import { packageTestDirs } from '@rocketflare/kit-tools/gate/test-tiers'
import { defineConfig } from 'vitest/config'

/**
 * The CLI's tests: the app's own (`tests/`) and an installed plugin package's `tests/cli/` when
 * kit-tools' `gate/test-tiers` collects it. kit-cli's own run over the test kit's fixture app
 * (`pkg-cli`), never here.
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
