/**
 * The unit tests of the evals — the eval kit's own (`packages/kit-evals/tests/evals/`: scorers,
 * transcripts, corpora) and the app's (`tests/`: its datasets, its compare script) — which need no
 * model and no database, so they run in `pnpm test` and the gate like any other package's. The
 * suites themselves (`suites/**`) never do; that is `vitest.config.ts`, behind `pnpm eval`.
 * kit-evals' are collected when kit-tools' `gate/test-tiers` says so: always in the kit, in an app
 * only when a run asks for them (`pnpm test --kit kit-evals`, or `TEST_KIT_PACKAGES`).
 */
import path from 'node:path'
import { runReport } from '@rocketflare/kit-tools/gate/run-report'
import { packageTestDirs } from '@rocketflare/kit-tools/gate/test-tiers'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { defineConfig } from 'vitest/config'

const web = path.resolve(import.meta.dirname, '../web')

export default defineConfig({
  plugins: [runReport()],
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
    // An app that owns no eval tests has none here: that is a pass.
    passWithNoTests: true,
    include: [
      'tests/**/*.test.ts',
      ...packageTestDirs(path.resolve(import.meta.dirname, '../..'), 'evals').map(
        dir => `${path.relative(import.meta.dirname, dir)}/**/*.test.ts`
      ),
    ],
  },
})
