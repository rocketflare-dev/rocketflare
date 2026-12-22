#!/usr/bin/env node
/**
 * The local dev stack: ONE server, Vite on `DEV_PORT` (:3000) with the Worker running in workerd
 * inside it (`@cloudflare/vite-plugin`, `apps/web/vite.config.ts`), plus each installed plugin's
 * `dev.processes`, supervised here — children of ONE node process are a tree that can actually be
 * killed, and it lets us own the output. The port is `DEV_PORT` when set, in the shell or in
 * `.dev.vars` (`packages/kit-tools/src/setup/dev-ports.mjs`). Modes:
 *
 *   --start       (`pnpm dev`) preflight, then run the server: a spinner while it boots, then
 *                 one ready line with the URL, then only what matters (app logs, warnings,
 *                 errors). `DEV_VERBOSE=1` or `--verbose` prints every raw line instead; the
 *                 unfiltered server is still one command away (`pnpm web dev:vite`).
 *   --preflight   clear THIS repo's leftover dev processes, then refuse to start if something
 *                 else still holds the dev port — a loud failure beats two servers fighting over
 *                 it (Vite is `strictPort`).
 *   --stop        (`pnpm dev:stop`) kill the whole tree, supervisor FIRST, looping until quiet:
 *                 a supervisor that restarts children can respawn one between passes, and
 *                 `workerd` ignores SIGTERM often enough to need SIGKILL.
 *   --status      (`pnpm dev:status`) print what is running and who holds the ports; no signals.
 *
 * Ownership is deliberate: a process counts as ours only when its command line or its cwd is
 * inside THIS repository. Another checkout (or another app) on a dev port is reported, never
 * killed.
 * `ps`/`lsof` only — no pidfile to go stale, no dependency to install.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { devProcesses, readPluginDevs } from '../src/plugins/plugin-dev.mjs'
import { readDevVars } from '../src/setup/bootstrap-lib.mjs'
import { devAiNote, devWorkersAiMode } from '../src/setup/dev-ai.mjs'
import { devHost, devPort } from '../src/setup/dev-ports.mjs'
import { wranglerConfigPath } from '../src/setup/dev-worker.mjs'

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web')
const REPO_ROOT = path.resolve(WEB_DIR, '../..')
const DEV_PORT = devPort()
/** Loopback unless `DEV_HOST` opts in; on the network, the ready banner says so. */
const DEV_HOST = devHost()
const PORTS = [DEV_PORT.port]
/**
 * The dev stack's process names; anything else in the repo is left alone. Only `--start` matches:
 * a `--stop` / `--status` run must never be a target of another instance's sweep. `wrangler` and
 * `concurrently` stay on the list so a stack from the two-process days is still stopped.
 */
const DEV_COMMAND =
  /(dev-server\.mjs --start|concurrently|vite\/bin\/vite|wrangler\/bin\/wrangler|wrangler dev|workerd)/
const GRACE_MS = 3000
/** Passes over the tree: a restarting supervisor can respawn children between passes. */
const MAX_STOP_PASSES = 6

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (error) {
    // lsof exits 1 with no matches, or when one of several pids is gone (what it found is still
    // on stdout); ps never should, but silence is the right answer
    return typeof error?.stdout === 'string' ? error.stdout : ''
  }
}

/** Every process as `{ pid, ppid, command }`. */
function processTable() {
  return run('ps', ['-axo', 'pid=,ppid=,command='])
    .split('\n')
    .map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(m => m !== null)
    .map(m => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }))
}

/**
 * Working directories of several processes in ONE lsof call (a machine running other checkouts'
 * stacks has dozens of dev-looking processes; one lsof each cost seconds per `pnpm dev`). A pid
 * whose cwd cannot be read (another user, gone already) is absent.
 */
function cwdsOf(pids) {
  const cwds = new Map()
  if (pids.length === 0) return cwds
  let pid = 0
  for (const line of run('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')]).split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid) cwds.set(pid, line.slice(1))
  }
  return cwds
}

