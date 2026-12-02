/**
 * The manifest's ENGINE / SCAFFOLD sort (docs/CONCEPTS.md §16, "The shape before the split"): which
 * of a plugin's files become its sealed package when plugins move into packages, and which are
 * copied into the app once as an example domain.
 *
 * Two optional keys in `rocketflare-plugin.json`, beside `paths`:
 *
 *   "scaffold": { "files": [glob…], "tests": [glob…],
 *                 "mounts": { "server": file, "ui": file }, "hashes": { file: sha256 } },
 *   "entries":  { "server": file, "ui": file, "contracts": file, "cli": file }
 *
 * - Everything under `paths` is ENGINE unless `scaffold.files` or `scaffold.tests` matches it.
 * - `mounts` are the only files through which the engine reaches the scaffold: the `ServerPlugin`
 *   index imports its routers from `mounts.server`, the `UiPlugin` index its lazy pages and nav
 *   from `mounts.ui`. Both are scaffold files.
 * - `entries` are what a scaffold file may import from the engine.
 * - `scaffold.hashes` is DERIVED (`pnpm plugin export`): the SHA-256 of each scaffold file as
 *   released, so moving the scaffold into an app later can tell an app's edit from the release.
 *
 * `pluginManifestProblems` fails a key of the wrong TYPE, like any other field; everything else
 * here is a WARNING under `<id>:shape:<kind>:<file>`, since a released plugin cannot satisfy a
 * rule retroactively. A kit older than this one ignores both keys, so a plugin may declare them
 * and still install there. Nothing here changes where a file is installed: `plugin add`, `upgrade`
 * and `remove` read `paths` alone.
 *
 * The checks (`sortProblems`), each a `kind`:
 *
 * - `unsorted`                one per plugin that declares neither key;
 * - `manifest-key`            a key inside `scaffold` / `entries` this kit does not know;
 * - `scaffold-outside-paths`  a scaffold glob, mount or entry that lies outside `paths`;
 * - `scaffold-unmatched`      a scaffold glob that matches no file (a typo sorts it all engine);
 * - `mount`                   a mount file that is missing or is not a scaffold file;
 * - `engine-imports-scaffold` an engine file importing a scaffold file other than a mount;
 * - `scaffold-imports-engine` a scaffold file importing an engine file other than an entry;
 * - `test-sort`               a scaffold test that neither imports a scaffold file nor names one of
 *                             the plugin's own mounts (`/api/<id>`, `/api/hooks/<id>`), or an
 *                             engine test that does either;
 * - `entry`                   an entry file that is missing, is a scaffold file, or re-exports one.
 *
 * Every scaffold route and page being thin is `fat-route` / `fat-page` (`./plugin-shape.mjs`).
 * Pure apart from the parser, which `./surface.mjs` loads on first use.
 */

import { createHash } from 'node:crypto'
import { importSpecifiers, normaliseModulePath, resolveSpecifier } from './surface.mjs'
import { globToRegExp } from './upgrade-lib.mjs'

export const SORT_KINDS = Object.freeze([
  'unsorted',
  'manifest-key',
  'scaffold-outside-paths',
  'scaffold-unmatched',
  'mount',
  'engine-imports-scaffold',
  'scaffold-imports-engine',
  'test-sort',
  'entry',
])

export const SCAFFOLD_KEYS = Object.freeze(['files', 'tests', 'mounts', 'hashes'])
export const MOUNT_KEYS = Object.freeze(['server', 'ui'])
export const ENTRY_KEYS = Object.freeze(['server', 'ui', 'contracts', 'cli'])

const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStrArray = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim() !== '')
const isStr = v => typeof v === 'string' && v.trim() !== ''
const CODE = /\.[cm]?[jt]sx?$/

/** A test file: under a `tests/` directory, or `*.test.*` / `*.spec.*`. */
export const isTestFile = file =>
  /(^|\/)tests\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)

/**
 * The TYPE problems of the two keys, as `pluginManifestProblems` reports every field:
 * `{ field, problem, fix }`. An absent key has none; an unknown sub-key is a warning
 * (`sortProblems`), so a later kit may add one without this kit refusing the manifest.
 */
