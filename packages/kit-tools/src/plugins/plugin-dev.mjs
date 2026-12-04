/**
 * The dev wiring an installed plugin needs, read from the `dev` block of its manifest (CONCEPTS
 * §16). A plugin never edits a kit file: the kit's tools read every installed plugin's
 * `plugin.json` at start-up and wire what it declares.
 *
 *   "dev": {
 *     "proxy": ["/site-assets"],                         // extra prefixes Vite forwards to wrangler
 *     "aliases": { "@nivo/heatmap": "ui/lib/stub.tsx" }, // resolve aliases, into the plugin's dir
 *     "siteHosts": true,                                 // *.localhost hosts go to wrangler, Host kept
 *     "processes": [{ "name": "site", "color": "magenta",
 *       "dev":   ["vite", "build", "--watch", "-c", "<pluginDir>/vite.site.config.ts"],
 *       "build": ["vite", "build", "-c", "<pluginDir>/vite.site.config.ts"] }]
 *   }
 *
 * Readers: `apps/web/vite.config.ts` (proxy, aliases, site hosts), `packages/kit-tools/bin/dev-server.mjs`
 * and `packages/kit-tools/src/dev/tunnel-dev.mjs` (the `dev` processes), `packages/kit-tools/bin/plugin-builds.mjs`
 * (the `build` steps, run at the end of `build:ui`). `pnpm plugin check` validates the block with
 * `pluginDevProblems`. A plugin's `apiPrefixes` are proxied too: each is a route the Worker
 * serves, so the dev UI port must forward it, and an author should not have to say it twice.
 *
 * `node:fs` and `node:path` only — Vite loads this before anything else, and the dev scripts run
 * it with no install beyond the kit's own.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** Where an installed plugin lives, relative to `apps/web`. */
export const PLUGINS_DIR = 'src/plugins'

/** The token a process argument uses for the plugin's directory, relative to `apps/web`. */
export const PLUGIN_DIR_TOKEN = '<pluginDir>'

/** The kit's own dev-proxy keys, which a plugin's `dev.proxy` may neither repeat nor overlap. */
export const KIT_DEV_PATHS = Object.freeze([
  '/api',
  '/auth',
  '/ws',
  '/mcp',
  '/oauth',
  '/.well-known',
])

/** The colours a dev process may print its prefix in (dev-server.mjs). */
export const DEV_PROCESS_COLORS = Object.freeze({
  magenta: '\u001b[35m',
  cyan: '\u001b[36m',
  yellow: '\u001b[33m',
  blue: '\u001b[94m',
  green: '\u001b[92m',
})

/** Names the dev stack already uses for its own children and its colour table. */
const RESERVED_PROCESS_NAMES = ['api', 'ui', 'dim', 'red', 'reset']
const PROCESS_NAME_RE = /^[a-z][a-z0-9-]{0,23}$/
const BIN_RE = /^[a-z0-9@][a-z0-9._-]*$/i

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStrArray = v => Array.isArray(v) && v.every(s => typeof s === 'string')

/** `prefix` overlaps a kit path: equal to it, under it, or a prefix of it. */
export function shadowsKitPath(prefix) {
  const p = String(prefix).toLowerCase()
  return KIT_DEV_PATHS.some(k => p === k || p.startsWith(k) || k.startsWith(p))
}

/** A path relative to the plugin's directory that stays inside it; the problem, or null. */
function pluginRelativeProblem(rel) {
  if (typeof rel !== 'string' || rel.trim() === '') return 'is not a path'
  if (rel.startsWith('/') || /^[a-z]:/i.test(rel) || rel.includes('\\')) {
    return "is not relative to the plugin's directory"
  }
  const norm = path.posix.normalize(rel)
  if (norm === '.' || norm === '..' || norm.startsWith('../')) {
    return "leaves the plugin's directory"
  }
  return null
}

/**
 * Every problem with a manifest's `dev` block, as `{ field, problem, fix }` — the shape
 * `pluginManifestProblems` returns. An absent block has none.
 */