const inRepo = p => p.startsWith(`${REPO_ROOT}/`) || p === REPO_ROOT

/** pids listening on the dev ports, `{ port, pid }`. */
function portHolders() {
  const out = []
  for (const port of PORTS) {
    const pids = run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])
      .split('\n')
      .map(s => Number(s.trim()))
      .filter(Boolean)
    for (const pid of new Set(pids)) out.push({ port, pid })
  }
  return out
}

/** The pids we must never signal: this script and everything that started it. */
function selfAncestry(table) {
  const byPid = new Map(table.map(p => [p.pid, p]))
  const safe = new Set([process.pid])
  let cursor = byPid.get(process.pid)?.ppid
  while (cursor && cursor > 1 && !safe.has(cursor)) {
    safe.add(cursor)
    cursor = byPid.get(cursor)?.ppid
  }
  return safe
}

/**
 * This repo's dev processes: the stack commands whose command line or cwd is in the repo, plus
 * every descendant of those (the `sh -c … wrangler dev` wrapper, esbuild and workerd children
 * carry no repo path of their own).
 */
function ownDevProcesses(table, holders) {
  const safe = selfAncestry(table)
  const byPid = new Map(table.map(p => [p.pid, p]))
  const named = p => p.command.includes(`${REPO_ROOT}/`)
  // Dev commands, and port holders (inside the repo they count even if their command line looks
  // unfamiliar); the ones whose command names no repo path are judged by their cwd.
  const candidates = [
    ...table.filter(p => !safe.has(p.pid) && DEV_COMMAND.test(p.command)),
    ...holders.map(h => byPid.get(h.pid)).filter(p => p && !safe.has(p.pid)),
  ]
  const cwds = cwdsOf([...new Set(candidates.filter(p => !named(p)).map(p => p.pid))])
  const owned = new Map()
  for (const p of candidates) if (named(p) || inRepo(cwds.get(p.pid) ?? '')) owned.set(p.pid, p)
  // Descendants, breadth-first — children of an owned process are ours too.
  for (let added = true; added; ) {
    added = false
    for (const p of table) {
      if (!owned.has(p.pid) && owned.has(p.ppid) && !safe.has(p.pid)) {
        owned.set(p.pid, p)
        added = true
      }
    }
  }
  return [...owned.values()]
}

const alive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const short = (command, width = 90) =>
  (command.startsWith(REPO_ROOT) ? `…${command.slice(REPO_ROOT.length)}` : command).slice(0, width)

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** Parents before children, so `concurrently` cannot restart a child we already killed. */
function killOrder(procs) {
  const depth = p => {
    let d = 0
    let cursor = p
    const byPid = new Map(procs.map(x => [x.pid, x]))
    while (cursor && byPid.has(cursor.ppid) && d < 20) {
      cursor = byPid.get(cursor.ppid)
      d += 1
    }
    return d
  }
  return [...procs].sort((a, b) => depth(a) - depth(b))
}

async function stop({ quiet = false } = {}) {
  // Repeat until the repo is quiet: `concurrently` runs with `--restart-tries`, so between the
  // signal to it and its death it can respawn a child we already killed. One pass would leave
  // those orphans holding the ports — the exact flakiness this script exists to remove.
  let killed = 0
  for (let pass = 0; pass < MAX_STOP_PASSES; pass += 1) {
    const procs = killOrder(ownDevProcesses(processTable(), portHolders()))
    if (procs.length === 0) break
    // Polite once; anything still there on a later pass (workerd, respawned children) is killed.
    const signal = pass === 0 ? 'SIGTERM' : 'SIGKILL'
    for (const p of procs) {
      if (!quiet) console.log(`dev: ${signal} ${p.pid}  ${short(p.command)}`)
      try {
        process.kill(p.pid, signal)
      } catch {}
      killed += 1
    }
    const deadline = Date.now() + (pass === 0 ? GRACE_MS : 500)
    while (Date.now() < deadline && procs.some(p => alive(p.pid))) await sleep(150)
  }
  // Nothing was signalled: the pass that found nothing already is the answer.
  const left = killed === 0 ? [] : ownDevProcesses(processTable(), portHolders())
  if (left.length > 0) {
    console.error(`dev: ${left.length} process(es) would not die:`)
    for (const p of left) console.error(`  ${p.pid}  ${short(p.command)}`)
    process.exitCode = 1
    return
  }
  if (!quiet) console.log(killed === 0 ? 'dev: nothing of this repo was running' : 'dev: stopped')
}

