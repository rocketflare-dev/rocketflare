/**
 * The dev wiring an installed plugin needs, read from the `dev` block of its manifest (CONCEPTS
 * §16). A plugin never edits a kit file: the kit's tools read every installed plugin's
 * `plugin.json` at start-up and wire what it declares.
 *
 *   "dev": {
 *     "aliases": { "@nivo/heatmap": "ui/lib/stub.tsx" }, // resolve aliases, into the plugin's dir
 *     "processes": [{ "name": "site", "color": "magenta",
 *       "dev":   ["vite", "build", "--watch", "-c", "<pluginDir>/vite.site.config.ts"],
 *       "build": ["vite", "build", "-c", "<pluginDir>/vite.site.config.ts"] }],
 *     "browserPlugins": ["myBrowserPlugin"] // exports of the package's `./build`, each making a Vite plugin
 *   }
 *
 * Readers: `apps/web/vite.config.ts` (aliases, browser plugins), `packages/kit-tools/bin/dev-server.mjs` (the `dev`
 * processes, beside the one dev server), `packages/kit-tools/bin/plugin-builds.mjs` (the `build`
 * steps, run at the end of `pnpm build`). `pnpm plugin check` validates the block with
 * `pluginDevProblems` and names a retired field with `pluginDevWarnings`. `<pluginDir>` is the
 * plugin's directory relative to `apps/web`, whichever way it is installed.
 *
 * Retired in 1.0: `proxy` and `siteHosts`. The Worker runs inside Vite (`@cloudflare/vite-plugin`),
 * so there is no second server to forward to: a plugin's routes are its `apiPrefixes`, which the
 * tomls' `run_worker_first` already sends to the Worker; what a `dev.processes` build writes under
 * `dist/ui` is served by `servePluginBuilds` (`src/setup/dev-worker.mjs`); and Vite answers any
 * `*.localhost` host itself. A manifest that still declares either is read without it, with a
 * warning, and `pnpm plugin export` drops it.
 *
 * `node:` modules only — Vite loads this before anything else, and the dev scripts run
 * it with no install beyond the kit's own.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** Where an installed plugin lives, relative to `apps/web`. */
export const PLUGINS_DIR = 'src/plugins'

/** The token a process argument uses for the plugin's directory, relative to `apps/web`. */
export const PLUGIN_DIR_TOKEN = '<pluginDir>'

/** The `dev` fields a kit before 1.0 read and this one ignores (with a warning). */
export const RETIRED_DEV_FIELDS = Object.freeze(['proxy', 'siteHosts'])

/** The colours a dev process may print its prefix in (dev-server.mjs). */
export const DEV_PROCESS_COLORS = Object.freeze({
  magenta: '\u001b[35m',
  cyan: '\u001b[36m',
  yellow: '\u001b[33m',
  blue: '\u001b[94m',
  green: '\u001b[92m',
})

/** Names the dev stack already uses for its own children and its colour table. */
const RESERVED_PROCESS_NAMES = ['web', 'api', 'ui', 'dim', 'red', 'reset']
const PROCESS_NAME_RE = /^[a-z][a-z0-9-]{0,23}$/
const EXPORT_NAME_RE = /^[A-Za-z_$][\w$]*$/

/**
 * What a browser plugin may have: hooks that run for one environment at a time, so that the kit can keep
 * them to the browser's. `config` and the server hooks see the whole build, the Worker's too.
 */
export const BROWSER_PLUGIN_HOOKS = Object.freeze([
  'buildStart',
  'resolveId',
  'resolveDynamicImport',
  'load',
  'transform',
  'moduleParsed',
  'buildEnd',
  'renderChunk',
  'generateBundle',
])
const BROWSER_PLUGIN_FIELDS = ['name', 'enforce', 'apply', 'applyToEnvironment']