export function pluginDevProblems(dev) {
  const out = []
  const bad = (field, problem, fix) => out.push({ field: `dev.${field}`, problem, fix })
  if (dev === undefined) return out
  if (!isObj(dev)) {
    return [
      {
        field: 'dev',
        problem: 'declares dev as other than an object',
        fix: 'set "dev" to { "proxy": [], "aliases": {}, "siteHosts": false, "processes": [] }',
      },
    ]
  }
  const known = ['proxy', 'aliases', 'siteHosts', 'processes']
  for (const key of Object.keys(dev).filter(k => !known.includes(k))) {
    bad(key, `is not a dev field (${known.join(', ')})`, `remove "dev"."${key}"`)
  }

  if (dev.proxy !== undefined && !isStrArray(dev.proxy)) {
    bad('proxy', 'declares proxy as other than an array of strings', 'set "dev"."proxy" to []')
  } else {
    for (const p of dev.proxy ?? []) {
      if (!/^\/[^\s^]/.test(p)) {
        bad(
          'proxy',
          `declares ${JSON.stringify(p)}, which is not a path prefix`,
          'each entry starts with "/" and names a prefix, never a pattern or the root'
        )
      } else if (shadowsKitPath(p)) {
        bad(
          'proxy',
          `declares ${p}, which overlaps a path the kit proxies itself (${KIT_DEV_PATHS.join(', ')})`,
          'drop it if it is under /api (already proxied), or move the route under /api/<plugin id>'
        )
      }
    }
  }

  if (dev.aliases !== undefined && !isObj(dev.aliases)) {
    bad('aliases', 'declares aliases as other than an object', 'set "dev"."aliases" to {}')
  } else {
    for (const [name, target] of Object.entries(dev.aliases ?? {})) {
      if (name.trim() === '' || name === '@' || name.startsWith('@/')) {
        bad(
          'aliases',
          `declares the alias ${JSON.stringify(name)}, which the kit owns or is empty`,
          'alias a package name, never "@" or "@/…"'
        )
        continue
      }
      const problem = pluginRelativeProblem(target)
      if (problem) {
        bad(
          'aliases',
          `points ${name} at ${JSON.stringify(target)}, which ${problem}`,
          'an alias targets a file inside the plugin, relative to its directory ("ui/lib/x.tsx")'
        )
      }
    }
  }

  if (dev.siteHosts !== undefined && typeof dev.siteHosts !== 'boolean') {
    bad('siteHosts', 'declares siteHosts as other than a boolean', 'set "dev"."siteHosts" to true')
  }

  if (dev.processes !== undefined && !Array.isArray(dev.processes)) {
    bad('processes', 'declares processes as other than an array', 'set "dev"."processes" to []')
  } else {
    const seen = new Set()
    for (const p of dev.processes ?? []) {
      const label = isObj(p) && typeof p.name === 'string' ? p.name : JSON.stringify(p)
      if (!isObj(p) || typeof p.name !== 'string' || !PROCESS_NAME_RE.test(p.name)) {
        bad(
          'processes',
          `carries the process ${label}, with no usable name`,
          `each process is { "name", "dev"?, "build"? }, its name matching ${PROCESS_NAME_RE.source}`
        )
        continue
      }
      if (RESERVED_PROCESS_NAMES.includes(p.name) || seen.has(p.name)) {
        bad(
          'processes',
          `names a process ${p.name}, which is taken`,
          `pick another name — ${RESERVED_PROCESS_NAMES.join(', ')} belong to the dev stack`
        )
      }
      seen.add(p.name)
      if (p.color !== undefined && !Object.hasOwn(DEV_PROCESS_COLORS, p.color)) {
        bad(
          'processes',
          `gives ${p.name} the colour ${JSON.stringify(p.color)}`,
          `one of ${Object.keys(DEV_PROCESS_COLORS).join(', ')}`
        )
      }
      if (p.dev === undefined && p.build === undefined) {
        bad(
          'processes',
          `gives ${p.name} neither a dev nor a build command`,
          'add "dev" or "build"'
        )
      }
      for (const mode of ['dev', 'build']) {
        const argv = p[mode]
        if (argv === undefined) continue
        if (!isStrArray(argv) || argv.length === 0 || !BIN_RE.test(argv[0])) {
          bad(
            'processes',
            `gives ${p.name} a ${mode} command that is not [bin, ...args]`,
            'the first element is a bin in apps/web/node_modules/.bin ("vite"), never a path'
          )
          continue
        }
        for (const arg of argv.slice(1)) {
          if (!arg.includes(PLUGIN_DIR_TOKEN)) continue
          const rel = arg.startsWith(`${PLUGIN_DIR_TOKEN}/`)
            ? arg.slice(PLUGIN_DIR_TOKEN.length + 1)
            : null
          const problem = rel === null ? 'does not start with it' : pluginRelativeProblem(rel)
          if (problem) {
            bad(
              'processes',
              `gives ${p.name} the argument ${JSON.stringify(arg)}, which ${problem}`,
              `write "${PLUGIN_DIR_TOKEN}/<file inside the plugin>"`
            )
          }
        }
      }
    }
  }
  return out
}

/**
 * Every installed plugin's dev wiring: `{ id, dir, apiPrefixes, dev }` per
 * `<webDir>/src/plugins/<id>/plugin.json` (a tree plugin) or `packages/plugin-<id>/plugin.json` (a
 * plugin package), by id. `dir` is relative to `webDir`. A manifest that
 * does not parse is skipped here — `pnpm plugin check` names it — so a broken plugin never stops
 * Vite from starting.
 */
