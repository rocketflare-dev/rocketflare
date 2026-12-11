#!/usr/bin/env node
/**
 * The Worker startup budget (CONCEPTS §10, "Worker startup"),
 * checked on what `vite build` just wrote to `dist/api`: `pnpm build` runs this straight after the
 * UI bundle check. A library on the never-at-startup list in the startup graph (the chunks
 * `worker.js` reaches by static imports) is named with its chain of importers, reported or failed
 * under `banMode: 'fail'` (`workerBuildReport()` in `vite.config.ts`), and each unit's code bytes
 * there are printed as information. The rules are `src/deploy/worker-bundle.mjs`; `pnpm startup`
 * measures the time itself, against Cloudflare's limit.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkWorkerBundle, describeWorkerBundle } from '../src/deploy/worker-bundle.mjs'
import { isEntry } from '../src/repository/repo-paths.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
/** `dist/api` of the app, or the folder named on the command line (a build written elsewhere). */
const DIST = process.argv[2] ? path.resolve(process.argv[2]) : path.join(REPO, 'apps/web/dist/api')

if (isEntry(import.meta.url)) {
  if (!existsSync(DIST)) {
    console.error(`✖ worker bundle: ${DIST} does not exist — run vite build first`)
    process.exit(1)
  }
  const started = Date.now()
  const { problems, warnings, measure } = checkWorkerBundle(DIST, { repoRoot: REPO })
  if (problems.length > 0) {
    console.error(
      `✖ worker bundle (Worker startup budget, CONCEPTS §10 "Worker startup"):\n  ${problems.join('\n  ')}`
    )
    process.exit(1)
  }
  const banned = measure.banned.length
  console.log(
    `✔ worker bundle: ${banned === 0 ? 'nothing banned at startup' : `${banned} banned at startup, reported only`} (${Date.now() - started} ms)`
  )
  for (const l of describeWorkerBundle(measure)) console.log(`  ${l}`)
  for (const w of warnings) console.log(`  ⚠ ${w}`)
}
