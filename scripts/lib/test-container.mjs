/**
 * The full test run in a Linux container beside the test Postgres, for the kit's own `pnpm test` on
 * a Mac. The kit's tests of its upgrader, its plugin commands and the replant start git and node
 * thousands of times, and macOS (with a virus scanner watching each process and file) charges about
 * fifteen times what Linux does for that. In the container a query is a loopback call too, not one
 * through the VM's port forwarding. `TEST_CONTAINER=off` runs on the Mac.
 *
 * The container is made for one run and removed after it. What stays is a volume per checkout (its
 * files and its Linux `node_modules`, labelled with the checkout's path and removed once that is
 * gone), one pnpm store for all, and the image.
 *
 * - **The files are a copy, not a mount**: reading the sources through the VM's file sharing takes
 *   twenty times as long, in every worker. The copy is a git snapshot of the working tree as it is
 *   (`workingTree`, the gate record's), so edits, new files and deletions are in it, and an ignored
 *   file (`.dev.vars`) never is.
 * - **It sits at the checkout's own path**, so the per-checkout test databases have the names they
 *   have on the Mac, and a report's file paths mean the same files.
 * - It shares the Postgres container's network, and forwards the Neon proxy's port to it.
 *
 * `openTestContainer` answers `{ why }` when it cannot, and the run goes ahead on the Mac.
 * (`apps/web/tests/kit-only/test-container.test.ts`)
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { workingTree } from '../../packages/kit-tools/src/gate/gate-record.mjs'
import { checkoutHash, checkoutPath } from '../../packages/kit-tools/src/gate/test-db.mjs'

export const CONTAINER_SWITCH = 'TEST_CONTAINER'
const LABEL = 'dev.rocketflare.test-checkout'
const STORE = 'rocketflare-test-pnpm-store'
/** Where a step's report is written: inside the checkout, so one path is right on both sides. */
export const REPORTS_DIR = '.test-results/container'
/** What of this shell a test may read; everything else stays on the Mac. */
const PASSED_ON = ['TEST_KIT_PACKAGES', 'TEST_LATENCY_FACTOR', 'FORCE_COLOR', 'NO_COLOR']

/** Whether a run on this machine goes in the container. */
export function wantsContainer({ platform = process.platform, env = process.env } = {}) {
  return platform === 'darwin' && env[CONTAINER_SWITCH] !== 'off' && !env.CI
}

/** `url` with the port the server has inside its own container. */
export function insideUrl(url, port) {
  if (!url) return ''
  const u = new URL(url)
  u.port = String(port)
  return u.toString()
}

/** The image: the Node the checkout names, and the pnpm its `package.json` pins. */
export function dockerfile({ node, pnpm }) {
  return `FROM node:${node}-bookworm\nRUN npm install -g ${pnpm} && git config --system safe.directory '*'\n`
}

/** The volumes of ours whose checkout is gone. `volumes`: `name\tpath` lines. */
export function staleVolumes(volumes, exists = existsSync) {
  return volumes
    .split('\n')
    .map(l => l.split('\t'))
    .filter(([name, checkout]) => name && checkout && !exists(checkout))
    .map(([name]) => name)
}

/** The container's own process: the Neon proxy's port on this side, forwarded to its container. */
const FORWARD = `const n=require('net');const [,port,host,to]=process.argv
n.createServer(c=>{const u=n.connect(+to,host);c.setNoDelay();u.setNoDelay();c.pipe(u).pipe(c)
c.on('error',()=>u.destroy());u.on('error',()=>c.destroy())}).listen(+port,'127.0.0.1')`

/** The working tree in the volume: HEAD checked out, then the snapshot's files over it. */
const SYNC = `set -e
[ -d .git ] || git init -q .
git -c gc.auto=0 fetch -q --force --prune --upload-pack 'git -c uploadpack.allowAnySHA1InWant=true upload-pack' /kit.git "$SNAPSHOT" '+refs/tags/*:refs/tags/*'
git checkout -qf --detach "$SNAPSHOT"
git clean -fdq
git reset -q --mixed "$SNAPSHOT^"
test "$(git rev-parse HEAD)" = "$HEAD_COMMIT"`

const INSTALL = `set -e
[ "$(cat node_modules/.container-install 2>/dev/null)" = "$KEY" ] && exit 0
pnpm install --frozen-lockfile --prefer-offline --store-dir /store
echo "$KEY" > node_modules/.container-install`

/**
 * @param {{ root: string, postgres: string, proxy: string, proxyPort: number,
 *   databaseUrl: string, appDatabaseUrl?: string, log?: (line: string) => void }} options
 *   `postgres` and `proxy` are the names of the running test containers
 */