const BIN_RE = /^[a-z0-9@][a-z0-9._-]*$/i

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStrArray = v => Array.isArray(v) && v.every(s => typeof s === 'string')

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
        fix: 'set "dev" to { "aliases": {}, "processes": [] }',
      },
    ]
  }
  const known = ['aliases', 'processes', 'browserPlugins']
  for (const key of Object.keys(dev).filter(
    k => !known.includes(k) && !RETIRED_DEV_FIELDS.includes(k)
  )) {
    bad(key, `is not a dev field (${known.join(', ')})`, `remove "dev"."${key}"`)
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

  if (dev.browserPlugins !== undefined) {
    const names = dev.browserPlugins
    if (!isStrArray(names) || names.some(n => !EXPORT_NAME_RE.test(n))) {
      bad(
        'browserPlugins',
        'declares browserPlugins as other than a list of export names',
        'name functions the package exports from its "./build": ["myBrowserPlugin"]'
      )
    } else if (new Set(names).size < names.length) {
      bad('browserPlugins', 'names a browser plugin twice', 'name each once')
    }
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
 * The warnings for a `dev` block's retired fields, as `{ field, problem, fix }`: what a kit before
 * 1.0 read (`proxy`, `siteHosts`), ignored here and dropped by `pnpm plugin export`.
 */
export function pluginDevWarnings(dev) {
  if (!isObj(dev)) return []
  return RETIRED_DEV_FIELDS.filter(k => dev[k] !== undefined).map(k => ({
    field: `dev.${k}`,
    problem:
      k === 'proxy'
        ? 'declares proxy, which this kit ignores: the Worker runs inside Vite, so there is no dev proxy (a route is an apiPrefixes entry; a built asset directory under dist/ui is served as it is)'
        : 'declares siteHosts, which this kit ignores: Vite answers *.localhost hosts itself and the Worker sees each request whole',
    fix: '`pnpm plugin export` drops it; the plugin’s next release ships without it',
  }))
}

/** `dev` without its retired fields. */
export function withoutRetiredDevFields(dev) {
  if (!isObj(dev)) return dev
  return Object.fromEntries(Object.entries(dev).filter(([k]) => !RETIRED_DEV_FIELDS.includes(k)))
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
      // A retired field is left out, never a reason to drop the rest of the block.
      dev:
        isObj(m.dev) && pluginDevProblems(m.dev).length === 0 ? withoutRetiredDevFields(m.dev) : {},
    })
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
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

/**
 * Where a plugin's browser plugins are: the file its `package.json` exports as `./build`, or the problem.
 * `src/build.ts` and nothing else, so that the upgrade's list of files that run code can name it
 * (`src/upgrade/runs-code.mjs`). `packageDir` is absolute.
 */
export function browserPluginModule(packageDir) {
  let exported
  try {
    exported = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')).exports
  } catch {
    return { problem: 'it is not a plugin package, and only a package has a "./build" export' }
  }
  const target = exported?.['./build']
  const rel = typeof target === 'string' ? target : target?.default
  if (!rel) return { problem: 'its package.json exports no "./build"' }
  if (!/^\.\/src\/build\.(ts|mts|js|mjs)$/.test(rel)) {
    return { problem: `its "./build" is ${rel}, not ./src/build.ts` }
  }
  const file = path.join(packageDir, rel)
  return existsSync(file) ? { file } : { problem: `its "./build" is ${rel}, which does not exist` }
}

/**
 * The names in `names` that `source` does not export, read without running it: `pnpm plugin check` looks at
 * packages whose dependencies are not installed.
 */
export function missingBrowserPlugins(source, names) {
  return names.filter(name => {
    const own = new RegExp(
      `\\bexport\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${escaped(name)}(?![\\w$])`
    )
    const listed = [...source.matchAll(/\bexport\s*\{([^}]*)\}/g)].some(([, list]) =>
      list.split(',').some(
        one =>
          one
            .trim()
            .split(/\s+as\s+/)
            .at(-1) === name
      )
    )
    return !own.test(source) && !listed
  })
}
const escaped = text => text.replace(/[$]/g, '\\$&')

/** `made` kept to the browser's environment, or an error that says what is wrong with it. */
function browserOnly(made, { id, name }) {
  const refuse = why => {
    throw new Error(`plugin ${id}: "dev"."browserPlugins" names ${name}, ${why}`)
  }
  if (!isObj(made) || typeof made.name !== 'string' || made.name === '') {
    refuse('which does not return a Vite plugin ({ name, … })')
  }
  const other = Object.keys(made).filter(
    key =>
      made[key] !== undefined &&
      !BROWSER_PLUGIN_FIELDS.includes(key) &&
      !BROWSER_PLUGIN_HOOKS.includes(key)
  )
  if (other.length > 0) {
    refuse(
      `which has ${other.join(', ')}. A browser plugin has only ${BROWSER_PLUGIN_HOOKS.join(', ')}: the others reach the Worker's build too`
    )
  }
  return {
    ...made,
    applyToEnvironment(environment) {
      if (environment.config.consumer !== 'client') return false
      const applies = made.applyToEnvironment?.(environment) ?? true
      // Vite would take a plugin here, and nothing above has looked at that one.
      return typeof applies === 'boolean'
        ? applies
        : refuse('whose applyToEnvironment answers something else than true or false')
    },
  }
}

/**
 * The Vite plugins the installed plugins add to the browser's build and dev server
 * (`dev.browserPlugins`): each export is called with `{ webDir }`. The kit keeps them to the browser's
 * environment, whatever they ask for: the Worker is never built through a plugin's code. A promise, which
 * Vite's `plugins` takes; one that cannot be loaded stops Vite and says why.
 */
export async function browserPlugins(plugins, { webDir }) {
  const out = []
  for (const { id, dir, dev } of plugins) {
    const names = dev.browserPlugins ?? []
    if (names.length === 0) continue
    const { file, problem } = browserPluginModule(path.resolve(webDir, dir))
    if (problem) throw new Error(`plugin ${id} declares "dev"."browserPlugins", but ${problem}`)
    const module = await import(pathToFileURL(file).href)
    for (const name of names) {
      if (typeof module[name] !== 'function') {
        throw new Error(
          `plugin ${id}: "dev"."browserPlugins" names ${name}, which its "./build" does not export as a function`
        )
      }
      out.push(browserOnly(await module[name]({ webDir }), { id, name }))
    }
  }
  return out
}
