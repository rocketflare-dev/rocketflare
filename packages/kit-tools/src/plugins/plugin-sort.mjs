/**
 * The manifest's ENGINE / SCAFFOLD sort (docs/CONCEPTS.md §16, "The shape before the split"): which
 * of a plugin's files become its sealed package when plugins move into packages, and which are
 * copied into the app once as an example domain.
 *
 * Two optional keys in `rocketflare-plugin.json`, beside `paths`:
 *
 *   "scaffold": { "files": [glob…], "tests": [glob…],
 *                 "assembly": { "server": file, "ui": file, "cli": file },
 *                 "mounts": { "server": file, "ui": file } },
 *   "entries":  { "server": file, "ui": file, "contracts": file, "cli": file }
 *
 * Each entry is one file or a list of files (`"ui": ["…/ui/public.ts", "…/ui/charts.ts"]`): a
 * light page and a heavy one can each import the engine through their own door, so the light one
 * never loads the heavy one's module-init. A single string stays valid.
 *
 * - Everything under `paths` is ENGINE unless `scaffold.files` or `scaffold.tests` matches it.
 * - `assembly` (the current shape) names the scaffold files that put the plugin together: the
 *   scaffold's `server.ts` imports the engine's unit and attaches its routers (`withRoutes` from
 *   `@rocketflare/kit-sdk/assembly`), `ui.ts` its pages and nav (`withPages`), and the plugin's
 *   barrel lines import those files. An assembly file is scaffold whether or not a glob matches it,
 *   and is the one file allowed to import both halves. The engine then imports NO scaffold file:
 *   the boundary check fails one that does (`engine-imports-scaffold` in `./internal/units.mjs`,
 *   which `plugin check` and the host's `units.test.ts` both run).
 * - `mounts` (the shape before it, still read) are the files through which the engine reaches the
 *   scaffold: the `ServerPlugin` index imports its routers from `mounts.server`, the `UiPlugin`
 *   index its lazy pages and nav from `mounts.ui`. Both are scaffold files. A plugin of this shape
 *   loads as before, with one `no-assembly` warning naming the assembly files to create.
 * - `entries` are what a scaffold file may import from the engine.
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
 * - `mount`                   a mount file that is missing or is not a scaffold file, or one
 *                             declared beside an assembly;
 * - `assembly`                an assembly file that is missing or outside `paths`;
 * - `no-assembly`             one per plugin whose engine imports its routes and pages through
 *                             `mounts`: names the assembly files that turn the import around;
 * - `engine-imports-scaffold` an engine file importing a scaffold file other than a mount (a plugin
 *                             with an assembly: the boundary check's failure, not reported here);
 * - `scaffold-imports-engine` a scaffold file importing an engine file other than an entry;
 * - `test-sort`               a scaffold test that neither imports a scaffold file nor REQUESTS one
 *                             of the plugin's scaffold routes — hands the path to a call that is
 *                             not an assertion (`requestedPaths`) — or an engine test that does
 *                             either. A route is scaffold when its router file is (`mountTable`:
 *                             `mounts` / `publicMounts` tuples, then `/api/<id>`, `/api/hooks/<id>`
 *                             and `apiPrefixes` by default); a UI test is sorted by its imports;
 * - `entry`                   an entry file that is missing, is a scaffold file, or re-exports one.
 *
 * Every scaffold route and page being thin is `fat-route` / `fat-page` (`./plugin-shape.mjs`).
 * Pure apart from the parser, which `./surface.mjs` loads on first use.
 */

import { globToRegExp } from '../upgrade/internal/upgrade-lib.mjs'
import {
  importSpecifiers,
  normaliseModulePath,
  parseProgram,
  resolveSpecifier,
} from './internal/surface.mjs'

export const SORT_KINDS = Object.freeze([
  'unsorted',
  'manifest-key',
  'scaffold-outside-paths',
  'scaffold-unmatched',
  'mount',
  'assembly',
  'no-assembly',
  'engine-imports-scaffold',
  'scaffold-imports-engine',
  'test-sort',
  'entry',
])

export const SCAFFOLD_KEYS = Object.freeze(['files', 'tests', 'assembly', 'mounts'])
export const MOUNT_KEYS = Object.freeze(['server', 'ui'])
/** The halves an assembly file may put together, each the file one barrel line imports. */
export const ASSEMBLY_KEYS = Object.freeze(['server', 'ui', 'cli'])
export const ENTRY_KEYS = Object.freeze(['server', 'ui', 'contracts', 'cli'])

const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStrArray = v => Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim() !== '')
const isStr = v => typeof v === 'string' && v.trim() !== ''
/** An entry: one file, or a non-empty list of files. */
const isEntryValue = v => isStr(v) || (isStrArray(v) && v.length > 0)
const CODE = /\.[cm]?[jt]sx?$/

/** A test file: under a `tests/` directory, or `*.test.*` / `*.spec.*`. */
export const isTestFile = file =>
  /(^|\/)tests\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)

