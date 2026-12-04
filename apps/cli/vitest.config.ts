import { defineConfig } from 'vitest/config'

/**
 * The CLI's tests: the app's own (`tests/`) and kit-cli's, which live in the package they test
 * (`packages/kit-cli/tests/cli/`) and run here, where the app's CLI is their host.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tests/**/*.test.ts',
      'src/**/*.test.ts',
      '../../packages/kit-cli/tests/cli/**/*.test.ts',
    ],
    watch: false,
  },
})
