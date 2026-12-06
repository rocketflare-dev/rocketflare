#!/usr/bin/env node
// Boots the dev stack behind a Cloudflare tunnel (see `pnpm dev:tunnel`).
//
// cfld brings up a named tunnel to the dev port and runs THIS script as its managed child with the
// public HTTPS URL in our environment as PUBLIC_URL. Two things need that URL:
//
//   1. Vite (vite.config.ts) reads PUBLIC_URL itself: allowedHosts + HMR over the tunnel's wss.
//      Inheriting the environment is enough.
//   2. The Worker, running inside Vite, takes APP_URL (OAuth redirect URIs, magic-link URLs, the
//      CSRF/CORS allowlist) from .dev.vars, which no flag overrides. So this script writes
//      `.dev.vars.tunnel` with APP_URL set to the tunnel and runs `pnpm dev`'s supervisor with
//      CLOUDFLARE_ENV=tunnel, which makes the Worker read that file (src/dev/tunnel-dev.mjs).
//
// Neither .dev.vars nor the tomls are touched; a plain `pnpm dev` still uses its own APP_URL.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TUNNEL_DEV_VARS, tunnelDevEnv, tunnelDevVarsText } from '../src/dev/tunnel-dev.mjs'

const BIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const WEB_DIR = path.resolve(BIN_DIR, '../../../apps/web')

const publicUrl = process.env.PUBLIC_URL
if (!publicUrl) {
  console.error(
    '[tunnel-dev] PUBLIC_URL is not set — run this via `pnpm dev:tunnel` (cfld injects it), not directly.'
  )
  process.exit(1)
}

const devVars = path.join(WEB_DIR, '.dev.vars')
const tunnelVars = path.join(WEB_DIR, TUNNEL_DEV_VARS)
const text = existsSync(devVars) ? readFileSync(devVars, 'utf8') : ''
writeFileSync(tunnelVars, tunnelDevVarsText(text, publicUrl), { mode: 0o600 })
console.log(`[tunnel-dev] APP_URL → ${new URL(publicUrl).origin} (apps/web/${TUNNEL_DEV_VARS})`)

const child = spawn(process.execPath, [path.join(BIN_DIR, 'dev-server.mjs'), '--start'], {
  stdio: 'inherit',
  cwd: WEB_DIR,
  env: { ...process.env, ...tunnelDevEnv() },
})

let exiting = false
function shutdown(code, signal) {
  if (exiting) return
  exiting = true
  rmSync(tunnelVars, { force: true })
  if (child.exitCode === null) child.kill(signal ?? 'SIGTERM')
  // cfld owns the process tree and stops it on Ctrl-C; mirror the child's exit.
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 0)
}
child.on('exit', (code, signal) => shutdown(code, signal))
child.on('error', err => {
  console.error(`[tunnel-dev] failed to start: ${err.message}`)
  shutdown(1)
})
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => shutdown(0, sig))
