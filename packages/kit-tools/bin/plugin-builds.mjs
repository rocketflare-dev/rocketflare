#!/usr/bin/env node
/**
 * The build steps installed plugins declare (`dev.processes[].build` in each manifest,
 * packages/kit-tools/src/plugins/plugin-dev.mjs), run in plugin order at the end of `build:ui` — after the admin
 * bundle and its check, so a plugin's own bundle (the sites plugin's public-site assets, written
 * into `dist/ui/site-assets`) lands beside it. `pnpm build`, `pnpm gate`'s build step and
 * `pnpm run deploy` all run `build:ui`, so none of them can ship without these. A failing step
 * fails the build. With no plugin declaring one, this prints nothing.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { devProcesses, readPluginDevs } from '../src/plugins/plugin-dev.mjs'

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web')

for (const step of devProcesses(readPluginDevs({ webDir: WEB_DIR }), 'build')) {
  console.log(`▸ plugin ${step.id}: ${step.name} — ${[step.bin, ...step.args].join(' ')}`)
  const r = spawnSync(path.join(WEB_DIR, 'node_modules/.bin', step.bin), step.args, {
    cwd: WEB_DIR,
    stdio: 'inherit',
  })
  if (r.status !== 0) {
    console.error(
      `✖ plugin ${step.id}: the ${step.name} build failed (exit ${r.status ?? r.signal})`
    )
    process.exit(r.status || 1)
  }
}
