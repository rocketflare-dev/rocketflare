/**
 * The Worker half of `apps/web/vite.config.ts`: what `@cloudflare/vite-plugin` (v1) is given, and
 * the small Vite plugins beside it. One dev process: Vite serves the UI with HMR and runs the
 * Worker in workerd (the same Miniflare as `wrangler dev`), so `/api`, `/auth`, `/ws`, `/mcp`, every
 * plugin route, Queues, Workflows, the DO and cron (`/cdn-cgi/handler/scheduled`) share
 * `DEV_PORT`. `vite build` writes the client to `dist/ui` and the Worker, with the deployable
 * config, to `dist/api` (`dist/api/wrangler.json`: every deploy names it, `wrangler deploy -c`).
 *
 *   - `CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH` (the plugin's own variable) picks the toml, relative
 *     to `apps/web`: unset is `wrangler.toml`; a staging build sets `wrangler.staging.toml`.
 *   - `DEV_WORKERS_AI=off` (`dev-ai.mjs`) drops `[ai]` and opens no remote-bindings session. A
 *     build never opens one either: a session left open hangs the build's exit.
 *   - Local state stays in `apps/web/.wrangler/state`, where `wrangler dev` kept it.
 *
 * Node built-ins only; types in `dev-worker.d.mts`.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { devWorkersAiMode } from './dev-ai.mjs'
import { readDevVarsFile } from './dev-ports.mjs'

/** The plugin's own variable naming the wrangler config, read relative to `apps/web`. */
export const WRANGLER_CONFIG_VAR = 'CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH'
/** The Worker's Vite environment, one name whatever the toml's worker name (staging differs). */
export const WORKER_ENVIRONMENT = 'worker'
/** Where `vite build` writes the client (the tomls' `[assets] directory`) and the Worker. */
export const CLIENT_OUT_DIR = 'dist/ui'
export const WORKER_OUT_DIR = 'dist/api'
/** The deployable config `vite build` writes: `wrangler deploy -c dist/api/wrangler.json`. */
export const BUILT_WORKER_CONFIG = `${WORKER_OUT_DIR}/wrangler.json`

/** The toml a run uses, absolute: `CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH`, else `wrangler.toml`. */
export function wranglerConfigPath({ webDir, env = process.env }) {
  const named = env[WRANGLER_CONFIG_VAR]
  return path.resolve(webDir, named && named.trim() !== '' ? named.trim() : 'wrangler.toml')
}

/**
 * The Worker environment's `build` options: `dist/api`, its entry named after the toml's `main`
 * (`src/worker.ts` → `worker.js`), so the deploy path that names the entry from the toml
 * (`packages/kit-tools/bin/deployer.mjs`, `bin/bundle.mjs`) reads the same file whichever way
 * the Worker was built.
 */
export function workerBuildOptions({ webDir, env = process.env }) {
  const toml = readFileSync(wranglerConfigPath({ webDir, env }), 'utf8')
  const main = toml.match(/^\s*main\s*=\s*["']([^"']+)["']/m)?.[1] ?? 'index.js'
  return {
    outDir: path.resolve(webDir, WORKER_OUT_DIR),
    emptyOutDir: true,
    rolldownOptions: {
      output: { entryFileNames: `${path.posix.basename(main).replace(/\.[cm]?[jt]sx?$/, '')}.js` },
    },
  }
}

/**
 * The options for `cloudflare()` in `apps/web/vite.config.ts`. `command` is Vite's (`serve` or
 * `build`); `env` and `devVars` default to the process and `apps/web/.dev.vars`.
 */
export function workerPluginOptions({ webDir, command, env = process.env, devVars }) {
  const serve = command === 'serve'
  const values = devVars ?? readDevVarsFile(path.join(webDir, '.dev.vars'))
  const aiOff = serve && devWorkersAiMode(env, values) === 'off'
  return {
    configPath: wranglerConfigPath({ webDir, env }),
    viteEnvironment: { name: WORKER_ENVIRONMENT },
    persistState: { path: path.join(webDir, '.wrangler/state') },
    remoteBindings: serve && !aiOff,
    ...(aiOff
      ? {
          config: config => {
            delete config.ai
          },
        }
      : {}),
  }
}