/**
 * A UI test: under a `tests/ui/` directory, or a `.test.tsx` / `.spec.tsx`. Sorted by the files it
 * imports (renders), never by the paths it names: its network is a stub.
 */
export const isUiTest = file =>
  /(^|\/)tests\/ui\//.test(file) || /\.(test|spec)\.[cm]?tsx$/.test(file)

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
      if (s.assembly !== undefined) {
        if (
          !isObj(s.assembly) ||
          ASSEMBLY_KEYS.some(k => s.assembly[k] !== undefined && !isStr(s.assembly[k]))
        ) {
          bad(
            'scaffold.assembly',
            'declares scaffold.assembly as other than { "server"?: "<file>", "ui"?: "<file>", "cli"?: "<file>" }',
            'name the scaffold file each barrel line imports: the one that calls withRoutes (server), the one that calls withPages (ui)'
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
    }
  }
  if (m.entries !== undefined) {
    if (
      !isObj(m.entries) ||
      ENTRY_KEYS.some(k => m.entries[k] !== undefined && !isEntryValue(m.entries[k]))
    ) {
      bad(
        'entries',
        'declares entries as other than { "server"?, "ui"?, "contracts"?, "cli"? }, each a file path or a non-empty list of them',
        'name the file (or files) each half of the scaffold imports the engine through'
      )
    }
  }
  return out
}

/** What each assembly file does, for a fix line. */
const ASSEMBLY_HOW = Object.freeze({
  server:
    "export the unit as withRoutes(<engine's ServerPlugin>, { mounts, publicMounts }) from '@rocketflare/kit-sdk/assembly'",
  ui: "export the unit as withPages(<engine's UI half>, { routes, nav, … }) from '@rocketflare/kit-sdk/ui-wiring'",
  cli: 'export the CliPlugin the CLI barrel lists',
})