export function sortManifestProblems(m) {
  const out = []
  const bad = (field, problem, fix) => out.push({ field, problem, fix })
  if (m.scaffold !== undefined) {
    if (!isObj(m.scaffold)) {
      bad(
        'scaffold',
        'declares scaffold as other than an object',
        'set "scaffold" to { "files": [], "tests": [], "mounts": {} } — or delete it: an absent sort is a warning, never a failure'
      )
    } else {
      const s = m.scaffold
      for (const key of ['files', 'tests']) {
        if (s[key] !== undefined && !isStrArray(s[key])) {
          bad(
            `scaffold.${key}`,
            `declares scaffold.${key} as other than an array of globs`,
            `set "scaffold"."${key}" to [] or to globs under "paths"`
          )
        }
      }
      if (s.mounts !== undefined) {
        if (
          !isObj(s.mounts) ||
          MOUNT_KEYS.some(k => s.mounts[k] !== undefined && !isStr(s.mounts[k]))
        ) {
          bad(
            'scaffold.mounts',
            'declares scaffold.mounts as other than { "server"?: "<file>", "ui"?: "<file>" }',
            'name the one file the ServerPlugin index imports its routers from, and the one the UiPlugin index imports its pages and nav from'
          )
        }
      }
      if (s.hashes !== undefined) {
        const valid =
          isObj(s.hashes) &&
          Object.values(s.hashes).every(h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))
        if (!valid) {
          bad(
            'scaffold.hashes',
            'declares scaffold.hashes as other than { "<file>": "<sha256 hex>" }',
            'delete it and re-run `pnpm plugin export` — derived, never hand-written'
          )
        }
      }
    }
  }
  if (m.entries !== undefined) {
    if (
      !isObj(m.entries) ||
      ENTRY_KEYS.some(k => m.entries[k] !== undefined && !isStr(m.entries[k]))
    ) {
      bad(
        'entries',
        'declares entries as other than { "server"?, "ui"?, "contracts"?, "cli"? } of file paths',
        'name the file each half of the scaffold imports the engine through'
      )
    }
  }
  return out
}

/** The scaffold globs, `files` then `tests` (none for an unsorted or malformed manifest). */
function scaffoldGlobs(m) {
  const s = isObj(m.scaffold) ? m.scaffold : {}
  return {
    files: isStrArray(s.files) ? s.files : [],
    tests: isStrArray(s.tests) ? s.tests : [],
  }
}

const matcher = globs => {
  const res = globs.map(g => globToRegExp(g))
  return file => res.some(re => re.test(file))
}

/** Whether a manifest declares the sort at all. */
export const isSorted = m => m?.scaffold !== undefined || m?.entries !== undefined

/**
 * Each file's class under the default rule: `scaffold` when `scaffold.files` or `scaffold.tests`
 * matches it, else `engine`. `files` are repo-relative.
 */
export function classify(manifest, files) {
  const { files: f, tests: t } = scaffoldGlobs(manifest)
  const isScaffold = matcher([...f, ...t])
  return new Map(files.map(file => [file, isScaffold(file) ? 'scaffold' : 'engine']))
}