/**
 * What the dev server's watcher skips, as Vite's `server.watch.ignored` for the app at `webDir`.
 * One process watches both halves: the UI for HMR and the Worker's sources (`src/`, the packages)
 * for a Worker reload, so only what neither reads is left out — the build output, local state,
 * migrations, tests, scripts and docs — to keep the watcher small. A path outside `webDir` (a
 * package) is never skipped.
 */
export function devWatchIgnored({ webDir }) {
  return filePath => {
    const rel = path.relative(webDir, filePath).split(path.sep).join('/')
    if (rel.startsWith('..')) return false
    return /^(dist|\.wrangler|coverage|migrations|tests|scripts|docs|node_modules\/\.vite)(\/|$)/.test(
      rel
    )
  }
}

/**
 * A Vite plugin (build only) that keeps `.dev.vars` out of `dist/api`: the Vite plugin copies the
 * local secrets there for `vite preview`, which the kit does not use, and `dist/api` is what a
 * deploy, a release bundle and the deployer read. Listed after `cloudflare()`.
 */
export function stripBuiltDevVars() {
  return {
    name: 'strip-built-dev-vars',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (name === '.dev.vars' || name.startsWith('.dev.vars.')) delete bundle[name]
      }
    },
  }
}

const TYPES = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.html': 'text/html',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json',
}
const contentType = file => TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'

/**
 * The directory every host serves without asking the Worker, so a plugin's build and the app's own
 * public folder both write to it (a public site's bundle beside its fonts). A build merges them.
 */
const SHARED_BUILD_DIR = 'site-assets'

/**
 * The directories of `dist/ui` that a plugin's own build wrote (a `dev.processes` watcher, say
 * `sites`' `dist/ui/site-assets`): every directory there but Vite's own output (`assets`) and a
 * copy of a public folder's (Vite's, or the host's that `serveHostPublic` emits), the shared
 * `site-assets` excepted. Pure over the two listings.
 */
export function pluginBuildDirs(distEntries, publicEntries = []) {
  return distEntries
    .filter(
      name => name !== 'assets' && (name === SHARED_BUILD_DIR || !publicEntries.includes(name))
    )
    .sort()
}

const dirsIn = dir =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isDirectory())
        .map(e => e.name)
    : []
const namesIn = dir => (existsSync(dir) ? readdirSync(dir) : [])

/**
 * The file under `distDir` a request path names, when it lies in one of `dirs`; else null. Never
 * leaves `distDir`.
 */
export function pluginBuildFile(distDir, dirs, urlPath) {
  let rel
  try {
    rel = decodeURIComponent(String(urlPath).split('?')[0])
  } catch {
    return null
  }
  const first = rel.split('/').filter(Boolean)[0]
  if (!first || !dirs.includes(first)) return null
  const file = path.resolve(distDir, `.${rel.startsWith('/') ? rel : `/${rel}`}`)
  if (!file.startsWith(`${path.resolve(distDir, first)}${path.sep}`)) return null
  return file
}

/**
 * A Vite plugin (dev only) that serves what a plugin's own build wrote under `dist/ui/<dir>/`. In
 * production those files are assets like any other; in dev the client is Vite's, not `dist/ui`, so
 * a separately built directory (outside Vite's module graph) would 404 without it. The directories
 * are read per request, so a watcher that starts writing after Vite is up is served too. A copy of
 * a public folder's directory is never served from `dist/ui`: its source answers, or nothing. In the
 * shared `site-assets` that holds file by file.
 */
export function servePluginBuilds({ webDir, root = 'src/ui' }) {
  const distDir = path.resolve(webDir, CLIENT_OUT_DIR)
  const publicDir = path.resolve(webDir, root, 'public')
  const hostDir = path.resolve(webDir, HOST_PUBLIC_DIR)
  return {
    name: 'serve-plugin-builds',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const dirs = pluginBuildDirs(dirsIn(distDir), [...namesIn(publicDir), ...namesIn(hostDir)])
        if (dirs.length === 0) return next()
        const file = pluginBuildFile(distDir, dirs, req.url ?? '/')
        if (!file || !existsSync(file) || !statSync(file).isFile()) return next()
        // The host's folder has answered already (`serveHostPublic`); Vite's own answers after this.
        if (existsSync(path.join(publicDir, path.relative(distDir, file)))) return next()
        res.setHeader('Content-Type', contentType(file))
        res.setHeader('Cache-Control', 'no-cache')
        res.end(req.method === 'HEAD' ? undefined : readFileSync(file))
      })
    },
  }
}

