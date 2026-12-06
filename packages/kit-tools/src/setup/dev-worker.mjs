/**
 * The Worker half of `apps/web/vite.config.ts`: what `@cloudflare/vite-plugin` (v1) is given, and
 * the two small Vite plugins beside it. One dev process: Vite serves the UI with HMR and runs the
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
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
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
    name: 'rocketflare:strip-built-dev-vars',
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
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.html': 'text/html',
  '.txt': 'text/plain',
}

/**
 * The directories of `dist/ui` that a plugin's own build wrote (a `dev.processes` watcher, say
 * `sites`' `dist/ui/site-assets`): every directory there but Vite's own output (`assets`) and a
 * copy of the public dir's. Pure over the two listings.
 */
export function pluginBuildDirs(distEntries, publicEntries = []) {
  return distEntries.filter(name => name !== 'assets' && !publicEntries.includes(name)).sort()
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
 * are read per request, so a watcher that starts writing after Vite is up is served too.
 */
export function servePluginBuilds({ webDir, root = 'src/ui' }) {
  const distDir = path.resolve(webDir, CLIENT_OUT_DIR)
  const publicDir = path.resolve(webDir, root, 'public')
  return {
    name: 'rocketflare:serve-plugin-builds',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const dirs = pluginBuildDirs(dirsIn(distDir), namesIn(publicDir))
        if (dirs.length === 0) return next()
        const file = pluginBuildFile(distDir, dirs, req.url ?? '/')
        if (!file || !existsSync(file) || !statSync(file).isFile()) return next()
        res.setHeader(
          'Content-Type',
          TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
        )
        res.setHeader('Cache-Control', 'no-cache')
        res.end(req.method === 'HEAD' ? undefined : readFileSync(file))
      })
    },
  }
}