export function readPluginDevs({ webDir }) {
  // A tree plugin's manifest sits in its web tree; a plugin package's at its package root, two
  // levels up from `apps/web` (`packages/plugin-<id>/plugin.json`). `dir` is relative to `apps/web`.
  const places = []
  const trees = path.join(webDir, PLUGINS_DIR)
  if (existsSync(trees)) {
    for (const entry of readdirSync(trees, { withFileTypes: true })) {
      if (entry.isDirectory())
        places.push({ name: entry.name, dir: `${PLUGINS_DIR}/${entry.name}` })
    }
  }
  const packages = path.join(webDir, '..', '..', 'packages')
  if (existsSync(packages)) {
    for (const entry of readdirSync(packages, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('plugin-'))
        places.push({
          name: entry.name.slice('plugin-'.length),
          dir: `../../packages/${entry.name}`,
        })
    }
  }
  const out = []
  for (const { name, dir } of places) {
    const file = path.join(webDir, dir, 'plugin.json')
    if (!existsSync(file)) continue
    let m
    try {
      m = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    if (!isObj(m)) continue
    const id = typeof m.id === 'string' ? m.id : name
    if (out.some(p => p.id === id)) continue
    out.push({
      id,
      dir,
      apiPrefixes: isStrArray(m.apiPrefixes) ? m.apiPrefixes : [],
      dev: isObj(m.dev) && pluginDevProblems(m.dev).length === 0 ? m.dev : {},
    })
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * The prefixes Vite proxies for the installed plugins, in plugin order: each plugin's
 * `apiPrefixes`, then its `dev.proxy`, deduplicated, never one the kit already covers.
 */
export function devProxyPrefixes(plugins) {
  const out = []
  for (const p of plugins) {
    for (const prefix of [...p.apiPrefixes, ...(p.dev.proxy ?? [])]) {
      if (/^\/[^\s^]/.test(prefix) && !shadowsKitPath(prefix) && !out.includes(prefix)) {
        out.push(prefix)
      }
    }
  }
  return out
}

/** `{ name: absolute file }` for every installed plugin's `dev.aliases`; the first plugin wins. */
export function devAliases(plugins, { webDir }) {
  const out = {}
  for (const p of plugins) {
    for (const [name, rel] of Object.entries(p.dev.aliases ?? {})) {
      if (!Object.hasOwn(out, name)) out[name] = path.resolve(webDir, p.dir, rel)
    }
  }
  return out
}

/** Whether any installed plugin asks for the `*.localhost` site-host catch-all. */
export const devSiteHosts = plugins => plugins.some(p => p.dev.siteHosts === true)

/** A request for a `*.localhost` site host: what the site-host catch-all forwards. */
export const isSiteHost = host => /\.localhost(:\d+)?$/i.test(String(host ?? ''))

/**
 * Vite's `bypass` for the site-host catch-all: `undefined` (proxy it, Host kept) for a
 * `*.localhost` host, the request's own URL (Vite serves it) for anything else.
 */
export const siteHostBypass = req => (isSiteHost(req.headers?.host) ? undefined : req.url)

/**
 * The entries an installed plugin adds to Vite's `server.proxy`, built with the config's own
 * `proxyTo`. Spread AFTER the kit's entries: the site-host catch-all `'^/'` matches everything, so
 * it comes last of all.
 */
export function viteDevProxy(plugins, { proxyTo, api }) {
  const out = {}
  for (const prefix of devProxyPrefixes(plugins)) out[prefix] = proxyTo()
  if (devSiteHosts(plugins)) {
    out['^/'] = proxyTo(api, { changeOrigin: false, bypass: siteHostBypass })
  }
  return out
}

/**
 * The processes the installed plugins run in `mode` (`dev` or `build`): `{ id, name, color, bin,
 * args }`, `<pluginDir>` replaced by the plugin's directory relative to `apps/web`, the cwd every
 * one of them runs in.
 */
export function devProcesses(plugins, mode) {
  const out = []
  for (const p of plugins) {
    for (const proc of p.dev.processes ?? []) {
      const argv = proc[mode]
      if (!Array.isArray(argv) || argv.length === 0) continue
      const [bin, ...args] = argv.map(a => a.split(PLUGIN_DIR_TOKEN).join(p.dir))
      out.push({
        id: p.id,
        name: proc.name,
        color: DEV_PROCESS_COLORS[proc.color] ?? DEV_PROCESS_COLORS.magenta,
        bin,
        args,
      })
    }
  }
  return out
}
