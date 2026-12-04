/**
 * The unit tests of the evals — the eval kit's own (`packages/kit-evals/tests/evals/`: scorers,
 * transcripts, corpora) and the app's (`tests/`: its datasets, its compare script) — which need no
 * model and no database, so they run in `pnpm test` and the gate like any other package's. The
 * suites themselves (`suites/**`) never do; that is `vitest.config.ts`, behind `pnpm eval`.
 */
import path from 'node:path'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { defineConfig } from 'vitest/config'

const web = path.resolve(import.meta.dirname, '../web')

export default defineConfig({
  resolve: {
    alias: {
      '@': path.join(web, 'src'),
      'cloudflare:workers': path.resolve(
        import.meta.dirname,
        '../..',
        kitFile('kit-platform-cloudflare/testing/internal/cloudflare-workers')
      ),
    },
  },
  test: {
    name: 'evals-unit',
    environment: 'node',
    include: ['tests/**/*.test.ts', '../../packages/kit-evals/tests/evals/**/*.test.ts'],
  },
})
