/**
 * Where a kit package's file is, wherever the package is: in place in the app's tree today, or in
 * its own folder (`packages/<id>/src/`) once it has moved. A test or a script that reads a kit
 * file names it by its package and its subpath (`kit-ui/styles/kit.css`,
 * `kit-core/db/client`), never by a path it computes, so moving the package needs no edit to it.
 *
 *   kitFile('kit-ui/styles/kit.css')      → 'apps/web/src/ui/styles/kit.css' (in place)
 *                                           'packages/kit-ui/src/styles/kit.css' (moved)
 *   kitFile('kit-core/db/client')          → the module file, `.ts`/`.tsx`/`/index.ts` probed
 *   kitDir('kit-ui/components/shared')     → the folder, when it is one folder today too
 *   kitFiles('kit-contracts/registry', { match }) → every file under it, recursively
 *
 * A key is `<package>/<subpath>`; the subpath is the file's name inside the package, as the
 * package will export it (`@rocketflare/kit-core/db/client`). A module is named without its
 * extension; any other file (`.css`, `.json`) with it. Paths returned are repo-relative, with `/`.
 *
 * **Moved or in place.** A package whose folder holds a `package.json` has moved: its files are
 * under `packages/<id>/src/` and nowhere else. A package that has not moved is found through a
 * table of where its files sit today: `kit-files-in-place.json` beside this file for the packages
 * the layout places file by file (each file's path under `src/` → its path today), and
 * `IN_PLACE_ROOTS`, folder roots with the subpath prefix each gives, for the packages placed by
 * folder. The kit repository generates the table from its package map and checks that both place
 * every package file at its subpath, and that every key a test or script names resolves to a file
 * of that package, or to a folder holding all of the package's files under that subpath and naming
 * every other package with files there (`kitFiles`). Both go once every package has moved.
 *
 * Throws on a key that names nothing: a stale key stops its reader rather than letting a guard
 * pass over nothing.
 */

import fs from 'node:fs'
import path from 'node:path'
import { PACKAGE_SCOPE } from './source-roots.mjs'
import { resolveSpecifier } from './surface.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../..')

/** The twelve kit packages, lowest first: the ids a key may start with. */
export const KIT_PACKAGE_IDS = Object.freeze([
  'kit-contracts',
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-ui',
  'kit-sdk',
  'kit-cli',
  'kit-tools',
  'kit-testkit',
  'kit-evals',
])

/**
 * Where the files of each package placed by folder sit before it moves: `[folder, subpath
 * prefix]` pairs. A file `<folder><rest>` is at subpath `<prefix><rest>` in its package.
 */
export const IN_PLACE_ROOTS = Object.freeze({
  'kit-tools': [
    ['scripts/', ''],
    ['apps/web/scripts/', 'web/'],
  ],
  'kit-testkit': [
    ['apps/web/tests/kit/', ''],
    ['apps/web/tests/', ''],
  ],
  'kit-evals': [['apps/evals/kit/', '']],
})

/** The table's file, beside this one. */
export const IN_PLACE_TABLE = 'scripts/lib/kit-files-in-place.json'

/**
 * Where each file of the packages placed file by file sits before its package moves:
 * `{ [id]: { [path under src/]: repo path today } }`. Generated in the kit repository; read once.
 */
export const IN_PLACE_FILES = Object.freeze(
  JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'kit-files-in-place.json'), 'utf8'))
    .packages
)

/** The extensions a module key is probed with, in order, as a package subpath resolves. */
const MODULE_PROBES = [
  '.ts',
  '.tsx',
  '.mts',
  '.mjs',
  '.d.ts',
  '/index.ts',
  '/index.tsx',
  '/index.mts',
  '/index.mjs',
]

const posix = p => p.split(path.sep).join('/')

