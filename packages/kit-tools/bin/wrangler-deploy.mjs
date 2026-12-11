#!/usr/bin/env node
/**
 * `wrangler deploy <args>` that also reads the startup figure (CONCEPTS §10, "Worker startup"):
 * `apps/web/package.json`'s `deploy[:staging]` (so `pnpm provision`) and `.github/workflows/deploy.yml`
 * call it in place of `wrangler deploy`, from `apps/web`. Wrangler's output passes through as it
 * comes; afterwards `src/deploy/deploy-startup.mjs` prints one line on the figure (a warning when
 * recent uploads come near the limit, a note on a 10021 refusal). The exit code is wrangler's.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { deployWithStartup } from '../src/deploy/deploy-startup.mjs'
import { isEntry } from '../src/repository/repo-paths.mjs'

if (isEntry(import.meta.url)) {
  const cwd = process.cwd()
  const local = path.join(cwd, 'node_modules/.bin/wrangler')
  const wrangler = process.platform !== 'win32' && existsSync(local) ? local : 'wrangler'
  // Ctrl-C reaches wrangler through the terminal and a SIGTERM is passed on; either way this
  // process waits for wrangler to finish and leaves as it did.
  let child
  const wait = () => {}
  const forward = () => child?.kill('SIGTERM')
  process.on('SIGINT', wait)
  process.on('SIGTERM', forward)
  const { code, signal } = await deployWithStartup({
    args: process.argv.slice(2),
    cwd,
    wrangler,
    onSpawn: c => {
      child = c
    },
  })
  process.off('SIGINT', wait)
  process.off('SIGTERM', forward)
  if (signal) process.kill(process.pid, signal)
  else process.exit(code)
}