/** The literal part of a glob before its first wildcard, as a path a `paths` glob can match. */
function globProbe(glob) {
  const at = glob.search(/[*?[{]/)
  if (at === -1) return glob
  return `${glob.slice(0, at)}x`
}

const mountsOf = m =>
  isObj(m.scaffold) && isObj(m.scaffold.mounts)
    ? MOUNT_KEYS.filter(k => isStr(m.scaffold.mounts[k])).map(k => [k, m.scaffold.mounts[k]])
    : []
const entriesOf = m =>
  isObj(m.entries) ? ENTRY_KEYS.filter(k => isStr(m.entries[k])).map(k => [k, m.entries[k]]) : []

/**
 * A module specifier → the plugin file it names, or null (a kit entry, a package, another unit).
 * Extensions and `index` are probed against the plugin's own files.
 */
function pluginFileOf(fileSet, byModule, importer, specifier) {
  const target = resolveSpecifier(importer, specifier)
  if (!target) return null
  if (fileSet.has(target)) return target
  return byModule.get(normaliseModulePath(target)) ?? null
}

/**
 * Every sort finding for one plugin: `{ kind, file, line, problem, fix }`.
 *
 * `manifest`: the parsed plugin manifest. `sources`: `[{ file, text }]` for every file under its
 * `paths` that a host compiles (any tree, tests included; `text` is read only for code).
 * `pluginId` names the mount paths a scaffold test drives.
 */
export function sortProblems(pluginId, manifest, sources, { anchor = null } = {}) {
  const out = []
  const warn = (kind, file, line, problem, fix) => out.push({ kind, file, line, problem, fix })
  const m = isObj(manifest) ? manifest : {}

  if (!isSorted(m)) {
    warn(
      'unsorted',
      anchor ?? `apps/web/src/plugins/${pluginId}/plugin.json`,
      null,
      'does not sort its files into engine and scaffold (no "scaffold" or "entries")',
      'declare "scaffold" (the routes, pages, nav, CLI commands and the tests that drive them, plus the two "mounts") and "entries" (what the scaffold imports the engine through); every other file under "paths" is engine'
    )
    return out
  }
  if (sortManifestProblems(m).length > 0) return out

  const manifestFile = anchor ?? `apps/web/src/plugins/${pluginId}/plugin.json`
  for (const [key, known] of [
    ['scaffold', SCAFFOLD_KEYS],
    ['entries', ENTRY_KEYS],
  ]) {
    for (const k of Object.keys(isObj(m[key]) ? m[key] : {})) {
      if (!known.includes(k)) {
        warn(
          'manifest-key',
          manifestFile,
          null,
          `declares ${key}.${k}, which this kit does not read`,
          `the keys are ${known.join(', ')}; check the spelling`
        )
      }
    }
  }
  const mounts = isObj(m.scaffold?.mounts) ? m.scaffold.mounts : {}
  for (const k of Object.keys(mounts)) {
    if (!MOUNT_KEYS.includes(k)) {
      warn(
        'manifest-key',
        manifestFile,
        null,
        `declares scaffold.mounts.${k}, which this kit does not read`,
        `the keys are ${MOUNT_KEYS.join(', ')}`
      )
    }
  }

  const files = sources.map(s => s.file)
  const fileSet = new Set(files)
  const byModule = new Map()
  for (const f of files) {
    if (CODE.test(f)) byModule.set(normaliseModulePath(f), f)
  }
  const sortClass = classify(m, files)
  const underPaths = matcher(isStrArray(m.paths) ? m.paths : [])
  const { files: scaffoldFiles, tests: scaffoldTests } = scaffoldGlobs(m)

  // 1. Every scaffold glob, mount and entry lies under `paths`, and every glob matches something.
  for (const glob of [...scaffoldFiles, ...scaffoldTests]) {
    if (!underPaths(globProbe(glob))) {
      warn(
        'scaffold-outside-paths',
        glob,
        null,
        `is a scaffold glob outside "paths", so it sorts nothing the plugin installs`,
        'narrow it to a directory or file under one of "paths"'
      )
    } else if (!files.some(f => globToRegExp(glob).test(f))) {
      warn(
        'scaffold-unmatched',
        glob,
        null,
        'is a scaffold glob that matches no file of the plugin, so what it meant to claim is sorted engine',
        'correct the glob, or delete it'
      )
    }
  }
  for (const [kind, list] of [
    ['mount', mountsOf(m)],
    ['entry', entriesOf(m)],
  ]) {
    for (const [, file] of list) {
      if (!underPaths(file)) {
        warn(
          'scaffold-outside-paths',
          file,
          null,
          `is a declared ${kind} outside "paths"`,
          'name a file of the plugin'
        )
      }
    }
  }

  // The import graph inside the plugin.
  const importsOf = new Map()
  for (const s of sources) {
    if (!CODE.test(s.file) || /\.d\.ts$/.test(s.file)) continue
    let specs = []
    try {
      specs = importSpecifiers(s.text, s.file)
    } catch {
      continue
    }
    importsOf.set(
      s.file,
      specs
        .map(sp => ({ ...sp, target: pluginFileOf(fileSet, byModule, s.file, sp.specifier) }))
        .filter(sp => sp.target !== null && sp.target !== s.file)
    )
  }

  const mountFiles = new Set(mountsOf(m).map(([, f]) => f))
  const entryFiles = new Set(entriesOf(m).map(([, f]) => f))
  const isScaffold = f => sortClass.get(f) === 'scaffold'

  // The mounts: present, and scaffold.
  for (const [key, file] of mountsOf(m)) {
    if (!fileSet.has(file)) {
      warn(
        'mount',
        file,
        null,
        `is scaffold.mounts.${key}, and does not exist`,
        'create it, or correct the path'
      )
    } else if (!isScaffold(file)) {
      warn(
        'mount',
        file,
        null,
        `is scaffold.mounts.${key}, and is sorted engine`,
        'add it to "scaffold.files": the mount is the scaffold half of the declaration, and moves with the routes and pages'
      )
    }
  }

  // 6. Each entry exists, is engine, and re-exports no scaffold file.
  for (const [key, file] of entriesOf(m)) {
    if (!fileSet.has(file)) {
      warn(
        'entry',
        file,
        null,
        `is entries.${key}, and does not exist`,
        'create it, or correct the path'
      )
      continue
    }
    if (isScaffold(file)) {
      warn(
        'entry',
        file,
        null,
        `is entries.${key}, and is sorted scaffold`,
        'an entry is the engine side of the door: take it out of "scaffold"'
      )
      continue
    }
    const leaks = (importsOf.get(file) ?? []).filter(i => isScaffold(i.target))
    if (leaks.length > 0) {
      warn(
        'entry',
        file,
        leaks[0].line,
        `is entries.${key}, and imports the scaffold: ${leaks.map(i => i.specifier).join(', ')}`,
        'an entry carries engine code only; move what it re-exports out of the scaffold'
      )
    }
  }

  // 2 and 3: the two directions of the boundary.
  for (const [file, imports] of importsOf) {
    if (isTestFile(file)) continue
    if (isScaffold(file)) {
      const crossing = imports.filter(i => !isScaffold(i.target) && !entryFiles.has(i.target))
      if (crossing.length > 0) {
        warn(
          'scaffold-imports-engine',
          file,
          crossing[0].line,
          `is scaffold, and imports engine files past the entries: ${crossing.map(i => i.specifier).join(', ')}`,
          `import them through one of "entries" (${[...entryFiles].join(', ') || 'none declared'}) — the scaffold reaches the engine only there`
        )
      }
    } else if (!mountFiles.has(file)) {
      const crossing = imports.filter(i => isScaffold(i.target) && !mountFiles.has(i.target))
      if (crossing.length > 0) {
        warn(
          'engine-imports-scaffold',
          file,
          crossing[0].line,
          `is engine, and imports scaffold files: ${crossing.map(i => i.specifier).join(', ')}`,
          'the engine reaches the scaffold only through the two "mounts"; move what it needs into the engine'
        )
      }
    }
  }

  // 4. Tests sit where they will run.
  const ownMounts = new RegExp(
    `['"\`]/api/(?:hooks/)?${pluginId.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(?:[/'"\`?]|$)`
  )
  const isScaffoldTest = matcher(scaffoldTests)
  for (const s of sources) {
    if (!CODE.test(s.file) || !isTestFile(s.file)) continue
    const imports = importsOf.get(s.file) ?? []
    const scaffoldImports = imports.filter(i => isScaffold(i.target) && !isTestFile(i.target))
    const drives = ownMounts.test(s.text)
    if (isScaffoldTest(s.file)) {
      if (scaffoldImports.length === 0 && !drives) {
        warn(
          'test-sort',
          s.file,
          null,
          'is a scaffold test that neither imports a scaffold file nor drives one of the plugin’s routes',
          'move it to the engine tests (out of "scaffold.tests"): it needs no route to run'
        )
      }
      const crossing = imports.filter(
        i => !isScaffold(i.target) && !entryFiles.has(i.target) && !isTestFile(i.target)
      )
      if (crossing.length > 0) {
        warn(
          'scaffold-imports-engine',
          s.file,
          crossing[0].line,
          `is a scaffold test, and imports engine files past the entries: ${crossing.map(i => i.specifier).join(', ')}`,
          'import them through one of "entries", as the scaffold it tests does'
        )
      }
    } else if (scaffoldImports.length > 0 || drives) {
      warn(
        'test-sort',
        s.file,
        scaffoldImports[0]?.line ?? null,
        `is an engine test that ${scaffoldImports.length > 0 ? `imports the scaffold (${scaffoldImports.map(i => i.specifier).join(', ')})` : 'drives one of the plugin’s own routes'}`,
        'move it under "scaffold.tests", or split it: what drives a route is scaffold, what calls a service is engine'
      )
    }
  }
  return out
}

/**
 * `scaffold.hashes`: every scaffold file of the plugin → the SHA-256 of its content, sorted by
 * path. `read(file)` returns a Buffer or string. Null for a manifest with no `scaffold`.
 */
export function scaffoldHashes(manifest, files, read) {
  if (!isObj(manifest?.scaffold)) return null
  const sortClass = classify(manifest, files)
  const out = {}
  for (const file of [...files].sort()) {
    if (sortClass.get(file) !== 'scaffold') continue
    out[file] = createHash('sha256').update(read(file)).digest('hex')
  }
  return out
}

/**
 * The manifest with `scaffold.hashes` replaced by `hashes` (kept last inside `scaffold`), every
 * other key and its order untouched. Returns the manifest itself when it declares no scaffold.
 */
export function withScaffoldHashes(manifest, hashes) {
  if (!isObj(manifest?.scaffold) || hashes === null) return manifest
  const { hashes: _stale, ...rest } = manifest.scaffold
  return { ...manifest, scaffold: { ...rest, hashes } }
}