/** `'kit-core/db/client'` → `{ id: 'kit-core', subpath: 'db/client' }`; `'kit-ui'` → subpath ''. */
export function parseKitKey(key) {
  if (typeof key !== 'string') throw new Error(`kit-files: a key is a string, got ${key}`)
  const clean = (key.startsWith(PACKAGE_SCOPE) ? key.slice(PACKAGE_SCOPE.length) : key).replace(
    /\/+$/,
    ''
  )
  const slash = clean.indexOf('/')
  const id = slash === -1 ? clean : clean.slice(0, slash)
  const subpath = slash === -1 ? '' : clean.slice(slash + 1).replace(/^\.\//, '')
  if (!KIT_PACKAGE_IDS.includes(id))
    throw new Error(`kit-files: ${key} names no kit package (${id})`)
  return { id, subpath: subpath === '.' ? '' : subpath }
}

/** True when package `id` has its own folder with a `package.json` in `repoRoot`. */
export function kitPackageMoved(id, { repoRoot = REPO_ROOT } = {}) {
  return fs.existsSync(path.join(repoRoot, 'packages', id, 'package.json'))
}

/**
 * Where package `id`'s subpath `subpath` may be, repo-relative, before probing: under the
 * package's own `src/` once it has moved, else under each in-place root whose prefix the subpath
 * starts with, the longest folder first (the order the package map places a file by). Empty for a
 * package the table places, before it moves: `tablePaths` reads those.
 */
export function kitCandidates(id, subpath, { repoRoot = REPO_ROOT } = {}) {
  if (kitPackageMoved(id, { repoRoot })) {
    return [`packages/${id}/src${subpath === '' ? '' : `/${subpath}`}`]
  }
  const out = []
  const roots = [...(IN_PLACE_ROOTS[id] ?? [])].sort((a, b) => b[0].length - a[0].length)
  for (const [from, prefix] of roots) {
    if (subpath === '' && prefix === '') out.push(from.replace(/\/$/, ''))
    else if (`${subpath}/`.startsWith(prefix)) {
      const rest = subpath.slice(prefix.length)
      out.push(`${from}${rest}`.replace(/\/$/, ''))
    }
  }
  return [...new Set(out)]
}

/** True when package `id` is placed by the table and has not moved. */
const inTable = (id, repoRoot) => id in IN_PLACE_FILES && !kitPackageMoved(id, { repoRoot })

/** The table's rows of package `id` under folder `subpath` (`''`: all), as `[path, today]`. */
const tableRows = (id, subpath) =>
  Object.entries(IN_PLACE_FILES[id] ?? {}).filter(
    ([rel]) => subpath === '' || rel.startsWith(`${subpath}/`)
  )

const isFile = abs => fs.statSync(abs, { throwIfNoEntry: false })?.isFile() ?? false
const isDir = abs => fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory() ?? false

/**
 * The repo-relative file `key` names: the file itself when the key has its extension, else the
 * module, probed as a package subpath resolves (`x.ts`, `x.tsx`… then `x/index.ts`…). In place,
 * the first root that holds it wins, as the package map places a file by its longest root.
 */
export function kitFile(key, { repoRoot = REPO_ROOT } = {}) {
  const { id, subpath } = parseKitKey(key)
  const probes = subpath === '' ? MODULE_PROBES.filter(p => p.startsWith('/')) : MODULE_PROBES
  if (inTable(id, repoRoot)) {
    const rows = IN_PLACE_FILES[id]
    for (const probe of subpath === '' ? probes : ['', ...probes]) {
      const rel = `${subpath}${probe}`.replace(/^\//, '')
      const today = rows[rel]
      if (today && isFile(path.join(repoRoot, today))) return today
    }
    throw new Error(`kit-files: ${key} names no file`)
  }
  for (const base of kitCandidates(id, subpath, { repoRoot })) {
    for (const probe of subpath === '' ? probes : ['', ...probes]) {
      const f = `${base}${probe}`
      if (isFile(path.join(repoRoot, f))) return f
    }
  }
  throw new Error(`kit-files: ${key} names no file`)
}

/**
 * The repo-relative folder `key` names (`kit-ui` is the package's source root). In place, the
 * first root that holds the folder wins, as for a file. For a package the table places, the key
 * must be one folder today as well: every file under it sits under one folder with the same path
 * below it. A folder the layout gathers from several (`kit-core/org`) is not, and throws: list
 * its files with `kitFiles`, which reads the table.
 */
export function kitDir(key, { repoRoot = REPO_ROOT } = {}) {
  const { id, subpath } = parseKitKey(key)
  if (inTable(id, repoRoot)) {
    const rows = tableRows(id, subpath)
    const dirs = new Set(
      rows.map(([rel, today]) => {
        const below = subpath === '' ? rel : rel.slice(subpath.length + 1)
        return today.endsWith(`/${below}`) ? today.slice(0, -below.length - 1) : null
      })
    )
    const [dir] = dirs
    if (rows.length > 0 && dirs.size === 1 && dir && isDir(path.join(repoRoot, dir))) return dir
    throw new Error(
      rows.length === 0
        ? `kit-files: ${key} names no folder`
        : `kit-files: ${key} is not one folder until ${id} moves: list its files with kitFiles`
    )
  }
  const found = kitCandidates(id, subpath, { repoRoot }).find(d => isDir(path.join(repoRoot, d)))
  if (!found) throw new Error(`kit-files: ${key} names no folder`)
  return found
}

/**
 * Every file under the folder `key` names, recursively, repo-relative and sorted. `match` filters
 * by the path (a RegExp or a predicate). For a package the table places, before it moves, the
 * package's own files under that subpath, wherever they sit today; once it moves, every file in
 * its folder. When another package has files in the same folder (in place, or both moved), `key`
 * is a list naming each, so the listing is the same before and after the move. For a package
 * placed by folder roots, the app's own files in a folder it shares with the package in place are
 * listed until the package moves and not after: a guard that means them reads their folder by its
 * path as well.
 */
export function kitFiles(key, { repoRoot = REPO_ROOT, match } = {}) {
  const keep =
    match instanceof RegExp ? f => match.test(f) : typeof match === 'function' ? match : () => true
  const walk = rel =>
    fs
      .readdirSync(path.join(repoRoot, rel), { withFileTypes: true })
      .filter(e => e.name !== 'node_modules' && e.name !== '.DS_Store')
      .flatMap(e => (e.isDirectory() ? walk(`${rel}/${e.name}`) : [`${rel}/${e.name}`]))
  const listed = (Array.isArray(key) ? key : [key]).flatMap(k => {
    const { id, subpath } = parseKitKey(k)
    if (!inTable(id, repoRoot)) return walk(kitDir(k, { repoRoot }))
    const rows = tableRows(id, subpath)
      .map(([, today]) => today)
      .filter(f => isFile(path.join(repoRoot, f)))
    if (rows.length === 0) throw new Error(`kit-files: ${k} names no folder`)
    return rows
  })
  return [...new Set(listed)].map(posix).filter(keep).sort()
}

/**
 * The key of a kit package's file, the inverse of `kitFile`: `<package>/<path under src/>` with
 * its extension (`'apps/web/src/db/schema/tenants.ts'` → `'kit-core/org/tables/tenants.ts'` in
 * place, and the same key once moved), or null when no package places the file. A guard that
 * picks files by where they sit in their package (`/tables/`) reads this, so the pick is the same
 * before and after the move.
 */
export function kitKeyOf(file, { repoRoot = REPO_ROOT } = {}) {
  const moved = /^packages\/(kit-[a-z-]+)\/src\/(.+)$/.exec(file)
  if (moved && KIT_PACKAGE_IDS.includes(moved[1]) && kitPackageMoved(moved[1], { repoRoot })) {
    return `${moved[1]}/${moved[2]}`
  }
  for (const id of KIT_PACKAGE_IDS) {
    if (inTable(id, repoRoot)) {
      const hit = Object.entries(IN_PLACE_FILES[id]).find(([, today]) => today === file)
      if (hit) return `${id}/${hit[0]}`
    } else if (!kitPackageMoved(id, { repoRoot })) {
      const roots = [...(IN_PLACE_ROOTS[id] ?? [])].sort((a, b) => b[0].length - a[0].length)
      const root = roots.find(([from]) => file.startsWith(from))
      if (root) return `${id}/${root[1]}${file.slice(root[0].length)}`
    }
  }
  return null
}

/** The text of the file `key` names. */
export function readKitFile(key, { repoRoot = REPO_ROOT } = {}) {
  return fs.readFileSync(path.join(repoRoot, kitFile(key, { repoRoot })), 'utf8')
}

/**
 * The repo-relative file `specifier` names when `importer` (repo-relative) imports it, or null for
 * a third-party name or one that names no file: relative paths, the app's aliases and
 * `@rocketflare/shared/…` as `./surface.mjs` resolves them, and a kit package by name through its
 * `exports` when it has a `package.json` (`@rocketflare/kit-ui/styles.css`), else by the entry
 * rule. A guard that compares what a file imports compares the targets, so a specifier rewritten
 * by the move still names the same file.
 */
export function importTarget(importer, specifier, { repoRoot = REPO_ROOT } = {}) {
  const exported = exportedFile(specifier, repoRoot)
  if (exported) return exported
  const base = resolveSpecifier(importer, specifier)
  if (!base) return null
  for (const probe of ['', ...MODULE_PROBES]) {
    if (isFile(path.join(repoRoot, `${base}${probe}`))) return `${base}${probe}`
  }
  return null
}

/** `@rocketflare/kit-x/sub` through `packages/kit-x/package.json` `exports`, or null. */
function exportedFile(specifier, repoRoot) {
  if (!specifier.startsWith(PACKAGE_SCOPE)) return null
  const m = /^(kit-[a-z-]+)(?:\/(.+))?$/.exec(specifier.slice(PACKAGE_SCOPE.length))
  if (!m) return null
  const manifest = path.join(repoRoot, 'packages', m[1], 'package.json')
  if (!isFile(manifest)) return null
  const target = JSON.parse(fs.readFileSync(manifest, 'utf8')).exports?.[m[2] ? `./${m[2]}` : '.']
  return typeof target === 'string' ? path.posix.join('packages', m[1], target) : null
}

/**
 * A list a guard keeps may mix kit files and the app's: `entry` is a kit key (`kit-core/db/client`)
 * or a repo-relative path of the app's own (`apps/web/src/api/routes/agents.ts`). The file it
 * names, repo-relative; throws when it names none.
 */
export function fileOf(entry, { repoRoot = REPO_ROOT } = {}) {
  const bare = entry.startsWith(PACKAGE_SCOPE) ? entry.slice(PACKAGE_SCOPE.length) : entry
  if (/^kit-[a-z-]+(?:\/|$)/.test(bare)) return kitFile(entry, { repoRoot })
  if (!isFile(path.join(repoRoot, entry))) throw new Error(`kit-files: ${entry} names no file`)
  return entry
}