function report() {
  const table = processTable()
  const holders = portHolders()
  const own = ownDevProcesses(table, holders)
  console.log(own.length === 0 ? 'dev: not running' : `dev: ${own.length} process(es) in this repo`)
  for (const p of own) console.log(`  ${p.pid}  ${short(p.command)}`)
  for (const port of PORTS) {
    const on = holders.filter(h => h.port === port)
    if (on.length === 0) {
      console.log(`  :${port} free`)
      continue
    }
    for (const { pid } of on) {
      const proc = table.find(p => p.pid === pid)
      const mine = own.some(p => p.pid === pid)
      console.log(`  :${port} ${mine ? 'ours' : 'FOREIGN'} ${pid}  ${short(proc?.command ?? '?')}`)
    }
  }
}

async function preflight() {
  await stop({ quiet: true })
  const table = processTable()
  const own = new Set(ownDevProcesses(table, portHolders()).map(p => p.pid))
  const foreign = portHolders().filter(h => !own.has(h.pid))
  if (foreign.length === 0) return
  console.error('dev: cannot start — another process is on a dev port:')
  for (const { port, pid } of foreign) {
    const proc = table.find(p => p.pid === pid)
    console.error(`  :${port} pid ${pid}  ${short(proc?.command ?? '?', 120)}`)
  }
  console.error('Stop it (or `kill <pid>`) and run `pnpm dev` again.')
  process.exit(1)
}

// ---- Run ---------------------------------------------------------------------------------------