export function openTestContainer({
  root,
  postgres,
  proxy,
  proxyPort,
  databaseUrl,
  appDatabaseUrl = '',
  log = line => console.log(line),
}) {
  const docker = (args, options = {}) =>
    spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options })
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    return r.status === 0 ? r.stdout.trim() : null
  }
  const started = Date.now()
  const at = checkoutPath(root)
  const name = `rocketflare-test-run-${checkoutHash(at)}`
  const volume = `rocketflare-test-checkout-${checkoutHash(at)}`
  const failed = (what, r) => ({
    why: `${what}: ${(r?.stderr || r?.stdout || 'no output').trim().split('\n').slice(-3).join(' ')}`,
  })

  const head = git('rev-parse', 'HEAD')
  const common = git('rev-parse', '--path-format=absolute', '--git-common-dir')
  const tree = workingTree(root)
  if (!head || !common || 'error' in tree) return { why: 'no snapshot of the working tree' }
  // A commit no ref names: git's own housekeeping removes it.
  const who = [
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@localhost',
    '-c',
    'commit.gpgSign=false',
  ]
  const snapshot = git(...who, 'commit-tree', tree.tree, '-p', head, '-m', 'pnpm test')
  if (!snapshot) return { why: 'no snapshot of the working tree' }

  const node = readFileSync(path.join(root, '.nvmrc'), 'utf8').trim().replace(/^v/, '')
  const pnpm = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).packageManager
  const file = dockerfile({ node, pnpm })
  const image = `rocketflare-test-run:${createHash('sha256').update(file).digest('hex').slice(0, 12)}`
  if (docker(['image', 'inspect', image]).status !== 0) {
    log(`· test container: building ${image} (once)`)
    const built = docker(['build', '-q', '-t', image, '-'], { input: file })
    if (built.status !== 0) return failed('the image did not build', built)
  }

  const ours = docker([
    'volume',
    'ls',
    '--filter',
    `label=${LABEL}`,
    '--format',
    `{{.Name}}\t{{.Label "${LABEL}"}}`,
  ])
  for (const stale of staleVolumes(ours.stdout ?? '')) docker(['volume', 'rm', stale])
  docker(['volume', 'create', '--label', `${LABEL}=${at}`, volume])
  docker(['volume', 'create', STORE])
  // One a killed run left.
  docker(['rm', '-f', name])
  mkdirSync(path.join(at, REPORTS_DIR), { recursive: true })
  const up = docker([
    'run',
    '-d',
    '--rm',
    '--init',
    '--name',
    name,
    '--network',
    `container:${postgres}`,
    '-v',
    `${volume}:${at}`,
    '-v',
    `${STORE}:/store`,
    '-v',
    `${common}:/kit.git:ro`,
    '-v',
    `${path.join(at, REPORTS_DIR)}:${path.join(at, REPORTS_DIR)}`,
    '-w',
    at,
    image,
    'node',
    '-e',
    FORWARD,
    String(proxyPort),
    proxy,
    String(insidePort(proxy) ?? 4444),
  ])
  if (up.status !== 0) return failed('the container did not start', up)
  const close = () => docker(['rm', '-f', name])

  function insidePort(container) {
    const line = docker(['port', container]).stdout?.split('\n')[0]
    return Number(/^(\d+)\/tcp/.exec(line ?? '')?.[1]) || null
  }
  const inside = (script, env = {}) =>
    docker(['exec', '-u', 'node', ...envArgs(env), name, 'sh', '-c', script])
  docker(['exec', name, 'sh', '-c', 'chown node:node . .test-results /store'])
  const synced = inside(SYNC, { SNAPSHOT: snapshot, HEAD_COMMIT: head })
  if (synced.status !== 0) {
    close()
    return failed('the checkout did not copy', synced)
  }
  // The install is redone when a manifest changes, which the lockfile alone does not show.
  const manifests = git(
    'ls-files',
    '-s',
    '--',
    'pnpm-lock.yaml',
    '*package.json',
    '.npmrc',
    'pnpm-workspace.yaml'
  )
  const lock = readFileSync(path.join(root, 'pnpm-lock.yaml'))
  const key = createHash('sha256').update(`${image}\n${manifests}\n`).update(lock).digest('hex')
  const installed = inside(INSTALL, { KEY: key, CI: '1' })
  if (installed.status !== 0) {
    close()
    return failed('pnpm install failed in it', installed)
  }

  const pgPort = insidePort(postgres) ?? 5432
  const cores = Number(docker(['info', '--format', '{{.NCPU}}']).stdout) || 4
  log(
    `· test container: ready in ${((Date.now() - started) / 1000).toFixed(1)}s (${cores} CPUs); ${CONTAINER_SWITCH}=off runs on the Mac`
  )
  const base = Object.fromEntries(
    PASSED_ON.flatMap(k => (process.env[k] ? [[k, process.env[k]]] : []))
  )
  return {
    /** Postgres runs beside the workers, on the same CPUs. */
    workers: Math.max(2, cores - 2),
    close,
    /** `command` as the `docker exec` that runs it in the container, in `cwd` under the checkout. */
    wrap(command, { cwd, env = {} }) {
      return [
        'docker',
        'exec',
        '-u',
        'node',
        '-w',
        path.join(at, cwd),
        ...envArgs({
          ...base,
          DATABASE_URL: insideUrl(databaseUrl, pgPort),
          APP_DATABASE_URL: insideUrl(appDatabaseUrl, pgPort),
          ...env,
        }),
        name,
        ...command,
      ]
    },
  }
}

const envArgs = env => Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`])