/** The plugin's web directory, where its assembly files go: the anchor's, else the default. */
function pluginWebDir(m, pluginId) {
  const anchor = isStr(m.anchor) ? m.anchor : null
  if (anchor?.startsWith('apps/web/src/plugins/')) return anchor.slice(0, anchor.lastIndexOf('/'))
  return `apps/web/src/plugins/${pluginId}`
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
 * matches it or it is a declared assembly file, else `engine`. `files` are repo-relative.
 */
export function classify(manifest, files) {
  const { files: f, tests: t } = scaffoldGlobs(manifest)
  const isScaffold = matcher([...f, ...t])
  const assembly = new Set(assemblyFiles(manifest))
  return new Map(
    files.map(file => [file, isScaffold(file) || assembly.has(file) ? 'scaffold' : 'engine'])
  )
}

/** The declared assembly as `[key, file]` (none for a plugin of the older shape). */
export const assemblyOf = m =>
  isObj(m?.scaffold) && isObj(m.scaffold.assembly)
    ? ASSEMBLY_KEYS.filter(k => isStr(m.scaffold.assembly[k])).map(k => [k, m.scaffold.assembly[k]])
    : []

/** The declared assembly files. */
export const assemblyFiles = m => assemblyOf(m).map(([, f]) => f)

/** Whether a plugin declares an assembly: its engine imports no scaffold file. */
export const hasAssembly = m => assemblyOf(m).length > 0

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
/** Every declared entry as `[key, file]`, a listed entry once per file. */
const entriesOf = m =>
  isObj(m.entries)
    ? ENTRY_KEYS.filter(k => isEntryValue(m.entries[k])).flatMap(k =>
        (Array.isArray(m.entries[k]) ? m.entries[k] : [m.entries[k]]).map(f => [k, f])
      )
    : []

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
      'declare "scaffold" (the routes, pages, nav, CLI commands and the tests that drive them, plus the "assembly" files that attach them to the engine) and "entries" (what the scaffold imports the engine through); every other file under "paths" is engine'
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
  const assemblyKeys = isObj(m.scaffold?.assembly) ? m.scaffold.assembly : {}
  for (const k of Object.keys(assemblyKeys)) {
    if (!ASSEMBLY_KEYS.includes(k)) {
      warn(
        'manifest-key',
        manifestFile,
        null,
        `declares scaffold.assembly.${k}, which this kit does not read`,
        `the keys are ${ASSEMBLY_KEYS.join(', ')}`
      )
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
  // A package's manifest declares no `paths`: its files are the package and the scaffold folders
  // its globs name (`pnpm plugin convert` records them on the surface), so nothing lies outside.
  const underPaths =
    typeof m.package === 'string' && !isStrArray(m.paths)
      ? () => true
      : matcher(isStrArray(m.paths) ? m.paths : [])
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
    ['assembly', assemblyOf(m)],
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

  const assembled = hasAssembly(m)
  const assemblySet = new Set(assemblyFiles(m))
  const mountFiles = new Set(mountsOf(m).map(([, f]) => f))
  const entryFiles = new Set(entriesOf(m).map(([, f]) => f))
  const isScaffold = f => sortClass.get(f) === 'scaffold'

  // The assembly: present. The one file allowed to import both halves (below).
  for (const [key, file] of assemblyOf(m)) {
    if (!fileSet.has(file)) {
      warn(
        'assembly',
        file,
        null,
        `is scaffold.assembly.${key}, and does not exist`,
        `create it (${ASSEMBLY_HOW[key]}), or correct the path`
      )
    }
  }
  if (assembled) {
    for (const [key, file] of mountsOf(m)) {
      warn(
        'mount',
        file,
        null,
        `is scaffold.mounts.${key}, and the plugin declares scaffold.assembly: its engine imports no scaffold file, so there is no mount`,
        'delete "scaffold.mounts" from the manifest'
      )
    }
  }

  // The mounts: present, and scaffold.
  for (const [key, file] of assembled ? [] : mountsOf(m)) {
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

  // The older shape: the engine reaches its routes and pages through `mounts`. It loads as before;
  // one warning names the files that turn the import around.
  if (!assembled) {
    const reached = mountsOf(m).filter(([, mount]) =>
      [...importsOf].some(
        ([file, imports]) =>
          !isTestFile(file) && !isScaffold(file) && imports.some(i => i.target === mount)
      )
    )
    if (reached.length > 0) {
      const dir = pluginWebDir(m, pluginId)
      const create = reached.map(([key]) => `${dir}/${key === 'server' ? 'server' : 'ui'}.ts`)
      warn(
        'no-assembly',
        manifestFile,
        null,
        `has its engine import its routes and pages (${reached.map(([, f]) => f).join(', ')}), so the engine cannot be sealed without them`,
        `turn the import around: create ${create.join(' and ')} (${reached.map(([key]) => ASSEMBLY_HOW[key]).join('; ')}), declare them as "scaffold.assembly", take the routes and pages out of the engine and drop "scaffold.mounts"; the barrel lines then import the assembly. A plugin whose engine still holds ui/index.ts renames it first, so that ./ui names one file`
      )
    }
  }

  // 2 and 3: the two directions of the boundary.
  for (const [file, imports] of importsOf) {
    if (isTestFile(file)) continue
    // The assembly is the one file that imports both halves.
    if (assemblySet.has(file)) continue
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
    } else if (!mountFiles.has(file) && !assembled) {
      // With an assembly this is the boundary check's failure (`./internal/units.mjs`).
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

  // 4. Tests sit where they will run. A test drives a route when it REQUESTS one of the plugin's
  // own mounts (`requestedPaths`): a mount path that only appears as data — an assertion about the
  // declaration, a test title, a comment, a fetch stub's key — drives nothing. A UI test
  // (`isUiTest`) is sorted by what it renders, i.e. imports, alone: one that renders an engine
  // component and stubs `fetch` for the path its engine hook calls is an engine test.
  //
  // Which of the plugin's own paths are scaffold routes is decided by where the ROUTER lives
  // (`mountTable`): a path whose router file is engine (a query surface the engine's index mounts
  // itself, under one of `apiPrefixes`) is driven by an engine test.
  const routes = mountTable(pluginId, m, sources, { fileSet, byModule, sortClass })
  const mountOf = path =>
    routes
      .filter(t => underMount(path, t.prefix))
      .sort((a, b) => b.prefix.length - a.prefix.length)[0] ?? null
  const isScaffoldTest = matcher(scaffoldTests)
  const testSources = sources.filter(s => CODE.test(s.file) && isTestFile(s.file))
  const support = testSupportClasses(testSources, importsOf, isScaffoldTest)
  for (const s of testSources) {
    const imports = importsOf.get(s.file) ?? []
    const scaffoldImports = imports.filter(i => isScaffold(i.target) && !isTestFile(i.target))
    const drives = isUiTest(s.file)
      ? undefined
      : requestedPaths(s.text, s.file).find(r => mountOf(r.path)?.sort === 'scaffold')
    const supportClass = support.supportFiles.has(s.file)
      ? (support.classOf.get(s.file) ?? (isScaffoldTest(s.file) ? 'scaffold' : 'engine'))
      : undefined
    // An engine test leaning on a support file placed under `scaffold.tests`: that file moves into
    // the app with the scaffold, and this test would lose it.
    if (!supportClass && !isScaffoldTest(s.file)) {
      const leaning = (support.reachedBy.get(s.file) ?? []).filter(f => isScaffoldTest(f))
      if (leaning.length > 0) {
        warn(
          'test-sort',
          s.file,
          imports.find(i => leaning.includes(i.target))?.line ?? null,
          `is an engine test, and depends on test-support files under "scaffold.tests": ${leaning.join(', ')}`,
          'move those support files out of "scaffold.tests": an engine test needs them, so they stay with the engine'
        )
      }
    }
    // A test-support file (under the tests tree, defining no test) takes the class of the tests
    // that reach it, and is never flagged for requesting nothing: it is not a test.
    const asScaffold = supportClass ? supportClass === 'scaffold' : isScaffoldTest(s.file)
    if (asScaffold) {
      if (!supportClass && scaffoldImports.length === 0 && !drives) {
        warn(
          'test-sort',
          s.file,
          null,
          'is a scaffold test that neither imports a scaffold file nor requests one of the plugin’s scaffold routes',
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
          `is a scaffold ${supportClass ? 'test-support file' : 'test'}, and imports engine files past the entries: ${crossing.map(i => i.specifier).join(', ')}`,
          'import them through one of "entries", as the scaffold it tests does'
        )
      }
    } else if (scaffoldImports.length > 0 || drives) {
      const what = supportClass
        ? 'a test-support file an engine test uses, and'
        : 'an engine test that'
      warn(
        'test-sort',
        s.file,
        scaffoldImports[0]?.line ?? drives?.line ?? null,
        `is ${what} ${scaffoldImports.length > 0 ? `imports the scaffold (${scaffoldImports.map(i => i.specifier).join(', ')})` : `requests one of the plugin’s scaffold routes (${drives.path})`}`,
        supportClass
          ? 'split it: what an engine test uses calls services, never the scaffold'
          : 'move it under "scaffold.tests", or split it: what requests a route is scaffold, what calls a service is engine'
      )
    }
  }
  return out
}

/** Calls that define a test (`describe`, `it`, `test`, `suite`, and their `.each` / `.skip` forms). */
const TEST_DEFINERS = new Set(['describe', 'it', 'test', 'suite', 'bench'])

/**
 * Whether a file under the tests tree is a TEST-SUPPORT file: not named `*.test.*` / `*.spec.*`,
 * and calling no `describe` / `it` / `test` (parsed, so a mention in a comment or a string does not
 * count). A file that does not parse is taken as a test, as before.
 */
export function isTestSupport(file, text) {
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(file)) return false
  let program
  try {
    program = parseProgram(text, file)
  } catch {
    return false
  }
  let defines = false
  const visit = node => {
    if (defines || !node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n)
      return
    }
    if (node.type === 'CallExpression' && TEST_DEFINERS.has(calleeRoot(node.callee))) {
      defines = true
      return
    }
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key)) continue
      const value = node[key]
      if (value && typeof value === 'object') visit(value)
    }
  }
  visit(program.body)
  return !defines
}

