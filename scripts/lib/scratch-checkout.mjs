/**
 * Running commands in a scratch checkout, and what it leaves on the machine removed: the
 * per-checkout test databases its `pnpm test` made on a shared test server, and the containers a
 * compose project under it started. Never the shared server, its volume, or a container a compose
 * file names (the shared ones). Kit-only (`scripts/**`): `pnpm kit:divergent` and the rehearsal
 * runner (`scripts/rehearse-upgrade.mjs`) use it.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { COMPOSE_FILE, testPorts } from '../../packages/kit-tools/src/gate/internal/test-plan.mjs'
import { COMMENT_PREFIX } from '../../packages/kit-tools/src/gate/test-db.mjs'
import { KIT_TESTS_ENV } from '../../packages/kit-tools/src/gate/test-tiers.mjs'

/**
 * `env` (this process's by default) for a command run in ANOTHER tree — an older release, a copy, a
 * replant worktree: without `TEST_KIT_PACKAGES`, which names this checkout's packages and makes a
 * tree without one of them refuse (`pnpm test --kit kit-examples` over a 1.5.0 copy's rename).
 */
export function otherTreeEnv(env = process.env) {
  const { [KIT_TESTS_ENV]: _dropped, ...rest } = env
  return rest
}

/** Variables of this shell a fresh checkout's gate would not have (as `pnpm ci:local` drops them). */
const LEAKS =
  /^(npm_|PNPM_|INIT_CWD$|NODE_ENV$|VITEST|DATABASE_|APP_DATABASE_URL$|TEST_|NEON_|GITHUB_|RUNNER_|GATE_)/

/** This shell's environment without what would leak into a fresh checkout, `kitRoot` off PATH. */
export function cleanEnv(kitRoot) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (LEAKS.test(k) && k !== 'TEST_LATENCY_FACTOR') continue
    env[k] = v
  }
  env.PATH = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter(p => !(p === kitRoot || p.startsWith(`${kitRoot}${path.sep}`)))
    .join(path.delimiter)
  return env
}

/**
 * Run a command, its output appended to `log` and the lines `echo` picks printed; resolves to
 * `{ code, text }`.
 */
export function runLogged(cmd, args, { cwd, env, log, echo = () => false }) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let text = ''
    let pending = ''
    const onData = chunk => {
      const s = chunk.toString('utf8')
      text += s
      writeFileSync(log, s, { flag: 'a' })
      pending += s
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (echo(line)) console.log(`  │ ${line}`)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('close', code => resolve({ code: code ?? 1, text }))
  })
}

function capture(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

/**
 * The test servers' ports and the container names a checkout's test compose file declares (the
 * shared ones, never removed); the kit's when the checkout has none.
 */
export function testServers(checkoutRoot) {
  const file = path.join(checkoutRoot, COMPOSE_FILE)
  if (!existsSync(file)) return { ports: null, sharedNames: new Set() }
  const text = readFileSync(file, 'utf8')
  return {
    ports: testPorts(text),
    sharedNames: new Set([...text.matchAll(/container_name:\s*(\S+)/g)].map(m => m[1])),
  }
}

/** The container publishing `port`, or null. */
export function containerOnPort(port) {
  const out = capture('docker', ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'])
  return out ? out.split('\n')[0] : null
}

const quote = s => `'${String(s).replaceAll("'", "''")}'`

/**
 * Drop every per-checkout test database `pnpm test` made for a checkout at or under `prefix`
 * (its comment names the checkout), on the server publishing `port`. Returns the names dropped.
 */
export function dropDatabasesUnder(prefix, { port }) {
  const pg = port ? containerOnPort(port) : null
  if (!pg) return []
  const psql = sql =>
    capture('docker', ['exec', pg, 'psql', '-U', 'test', '-d', 'postgres', '-tAc', sql])
  const comment = `${COMMENT_PREFIX}${prefix}`
  const like = `${comment}${path.sep}`.replace(/[\\%_]/g, c => `\\${c}`)
  const names = psql(
    `SELECT datname FROM pg_database WHERE shobj_description(oid, 'pg_database') = ${quote(comment)} ` +
      `OR shobj_description(oid, 'pg_database') LIKE ${quote(`${like}%`)}`
  )
  return (names ?? '')
    .split('\n')
    .filter(Boolean)
    .filter(name => psql(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`) !== null)
}

/**
 * Remove the containers (and their volumes) a compose project whose working folder is at or under
 * `prefix` started, except those named in `keep`; then the projects' default networks.
 */
export function removeContainersUnder(prefix, { keep = new Set() } = {}) {
  const out = capture('docker', [
    'ps',
    '-a',
    '--format',
    '{{.Names}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Label "com.docker.compose.project"}}',
  ])
  const removed = []
  const projects = new Set()
  for (const line of (out ?? '').split('\n').filter(Boolean)) {
    const [name, dir, project] = line.split('\t')
    if (!dir || !(dir === prefix || dir.startsWith(`${prefix}${path.sep}`))) continue
    if (keep.has(name)) continue
    if (capture('docker', ['rm', '-f', '-v', name]) !== null) removed.push(name)
    if (project) projects.add(project)
  }
  for (const project of projects) capture('docker', ['network', 'rm', `${project}_default`])
  return removed
}
