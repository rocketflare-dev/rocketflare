/**
 * The vitest config `pnpm test` runs (`--config`, kit-tools' `gate/internal/test-plan.mjs`): the
 * app's own `apps/web/vitest.config.ts`, loaded as vitest loads it, with every kit check (the
 * always tier, `packages/kit-testkit/checks/<kind>`) its projects leave out put into the project of
 * its kind (`collectAlwaysTier`). The checks are the kit's to collect: an app that edited its
 * config before they existed (the `driver` project naming only the app's own driver folder) runs them all
 * the same, with a `⚠ [kit-check] always-tier` line naming the include to take. A project a check
 * needs that the config lacks fails the run. Run from `apps/web` (vitest's cwd there).
 */
import path from 'node:path'
import { runReport } from '@rocketflare/kit-tools/gate/run-report'
import { loadConfigFromFile } from 'vite'
import { collectAlwaysTier, type ProjectsConfig } from './isolation.ts'
import { SlowestFirst } from './slowest-first.ts'

const webRoot = process.cwd()
const APP_CONFIG = path.join(webRoot, 'vitest.config.ts')

const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, APP_CONFIG, webRoot)
if (!loaded) throw new Error(`pnpm test: no vitest config at ${APP_CONFIG}`)
const config = {
  ...loaded.config,
  root: loaded.config.root ?? webRoot,
  plugins: [...(loaded.config.plugins ?? []), runReport()],
  test: {
    ...loaded.config.test,
    sequence: { sequencer: SlowestFirst, ...loaded.config.test?.sequence },
  },
}
const { added } = collectAlwaysTier(config as ProjectsConfig, webRoot)

// Said once per run, however many projects load this file.
const SAID = Symbol.for('rocketflare.tests.alwaysTierSaid')
const said = globalThis as typeof globalThis & { [SAID]?: true }
const gained = Object.entries(added)
if (gained.length > 0 && !said[SAID]) {
  said[SAID] = true
  const count = gained.reduce((n, [, files]) => n + files.length, 0)
  console.warn(
    `⚠ [kit-check] always-tier: apps/web/vitest.config.ts leaves out ${count} kit check(s), ` +
      `collected anyway (${gained.map(([project, files]) => `${project}: ${files.map(f => path.basename(f)).join(', ')}`).join('; ')}). ` +
      "Take the kit's include for each: testDirs(import.meta.dirname, '<kind>') from " +
      '@rocketflare/kit-testkit/setup/isolation, as the kit’s own vitest.config.ts does.'
  )
}

export default config