/**
 * The host's public folder, `apps/web/public/`, relative to `apps/web`: where a plugin's
 * `hostFiles` put what the browser fetches (`apps/web/public/<id>/`). It is not Vite's public dir
 * (that is `src/ui/public`, under Vite's root), so `serveHostPublic` serves it in dev and emits
 * it into `dist/ui` in the build, where the asset router serves it like any other asset.
 */
export const HOST_PUBLIC_DIR = 'public'

/**
 * Whether a path relative to the public folder may be served or emitted: no empty, `.` or `..`
 * segment and no dotfile (`.env`, `.git`), no backslash or NUL, and nothing `deny` matches (Vite's
 * `server.fs.deny`: a pattern without a `/` is matched against the file's name, as Vite does).
 */
export function hostPublicPathAllowed(rel, deny = []) {
  if (typeof rel !== 'string' || rel === '' || /[\\\0]/.test(rel)) return false
  const segments = rel.split('/')
  if (segments.some(s => s === '' || s.startsWith('.'))) return false
  const name = segments[segments.length - 1]
  return !deny.some(pattern =>
    pattern.includes('/')
      ? path.posix.matchesGlob(rel, pattern)
      : path.posix.matchesGlob(name, pattern)
  )
}

/** Whether any component of `rel` below `dir` (and `dir` itself) is a symbolic link. */
function crossesSymlink(dir, rel) {
  let at = dir
  for (const segment of ['', ...rel.split('/')]) {
    at = segment === '' ? at : path.join(at, segment)
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return true
  }
  return false
}

/**
 * The file under `publicDir` a request path names, or null: the path decoded, its query dropped,
 * refused by `hostPublicPathAllowed`, through a symbolic link, or not a regular file.
 */
export function hostPublicFile(publicDir, urlPath, deny = []) {
  let rel
  try {
    rel = decodeURIComponent(String(urlPath).split(/[?#]/)[0])
  } catch {
    return null
  }
  if (!rel.startsWith('/')) return null
  rel = rel.slice(1)
  if (!hostPublicPathAllowed(rel, deny)) return null
  const file = path.join(publicDir, ...rel.split('/'))
  if (!existsSync(file) || crossesSymlink(publicDir, rel)) return null
  return statSync(file).isFile() ? file : null
}

/**
 * Every file under `publicDir`, as sorted `/`-joined relative paths, and what is wrong with the
 * folder: a symbolic link anywhere in it (`symlinks`). Files `hostPublicPathAllowed` refuses are
 * listed apart (`skipped`). A missing folder is empty.
 */
export function hostPublicFiles(publicDir, deny = []) {
  const files = []
  const skipped = []
  const symlinks = []
  if (!existsSync(publicDir)) return { files, skipped, symlinks }
  if (lstatSync(publicDir).isSymbolicLink()) return { files, skipped, symlinks: ['.'] }
  const walk = rel => {
    const dir = rel === '' ? publicDir : path.join(publicDir, ...rel.split('/'))
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isSymbolicLink()) symlinks.push(child)
      else if (!hostPublicPathAllowed(child, deny)) skipped.push(child)
      else if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) files.push(child)
    }
  }
  walk('')
  const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  return {
    files: files.sort(byPath),
    skipped: skipped.sort(byPath),
    symlinks: symlinks.sort(byPath),
  }
}

/**
 * A Vite plugin that serves `apps/web/public/` (a plugin's host files, `apps/web/public/<id>/`):
 * in dev, a GET or HEAD for a file there answers it, anything else falls through; in the build,
 * every file there is emitted into `dist/ui` at the same path, the build failing on a symbolic
 * link and on a path Vite's own public dir (`src/ui/public`) holds too. Both refuse a dotfile, a
 * dot-segment and what `server.fs.deny` names. Listed before `servePluginBuilds`, so dev never
 * answers from a stale `dist/ui` copy. A missing folder is nothing to do.
 */
