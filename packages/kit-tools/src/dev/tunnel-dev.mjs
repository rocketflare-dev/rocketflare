// The children `packages/kit-tools/bin/tunnel-dev.mjs` runs, kept pure so a test can read them.
//
// `--var` beats `.dev.vars`, so the public URL wins over its `APP_URL` line. The flag goes
// straight after the script name, with NO `--`: pnpm 10 forwards a `--` literally, and wrangler
// then reads `--var` as a positional argument and drops it, so the Worker would keep
// `.dev.vars`'s localhost URL and advertise it in every redirect and discovery document.

//
// Each installed plugin's `dev.processes` run beside them (`processes`, from
// `devProcesses(readPluginDevs(...), 'dev')` in packages/kit-tools/src/plugins/plugin-dev.mjs), through `pnpm exec`
// so the bin resolves from apps/web/node_modules/.bin, as dev-server.mjs launches it.

/**
 * `[command, args]` for the API, the UI and every plugin dev process, with the Worker's `APP_URL`
 * set to `publicUrl`.
 */
export function tunnelChildren(publicUrl, processes = []) {
  return [
    ['pnpm', ['dev:api', '--var', `APP_URL:${publicUrl}`]],
    ['pnpm', ['dev:ui']],
    ...processes.map(p => ['pnpm', ['exec', p.bin, ...p.args]]),
  ]
}