const COLOR = {
  web: '\u001b[32m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  reset: '\u001b[0m',
}
const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
// Built, not a literal: a regex literal with the escape byte in it trips biome's control-char rule.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const stripAnsi = line => line.replace(ANSI, '')

/**
 * Startup chatter neither server needs to show twice: wrangler prints the whole bindings table on
 * boot AND again when the remote `AI` connection settles, repeats every request the app's own pino
 * logger already logged, and advertises the Local Explorer. A suppressed line also swallows the
 * blank and indented lines under it, so a multi-line block goes as one. Warnings and errors that
 * are not on this list are never filtered — and `DEV_VERBOSE=1` shows everything.
 */
const NOISE = [
  /^env\.\w+/,
  /^Binding\s+Resource\s+Mode/,
  /^Your Worker has access to the following bindings:/,
  /^Using secrets defined in \.dev\.vars/,
  /^⛅️? ?wrangler /,
  /^─+$/,
  /^⎔ /,
  /Your types might be out of date/,
  /^\[wrangler:info] (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) /,
  /^\[wrangler:info] Ready on /,
  // Vite's banner; its `Network:` lines stay when DEV_HOST put the server on the network.
  DEV_HOST.network
    ? /^\s*(VITE v|➜ {2}(?!Network: )|Local: {3})/
    : /^\s*(VITE v|➜ {2}|Local: {3}|Network: )/,
  /^\/\*! .* daisyUI/,
  /Scheduled Workers are not automatically triggered/,
  /^Wrangler detected this dev session/,
  /^The Local Explorer API is available/,
  /^Useful routes:/,
  /^If the routes above don't cover/,
  /^(GET|POST|curl) .*\/cdn-cgi\/local\/explorer/,
  /^\s*➜ {2}(press h|Debug:)/,
  /^Default inspector port .* not available/,
  // `pnpm dev:tunnel` selects `.dev.vars.tunnel` through CLOUDFLARE_ENV=tunnel, an environment the
  // tomls do not declare on purpose (packages/kit-tools/src/dev/tunnel-dev.mjs): wrangler says so.
  ...(process.env.CLOUDFLARE_ENV === 'tunnel'
    ? [
        /WARNING.*Processing wrangler[\w.]*\.toml configuration:/,
        /No environment found in configuration with name "tunnel"/,
      ]
    : []),
]

const READY = /Local:\s+(http:\/\/\S*?)\/?\s*$/
/** Vite's `Network:` lines, shown (never swallowed under the Local line) when DEV_HOST opened one. */
const NETWORK = DEV_HOST.network ? /^(➜ {2})?Network: / : /$^/

function createSpinner(enabled) {
  let frame = 0
  let label = ''
  let timer
  const paint = () => {
    process.stdout.write(
      `\r\u001b[K${COLOR.dim}${SPINNER[frame % SPINNER.length]} ${label}${COLOR.reset}`
    )
    frame += 1
  }
  return {
    set(next) {
      label = next
      if (!enabled) return
      if (!timer) timer = setInterval(paint, 80)
      paint()
    },
    clear() {
      if (timer) clearInterval(timer)
      timer = undefined
      if (enabled) process.stdout.write('\r\u001b[K')
    },
  }
}

/**
 * The Worker's local Hyperdrive binding, pointed at whichever port `pnpm dev:db:up` chose for
 * THIS checkout (packages/kit-tools/bin/dev-db.mjs writes it to .dev.vars). The toml's `localConnectionString`
 * is only the single-checkout default; without this a second checkout's Worker would talk to
 * the first checkout's database.
 */
function devVarsValues() {
  const file = path.join(WEB_DIR, '.dev.vars')
  return existsSync(file) ? readDevVars(readFileSync(file, 'utf8')) : {}
}
function databaseEnv() {
  const url = devVarsValues().DATABASE_URL
  return url ? { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: url } : {}
}

async function start({ verbose }) {
  await preflight()

  const startedAt = Date.now()
  const tty = process.stdout.isTTY === true && !verbose
  const spinner = createSpinner(tty)
  const state = { done: false }
  const children = new Map()
  let shuttingDown = false

  const phase = () => spinner.set('starting the app and its Worker…')
  const write = text => {
    spinner.clear()
    process.stdout.write(`${text}\n`)
    if (!state.done) phase()
  }
  /** Per-server: did we drop the previous line? Then its indented continuation goes too. */
  const dropping = {}
  const emit = (name, line) => {
    const raw = stripAnsi(line)
    const clean = raw.trim()
    if (!verbose) {
      if (clean === '') return // blank lines never carry information here, and end no block
      if (NOISE.some(r => r.test(clean))) {
        dropping[name] = true
        return
      }
      if (dropping[name] && /^\s/.test(raw) && !NETWORK.test(clean)) return
      dropping[name] = false
    }
    write(`${COLOR[name]}[${name}]${COLOR.reset} ${line}`)
  }

  const ready = () => {
    if (state.done) return
    state.done = true
    spinner.clear()
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1)
    process.stdout.write(
      `${COLOR.web}✔${COLOR.reset} dev ready in ${secs}s  ${COLOR.web}http://localhost:${DEV_PORT.port}${COLOR.reset}\n` +
        `${COLOR.dim}  the UI, the API and /ws on one port · stop with pnpm dev:stop${COLOR.reset}\n` +
        `${COLOR.dim}  vendor updates arrive at http://localhost:${DEV_PORT.port}/api/hooks/integrations/e/<id> (one per connection) and /a/<integration> (shared); list yours with pnpm cli integrations endpoints, and expose them to a vendor with pnpm dev:tunnel${COLOR.reset}\n` +
        (DEV_HOST.network
          ? `${COLOR.red}⚠ on the network (DEV_HOST=${DEV_HOST.host}): dev sign-in takes any email with no password, so anyone who reaches the addresses below signs in as anyone${COLOR.reset}\n`
          : '')
    )
  }

  /** Spawn one server, forwarding filtered output; restart it if it dies while we are running. */
  const launch = (name, bin, args) => {
    const child = spawn(path.join(WEB_DIR, 'node_modules/.bin', bin), args, {
      cwd: WEB_DIR,
      env: { ...process.env, FORCE_COLOR: '1', ...databaseEnv() },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.set(name, child)
    // Everything a server said before it was ready, kept so a crash can explain itself.
    const buffered = []
    const consume = stream => {
      let rest = ''
      stream.setEncoding('utf8')
      stream.on('data', chunk => {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop() ?? ''
        for (const line of lines) {
          const clean = stripAnsi(line).trim()
          if (!state.done) buffered.push(line)
          // Vite's Local line names the bound address (127.0.0.1); the banner names APP_URL's host.
          if (name === 'web' && READY.test(clean)) ready()
          emit(name, line)
        }
      })
    }
    consume(child.stdout)
    consume(child.stderr)

    child.on('exit', code => {
      children.delete(name)
      if (shuttingDown) return
      if (!state.done) {
        // Died during boot: the filter must not hide why.
        spinner.clear()
        process.stderr.write(
          `${COLOR.red}✖ ${name} exited during startup (code ${code})${COLOR.reset}\n`
        )
        for (const line of buffered.slice(-40)) process.stderr.write(`  ${line}\n`)
        void shutdown(1)
        return
      }
      write(`${COLOR.red}✖${COLOR.reset} ${name} exited (code ${code}) — restarting in 2s`)
      setTimeout(() => {
        if (!shuttingDown) launch(name, bin, args)
      }, 2000)
    })
  }

  /**
   * Ctrl-C (SIGINT), `pnpm dev:stop` (SIGTERM) and a child that died during boot all land here:
   * signal the children, then sweep the repo so nothing Vite spawned (workerd, esbuild) is
   * left holding a port. The sweep cannot touch another terminal's `--stop`, and re-entry is
   * ignored so a second Ctrl-C does not race the first.
   */
  const shutdown = async code => {
    if (shuttingDown) return
    shuttingDown = true
    spinner.clear()
    for (const child of children.values()) child.kill('SIGTERM')
    await sleep(500)
    await stop({ quiet: true })
    process.stdout.write(`${COLOR.dim}dev stopped${COLOR.reset}\n`)
    process.exit(code)
  }
  process.on('SIGINT', () => void shutdown(0))
  process.on('SIGTERM', () => void shutdown(0))

  for (const note of DEV_PORT.notes) write(`${COLOR.dim}${note}${COLOR.reset}`)
  // DEV_WORKERS_AI=off: the dev Worker starts without `[ai]` (packages/kit-tools/src/setup/dev-ai.mjs,
  // applied in vite.config.ts through dev-worker.mjs); the tracked tomls are never edited for it.
  const aiNote = devAiNote(
    devWorkersAiMode(process.env, devVarsValues()),
    readFileSync(wranglerConfigPath({ webDir: WEB_DIR }), 'utf8')
  )
  if (aiNote) write(`${COLOR.dim}${aiNote}${COLOR.reset}`)
  phase()
  launch('web', 'vite', [])
  // Each installed plugin's `dev.processes` (a watcher building its own bundle, say), read from its
  // manifest — a plugin never edits this file (packages/kit-tools/src/plugins/plugin-dev.mjs).
  for (const proc of devProcesses(readPluginDevs({ webDir: WEB_DIR }), 'dev')) {
    COLOR[proc.name] = proc.color
    launch(proc.name, proc.bin, proc.args)
  }
}

const args = process.argv.slice(2)
const mode = args.find(a => a.startsWith('--')) ?? '--status'
const verbose = args.includes('--verbose') || process.env.DEV_VERBOSE === '1'
if (mode === '--start' || mode === '--verbose') await start({ verbose })
else if (mode === '--stop') await stop()
else if (mode === '--preflight') await preflight()
else if (mode === '--status') report()
else {
  console.error(
    `dev-server: unknown mode ${mode} (expected --start | --preflight | --stop | --status)`
  )
  process.exit(2)
}