export function serveHostPublic({ webDir }) {
  const hostDir = path.resolve(webDir, HOST_PUBLIC_DIR)
  let deny = []
  let vitePublicDir = ''
  return {
    name: 'serve-host-public',
    configResolved(config) {
      deny = config.server?.fs?.deny ?? []
      vitePublicDir = config.publicDir || ''
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const file = hostPublicFile(hostDir, req.url ?? '/', deny)
        if (!file) return next()
        res.setHeader('Content-Type', contentType(file))
        res.setHeader('Cache-Control', 'no-cache')
        res.end(req.method === 'HEAD' ? undefined : readFileSync(file))
      })
    },
    generateBundle() {
      if (this.environment && this.environment.config.consumer !== 'client') return
      const { files, skipped, symlinks } = hostPublicFiles(hostDir, deny)
      if (symlinks.length > 0) {
        this.error(
          `${HOST_PUBLIC_DIR}/ holds a symbolic link, which the build does not follow: ${symlinks.join(', ')}`
        )
      }
      const clashes = vitePublicDir
        ? files.filter(rel => existsSync(path.join(vitePublicDir, ...rel.split('/'))))
        : []
      if (clashes.length > 0) {
        this.error(
          `${HOST_PUBLIC_DIR}/ and ${path.relative(webDir, vitePublicDir)}/ both hold: ${clashes.join(', ')} (keep one)`
        )
      }
      if (skipped.length > 0) this.warn(`${HOST_PUBLIC_DIR}/: not emitted: ${skipped.join(', ')}`)
      for (const rel of files) {
        this.emitFile({
          type: 'asset',
          fileName: rel,
          source: readFileSync(path.join(hostDir, ...rel.split('/'))),
        })
      }
    },
  }
}

/** The global the Worker's build replaces with the build id (`workerBuildId`, kit-core). */
export const BUILD_ID_DEFINE = '__RF_BUILD_ID__'
/** The `<meta name>` in `index.html` the UI reads its own build id from (kit-ui's `app-version`). */
export const BUILD_ID_META = 'rf-build'
/** The build id under `vite` (dev): the client and the Worker both say it, and no check runs. */
export const DEV_BUILD_ID = 'dev'
const BUILD_ID_KEY = Symbol.for('rocketflare.buildId')

/**
 * One build's id: `RF_BUILD_ID` when the environment sets one (a CI that names its builds),
 * else the UTC time of the build and the commit's short sha (`20261216T101500Z-1a2b3c4d`), the
 * sha left out where git cannot answer (a tarball).
 */
export function buildId({ webDir, env = process.env, now = new Date() }) {
  const given = env.RF_BUILD_ID?.trim()
  if (given) return given
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')
  try {
    const sha = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {
      cwd: webDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return sha ? `${stamp}-${sha}` : stamp
  } catch {
    return stamp
  }
}

/**
 * A Vite plugin that gives one build one id, in both halves: the Worker's environment gets it as
 * the `__RF_BUILD_ID__` define (kit-core's `workerBuildId()`, the `X-App-Build` header and
 * `/api/health`'s `build`), and `index.html` as `<meta name="rf-build">`, which the UI reads. The
 * client's JavaScript never holds it, so a build changes no chunk's hash by itself: only
 * `index.html`, which is never cached, differs. `vite` (dev) says `dev` in both, which turns the
 * UI's version checks off. CONCEPTS §7, "Deploy skew".
 */
export function buildIdentity({ webDir, env = process.env }) {
  let id = DEV_BUILD_ID
  return {
    name: 'build-identity',
    config(_config, { command }) {
      if (command !== 'build') return
      // One id per build process: Vite resolves the config more than once in a build (and may
      // load this module twice), so the first id is kept on the process, or the Worker and
      // `index.html` would differ by the second between them.
      globalThis[BUILD_ID_KEY] ??= buildId({ webDir, env })
      id = globalThis[BUILD_ID_KEY]
    },
    configEnvironment(name) {
      if (name === 'client') return
      return { define: { [BUILD_ID_DEFINE]: JSON.stringify(id) } }
    },
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: BUILD_ID_META, content: id }, injectTo: 'head' }]
    },
  }
}