/**
 * The class of each test-support file, from the tests that reach it (directly, or through other
 * support files): `engine` when any engine test does, `scaffold` when only scaffold tests do.
 * A support file no test reaches (a fixture read from disk) is absent, and is sorted by its glob.
 * `reachedBy` maps each TEST to every support file it reaches.
 */
function testSupportClasses(testSources, importsOf, isScaffoldTest) {
  const supportFiles = new Set(
    testSources.filter(s => isTestSupport(s.file, s.text)).map(s => s.file)
  )
  const reachedBy = new Map()
  const users = new Map()
  for (const s of testSources) {
    if (supportFiles.has(s.file)) continue
    const seen = new Set()
    const queue = [s.file]
    while (queue.length > 0) {
      const file = queue.shift()
      for (const i of importsOf.get(file) ?? []) {
        if (!supportFiles.has(i.target) || seen.has(i.target)) continue
        seen.add(i.target)
        queue.push(i.target)
      }
    }
    reachedBy.set(s.file, [...seen])
    const cls = isScaffoldTest(s.file) ? 'scaffold' : 'engine'
    for (const f of seen) {
      if (!users.has(f)) users.set(f, new Set())
      users.get(f).add(cls)
    }
  }
  const classOf = new Map()
  for (const [file, classes] of users) {
    classOf.set(file, classes.has('engine') ? 'engine' : 'scaffold')
  }
  return { supportFiles, classOf, reachedBy }
}

// ---------------------------------------------------------------- the plugin's own mounts

/** A path written as one static string (a literal, or a template with no placeholder), else null. */
function staticString(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value?.cooked ?? null
  }
  return null
}

/** How many imports a constant is followed through (`export … from` re-exports included). */
const CONSTANT_HOPS = 2

/**
 * A resolver of STRING CONSTANTS across the plugin's own files: `(node, file) → string | null`.
 * A node resolves when it is a string literal, a template or `+` concatenation whose every part
 * resolves, or a name bound to one — a top-level `const` of the file, or a name imported from
 * another plugin file (`import { BASE } from '@rocketflare/shared/plugins/x'`) that declares it
 * `export const` or re-exports it, followed through at most `CONSTANT_HOPS` imports. Anything
 * else (a call, a parameter, a kit or package import) is null: the caller skips it, as before.
 */
