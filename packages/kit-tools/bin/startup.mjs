#!/usr/bin/env node
/**
 * `pnpm startup [-n N] [--registry new|legacy]` and `pnpm startup --cloud [-n 8] [--registry …]`:
 * what the Worker built in `apps/web/dist/api` costs at startup (CONCEPTS §10, "Worker startup").
 * Local: `wrangler check startup` on the artefact, N times (default 5), totals and the sampled time
 * by unit — a diagnosis. `--cloud`: N uploads (default 8) to a throwaway Worker on the configured
 * account, the median and the maximum of Cloudflare's "Worker Startup Time", and the Worker
 * deleted afterwards. Never in the gate. Build first (`pnpm build`). The work is
 * `src/deploy/startup-probe.mjs`.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  describeLocal,
  parseStartupArgs,
  runCloudProbe,
  runLocalProbe,
} from '../src/deploy/startup-probe.mjs'
import { readWorkerReport } from '../src/deploy/worker-bundle.mjs'
import { isEntry } from '../src/repository/repo-paths.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const WEB = path.join(REPO, 'apps/web')
const API = path.join(WEB, 'dist/api')

const USAGE = `usage: pnpm startup [-n N] [--registry new|legacy]          local profiles (default 5 runs)
       pnpm startup --cloud [-n N] [--registry new|legacy]  uploads to a throwaway Worker (default 8)`

if (isEntry(import.meta.url)) {
  const args = parseStartupArgs(process.argv.slice(2))
  if (args.help || args.error) {
    if (args.error) console.error(`✖ ${args.error}`)
    console.log(USAGE)
    process.exit(args.error ? 2 : 0)
  }
  if (!existsSync(path.join(API, 'wrangler.json'))) {
    console.error(`✖ ${API} has no build — run pnpm build first`)
    process.exit(1)
  }
  const fresh = readWorkerReport(API)
  if (fresh.problem) console.log(`⚠ ${fresh.problem}; units will read as unmapped`)
  if (args.cloud) {
    const r = await runCloudProbe({
      apiDir: API,
      webDir: WEB,
      runs: args.runs,
      registry: args.registry,
    })
    if (r.samples.length > 0) {
      console.log(
        `Worker Startup Time over ${r.samples.length} upload(s): median ${r.median} ms, max ${r.max} ms (limit 1000 ms)${r.failures ? `; ${r.failures} upload(s) failed the limit` : ''}`
      )
    } else if (r.failures) console.log(`every upload failed the startup limit (${r.failures})`)
    process.exit(r.aborted || !r.deleted || r.interrupted ? 1 : 0)
  }
  console.log(
    `profiling dist/api locally ${args.runs}× (wrangler check startup, registry: ${args.registry})`
  )
  const { profiles, failed } = await runLocalProbe({
    apiDir: API,
    webDir: WEB,
    runs: args.runs,
    registry: args.registry,
  })
  if (failed) {
    console.error(`✖ wrangler check startup failed:\n  ${failed.join('\n  ')}`)
    process.exit(1)
  }
  for (const l of describeLocal(profiles)) console.log(l)
}