function constantResolver(sources, fileSet, byModule) {
  const textOf = new Map(sources.map(s => [s.file, s.text]))
  const modules = new Map()
  const moduleOf = file => {
    if (modules.has(file)) return modules.get(file)
    let info = null
    const text = textOf.get(file)
    if (typeof text === 'string' && CODE.test(file)) {
      try {
        info = moduleConstants(parseProgram(text, file))
      } catch {
        info = null
      }
    }
    modules.set(file, info)
    return info
  }
  const target = (file, specifier) => pluginFileOf(fileSet, byModule, file, specifier)

  // The value a module EXPORTS under `name`, `hops` imports left.
  const exportValue = (file, name, hops, seen) => {
    const key = `${file}\0${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const info = moduleOf(file)
    if (!info) return null
    const e = info.exported.get(name)
    if (typeof e === 'string') return nameValue(file, e, hops, seen)
    if (hops <= 0) return null
    if (e) {
      const next = target(file, e.from)
      return next ? exportValue(next, e.imported, hops - 1, seen) : null
    }
    for (const spec of info.stars) {
      const next = target(file, spec)
      const v = next ? exportValue(next, name, hops - 1, seen) : null
      if (v !== null) return v
    }
    return null
  }
  // The value a name has inside `file`: its own const, or what it was imported as.
  const nameValue = (file, name, hops, seen) => {
    const info = moduleOf(file)
    if (!info) return null
    if (info.consts.has(name)) {
      const key = `${file}\0=${name}`
      if (seen.has(key)) return null
      seen.add(key)
      return constValue(info.consts.get(name), file, hops, seen)
    }
    const imp = info.imports.get(name)
    if (!imp || hops <= 0) return null
    const next = target(file, imp.from)
    return next ? exportValue(next, imp.imported, hops - 1, seen) : null
  }
  const constValue = (node, file, hops, seen) => {
    if (!node) return null
    switch (node.type) {
      case 'Literal':
        return typeof node.value === 'string' ? node.value : null
      case 'TemplateLiteral': {
        let out = node.quasis[0]?.value?.cooked ?? ''
        for (let i = 0; i < node.expressions.length; i++) {
          const part = constValue(node.expressions[i], file, hops, seen)
          if (part === null) return null
          out += part + (node.quasis[i + 1]?.value?.cooked ?? '')
        }
        return out
      }
      case 'BinaryExpression': {
        if (node.operator !== '+') return null
        const left = constValue(node.left, file, hops, seen)
        const right = left === null ? null : constValue(node.right, file, hops, seen)
        return right === null ? null : left + right
      }
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
      case 'TSTypeAssertion':
      case 'ParenthesizedExpression':
        return constValue(node.expression, file, hops, seen)
      case 'Identifier':
        return nameValue(file, node.name, hops, seen)
      default:
        return null
    }
  }
  return (node, file) => staticString(node) ?? constValue(node, file, CONSTANT_HOPS, new Set())
}

/**
 * A module's top-level string-constant facts: `consts` (name → the init of a top-level `const`),
 * `imports` (local → `{ from, imported }`), `exported` (name → a local name, or `{ from, imported }`
 * for a re-export) and `stars` (the specifiers of `export * from`).
 */
function moduleConstants(program) {
  const consts = new Map()
  const imports = new Map()
  const exported = new Map()
  const stars = []
  const declare = decl => {
    if (decl?.type !== 'VariableDeclaration' || decl.kind !== 'const') return []
    const names = []
    for (const d of decl.declarations ?? []) {
      if (d.id?.type === 'Identifier' && d.init) {
        consts.set(d.id.name, d.init)
        names.push(d.id.name)
      }
    }
    return names
  }
  for (const node of program.body) {
    if (node.type === 'ImportDeclaration') {
      for (const sp of node.specifiers ?? []) {
        if (sp.type !== 'ImportSpecifier') continue
        const imported = sp.imported?.name ?? sp.imported?.value
        imports.set(sp.local?.name, { from: node.source.value, imported })
      }
    } else if (node.type === 'VariableDeclaration') {
      declare(node)
    } else if (node.type === 'ExportNamedDeclaration') {
      for (const name of declare(node.declaration)) exported.set(name, name)
      for (const sp of node.specifiers ?? []) {
        const local = sp.local?.name ?? sp.local?.value
        const name = sp.exported?.name ?? sp.exported?.value
        exported.set(name, node.source ? { from: node.source.value, imported: local } : local)
      }
    } else if (node.type === 'ExportAllDeclaration' && !node.exported) {
      stars.push(node.source.value)
    }
  }
  return { consts, imports, exported, stars }
}

/**
 * The plugin's own mount prefixes, each `{ prefix, sort, router }`: `sort` is the class of the file
 * the router is declared in. Read from every non-test source declaring `mounts` / `publicMounts` as
 * literal tuples (`['/cubejs-api', cubeApiRouter]`): the router name is followed to the plugin file
 * that it is imported from (or this file, when declared here). The path may be a constant
 * (`[ISSUES_API_ROOT, router]`), resolved by `constantResolver`: the file's own `const`, or one
 * imported from a plugin file, one or two hops away. A tuple whose path does not resolve to one
 * string, or whose router is neither a plain name nor a loader (`() => import('./x')…`, followed to
 * the file it imports), is skipped. Then, unless a declaration said
 * otherwise, `/api/<id>`, `/api/hooks/<id>` and every manifest `apiPrefixes` entry are scaffold —
 * the routes a plugin serves are scaffold by default.
 */
export function mountTable(pluginId, manifest, sources, { fileSet, byModule, sortClass }) {
  const table = []
  const constant = constantResolver(sources, fileSet, byModule)
  for (const s of sources) {
    if (!CODE.test(s.file) || isTestFile(s.file) || /\.d\.ts$/.test(s.file)) continue
    if (!/\b(publicMounts|mounts)\b/.test(s.text)) continue
    let program
    try {
      program = parseProgram(s.text, s.file)
    } catch {
      continue
    }
    const imported = new Map()
    for (const node of program.body) {
      if (node.type !== 'ImportDeclaration') continue
      for (const sp of node.specifiers ?? []) imported.set(sp.local?.name, node.source.value)
    }
    const visit = node => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) {
        for (const n of node) visit(n)
        return
      }
      const key = node.type === 'Property' ? (node.key?.name ?? node.key?.value) : null
      if ((key === 'mounts' || key === 'publicMounts') && node.value?.type === 'ArrayExpression') {
        for (const el of node.value.elements) {
          if (el?.type !== 'ArrayExpression') continue
          const prefix = constant(el.elements[0], s.file)
          const router = el.elements[1]
          if (!prefix) continue
          // A router, or its loader (`() => import('./api/routes').then(m => m.router)`): the
          // file the loader imports is the router's.
          const from =
            router?.type === 'Identifier' ? imported.get(router.name) : loaderSource(router)
          if (router?.type !== 'Identifier' && !from) continue
          const file = from ? pluginFileOf(fileSet, byModule, s.file, from) : s.file
          if (!file) continue
          table.push({
            prefix: prefix.replace(/\/$/, ''),
            sort: sortClass.get(file) ?? 'engine',
            router: file,
          })
        }
      }
      for (const k of Object.keys(node)) {
        if (SKIP_KEYS.has(k)) continue
        const value = node[k]
        if (value && typeof value === 'object') visit(value)
      }
    }
    visit(program.body)
  }
  const prefixes = isStrArray(manifest?.apiPrefixes) ? manifest.apiPrefixes : []
  for (const prefix of [`/api/${pluginId}`, `/api/hooks/${pluginId}`, ...prefixes]) {
    const clean = prefix.replace(/\/\*+$/, '').replace(/\/$/, '')
    if (!table.some(t => t.prefix === clean))
      table.push({ prefix: clean, sort: 'scaffold', router: null })
  }
  return table
}

/** The module a router loader imports (`() => import('./x').then(…)`), or null for anything else. */
function loaderSource(node) {
  if (node?.type !== 'ArrowFunctionExpression' && node?.type !== 'FunctionExpression') return null
  let found = null
  const visit = n => {
    if (found || !n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      for (const x of n) visit(x)
      return
    }
    if (n.type === 'ImportExpression' && n.source?.type === 'Literal') {
      found = n.source.value
      return
    }
    for (const k of Object.keys(n)) if (!SKIP_KEYS.has(k)) visit(n[k])
  }
  visit(node.body)
  return typeof found === 'string' ? found : null
}

/**
 * Every route prefix a plugin's code mounts: `{ key, prefix, file, line }`, `key` being `mounts`
 * or `publicMounts`. Read from each non-test source's `mounts` / `publicMounts` tuples, the path
 * resolved as `mountTable` resolves it (a literal, or a constant one or two imports away, the
 * plugin's own package entries included). `prefix` is null for a tuple whose path does not
 * resolve, and for a list that is not written inline (`{ mounts }`): the caller says it could not
 * read it rather than passing it. `sources`: `[{ file, text }]`, repo-relative.
 *
 * A declared OUTSIDE mount (`outsideMounts: [{ path, router, access, reason }]`, an exact path
 * below `/api` outside the unit's prefix) is one entry too, `key` `outsideMounts`, with its
 * `access` and `reason` read the same way (null where they do not resolve).
 */
export function mountClaims(sources) {
  // The list a `mounts` property holds: its value, or what a getter returns (`get mounts() {
  // return [[…]] as const }`, a router built on first use), past any `as const`.
  const mountList = property => {
    let v = property.value
    if (property.kind === 'get' && v?.type === 'FunctionExpression') {
      v = v.body?.body?.find(st => st.type === 'ReturnStatement')?.argument
    }
    while (
      v &&
      /^(TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(
        v.type
      )
    )
      v = v.expression
    return v ?? null
  }
  const files = sources.map(s => s.file)
  const fileSet = new Set(files)
  const byModule = new Map()
  for (const f of files) if (CODE.test(f)) byModule.set(normaliseModulePath(f), f)
  const constant = constantResolver(sources, fileSet, byModule)
  const out = []
  for (const s of sources) {
    if (!CODE.test(s.file) || isTestFile(s.file) || /\.d\.ts$/.test(s.file)) continue
    if (!/\b(publicMounts|mounts|outsideMounts)\b/.test(s.text)) continue
    let program
    try {
      program = parseProgram(s.text, s.file)
    } catch {
      continue
    }
    const lineOf = offset => {
      let line = 1
      for (let i = 0; i < offset && i < s.text.length; i++) if (s.text.charCodeAt(i) === 10) line++
      return line
    }
    const visit = node => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) {
        for (const n of node) visit(n)
        return
      }
      const key = node.type === 'Property' ? (node.key?.name ?? node.key?.value) : null
      if (key === 'mounts' || key === 'publicMounts') {
        const list = mountList(node)
        if (list?.type === 'ArrayExpression') {
          for (const el of list.elements) {
            if (el?.type !== 'ArrayExpression') {
              out.push({ key, prefix: null, file: s.file, line: lineOf((el ?? node).start) })
              continue
            }
            const prefix = constant(el.elements[0], s.file)
            out.push({
              key,
              prefix: prefix === null ? null : prefix.replace(/\/$/, '') || '/',
              file: s.file,
              line: lineOf(el.start),
            })
          }
        } else {
          out.push({ key, prefix: null, file: s.file, line: lineOf(node.start) })
        }
      }
      if (key === 'outsideMounts') {
        const unread = at => ({
          key,
          prefix: null,
          access: null,
          reason: null,
          file: s.file,
          line: lineOf(at.start),
        })
        const list = mountList(node)
        if (list?.type === 'ArrayExpression') {
          for (const el of list.elements) {
            if (el?.type !== 'ObjectExpression') {
              out.push(unread(el ?? node))
              continue
            }
            const field = name => {
              const p = el.properties.find(
                x => x.type === 'Property' && (x.key?.name ?? x.key?.value) === name
              )
              return p ? constant(p.value, s.file) : null
            }
            const prefix = field('path')
            out.push({
              key,
              prefix: prefix === null ? null : prefix.replace(/\/$/, '') || '/',
              access: field('access'),
              reason: field('reason'),
              file: s.file,
              line: lineOf(el.start),
            })
          }
        } else {
          out.push(unread(node))
        }
      }
      for (const k of Object.keys(node)) {
        if (SKIP_KEYS.has(k)) continue
        const value = node[k]
        if (value && typeof value === 'object') visit(value)
      }
    }
    visit(program.body)
  }
  return out
}

// ---------------------------------------------------------------- the routes a test requests

/**
 * Callees whose arguments are DATA, never a request: assertions, test titles, string and
 * collection methods, and the constructors of things that are not requests. A path handed to any
 * other call (`request`, `app.request`, `fetch`, `SELF.fetch`, a helper of the test's own, `new
 * URL`, `new Request`) is requested.
 */
const DATA_CALL_ROOTS = new Set(['expect', 'assert', 'describe', 'it', 'test', 'suite', 'console'])
const DATA_METHODS = new Set([
  'includes',
  'startsWith',
  'endsWith',
  'match',
  'matchAll',
  'replace',
  'replaceAll',
  'split',
  'indexOf',
  'lastIndexOf',
  'search',
  'has',
  'test',
  'concat',
  'push',
  'add',
  'set',
])
const DATA_CONSTRUCTORS = new Set(['RegExp', 'Set', 'Map', 'Error', 'String'])

const SKIP_KEYS = new Set(['start', 'end', 'range', 'loc', 'parent'])

function calleeRoot(node) {
  let n = node
  while (n) {
    if (n.type === 'Identifier') return n.name
    if (n.type === 'MemberExpression') n = n.object
    else if (n.type === 'CallExpression') n = n.callee
    else if (n.type === 'ChainExpression' || n.type === 'ParenthesizedExpression') n = n.expression
    else return null
  }
  return null
}

function isDataCall(node) {
  const callee = node.callee
  if (node.type === 'NewExpression') {
    return callee?.type === 'Identifier' && DATA_CONSTRUCTORS.has(callee.name)
  }
  const root = calleeRoot(callee)
  if (root && DATA_CALL_ROOTS.has(root)) return true
  if (callee?.type === 'MemberExpression' && !callee.computed) {
    const name = callee.property?.name
    if (typeof name === 'string' && (/^to[A-Z]/.test(name) || DATA_METHODS.has(name))) return true
  }
  return false
}

/** An absolute URL's path (`https://host/api/x` → `/api/x`); a path is itself. */
const pathOf = text => text.replace(/^https?:\/\/[^/]*/, '')

/**
 * The paths a test file REQUESTS: each `{ path, line }`, where `path` is the static start of a
 * string handed to a call that is not data (`isDataCall`) — a literal, a template, a `+`
 * concatenation, or a name bound to one (`const BASE = '/api/x'`, a `for … of` over literals, an
 * object constant's property). The start is read up to the first part it cannot resolve; an
 * unresolved part BEFORE any text (`${origin}/api/x`) is taken as the origin and skipped. Names
 * are resolved by name, file-wide: a heuristic, not a scope analysis. A file that does not parse
 * requests nothing (the import check reports what it can).
 */
export function requestedPaths(text, file = 'x.test.ts') {
  let program
  try {
    program = parseProgram(text, file)
  } catch {
    return []
  }
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1)
  const lineOf = offset => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }

  // Names → the expressions bound to them (`iterate`: each element of it, a `for … of`).
  const bindings = new Map()
  const bind = (name, node, iterate, index = null) => {
    if (!bindings.has(name)) bindings.set(name, [])
    bindings.get(name).push({ node, iterate, index })
  }
  const calls = []
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n)
      return
    }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      bind(node.id.name, node.init, false)
    }
    if (node.type === 'ForOfStatement') {
      const id = node.left?.type === 'VariableDeclaration' ? node.left.declarations?.[0]?.id : null
      if (id?.type === 'Identifier') bind(id.name, node.right, true)
      if (id?.type === 'ArrayPattern') {
        id.elements.forEach((el, i) => {
          if (el?.type === 'Identifier') bind(el.name, node.right, true, i)
        })
      }
    }
    if ((node.type === 'CallExpression' || node.type === 'NewExpression') && !isDataCall(node)) {
      calls.push(node)
    }
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key)) continue
      const value = node[key]
      if (value && typeof value === 'object') visit(value)
    }
  }
  visit(program.body)

  const LIMIT = 16
  // Each value is `{ text, whole }`: `whole` while nothing in it was left unresolved.
  const valuesOf = (node, seen, { elements = false, index = null } = {}) => {
    if (!node) return []
    switch (node.type) {
      case 'Literal':
        return typeof node.value === 'string' ? [{ text: node.value, whole: true }] : []
      case 'TemplateLiteral': {
        let acc = [{ text: node.quasis[0]?.value?.cooked ?? '', whole: true }]
        for (let i = 0; i < node.expressions.length; i++) {
          const next = node.quasis[i + 1]?.value?.cooked ?? ''
          const parts = valuesOf(node.expressions[i], seen)
          acc = acc
            .flatMap(a => {
              if (!a.whole) return [a]
              if (parts.length === 0) {
                // An unresolved origin before any text: the path starts after it.
                return a.text === '' && next.startsWith('/')
                  ? [{ text: next, whole: true }]
                  : [{ text: a.text, whole: false }]
              }
              return parts.map(p => ({
                text: a.text + p.text + (p.whole ? next : ''),
                whole: p.whole,
              }))
            })
            .slice(0, LIMIT)
        }
        return acc
      }
      case 'BinaryExpression': {
        if (node.operator !== '+') return []
        const left = valuesOf(node.left, seen)
        const right = valuesOf(node.right, seen)
        if (left.length === 0) return right.filter(r => r.text.startsWith('/'))
        return left
          .flatMap(l => {
            if (!l.whole) return [l]
            if (right.length === 0) return [{ text: l.text, whole: false }]
            return right.map(r => ({ text: l.text + r.text, whole: r.whole }))
          })
          .slice(0, LIMIT)
      }
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
      case 'TSTypeAssertion':
      case 'ParenthesizedExpression':
        return valuesOf(node.expression, seen, { elements, index })
      case 'ConditionalExpression':
        return [...valuesOf(node.consequent, seen), ...valuesOf(node.alternate, seen)]
      case 'ArrayExpression':
        if (!elements) return []
        return node.elements.flatMap(el => {
          if (index === null) return valuesOf(el, seen)
          return valuesOf(el?.type === 'ArrayExpression' ? el.elements[index] : null, seen)
        })
      case 'MemberExpression': {
        if (node.computed || node.object?.type !== 'Identifier') return []
        const key = node.property?.name
        return (bindings.get(node.object.name) ?? []).flatMap(b => {
          if (b.iterate || b.node?.type !== 'ObjectExpression') return []
          const prop = b.node.properties.find(
            p => p.type === 'Property' && (p.key?.name ?? p.key?.value) === key
          )
          return prop ? valuesOf(prop.value, seen) : []
        })
      }
      case 'Identifier': {
        if (seen.has(node.name)) return []
        const inner = new Set(seen).add(node.name)
        return (bindings.get(node.name) ?? []).flatMap(b =>
          b.iterate
            ? valuesOf(b.node, inner, { elements: true, index: b.index })
            : valuesOf(b.node, inner)
        )
      }
      default:
        return []
    }
  }

  const out = []
  const seenAt = new Set()
  for (const call of calls) {
    for (const arg of call.arguments ?? []) {
      for (const v of valuesOf(arg, new Set())) {
        const path = pathOf(v.text)
        if (!path.startsWith('/')) continue
        const line = lineOf(arg.start)
        const key = `${path}\0${line}`
        if (seenAt.has(key)) continue
        seenAt.add(key)
        out.push({ path, line })
      }
    }
  }
  return out.sort((a, b) => a.line - b.line)
}

/** Whether `path` is under the mount `prefix`: the prefix itself, or below it. */
export const underMount = (path, prefix) =>
  path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`)
