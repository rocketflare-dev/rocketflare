/**
 * The USED SET of the kit's public surface: which modules of each
 * `packages/kit-*` package the kit's consumers import, and how that compares with the package's
 * public entries (`PACKAGE_ENTRIES`) and the deliberate list (`DELIBERATE_PUBLIC`).
 *
 * The consumers, each a group in the report:
 *
 * - `scaffold`: the app's own files (`apps/*`, `packages/shared`), tests included, the kit's own
 *   white-box tests (`apps/web/tests/kit-only/`) excluded: a copy never has them;
 * - `examples`: the example domains (`example-hr`, `example-sales`): `packages/kit-examples`, which
 *   `pnpm examples add` copies into an app, and a copy's files wherever they sit;
 * - `example-feature`: the reference plugin, vendored and as a package;
 * - one group per plugin directory handed in (`--plugins`): a plugin repository's checkout.
 *
 * A use is an import (static, dynamic, `export … from`, `vi.mock`-style) of
 * `@rocketflare/kit-<id>[/<subpath>]` or `@testkit/<subpath>`, and, in the scaffold, a path to a
 * package's source written as a string (`'../../packages/kit-testkit/src/setup/setup.ts'` in a
 * vitest config's `setupFiles`), which reaches the module without an import.
 *
 * Kit repository only (`kitOnly`): it reads the kit's package map.
 */
import fs from 'node:fs'
import path from 'node:path'
import { importSpecifiers } from '../../packages/kit-tools/src/repository/source-roots.mjs'
import {
  DELIBERATE_PUBLIC,
  entrySubpath,
  INTERNAL_ENTRIES,
  isDeliberatePublic,
  PACKAGE_ENTRIES,
} from './kit-packages.mjs'

const SOURCE = /\.(?:ts|tsx|mts|mjs|cts|js|jsx)$/
const SKIP_DIRS = new Set(['node_modules', 'dist', '.wrangler', '.git'])
const EXAMPLE = /(^|\/)(example-hr|example-sales)\//
const REFERENCE_PLUGIN = /(^|\/)(plugins\/example-feature|plugin-example-feature)\//
const KIT_ONLY_TESTS = 'apps/web/tests/kit-only/'
const MOCKS = /vi\.(?:mock|doMock|importActual|importMock)\(\s*['"]([^'"]+)['"]/g
const SOURCE_PATH = /packages\/(kit-[a-z-]+)\/src\/([\w./-]+?)\.(?:tsx?|mts|mjs)\b/g

/** Every source file under `dir` (absolute), as absolute paths, build output and deps skipped. */
export function sourceFilesIn(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(d.name)) continue
    const p = path.join(dir, d.name)
    if (d.isDirectory()) out.push(...sourceFilesIn(p))
    else if (SOURCE.test(d.name) && !d.name.endsWith('.d.ts')) out.push(p)
  }
  return out
}

/**
 * The kit modules one file uses, as `{ pkg, subpath, how }` (`how`: `import` or `path`).
 * `paths` also counts a package source path written as a string.
 */
export function usesInSource(source, fileName, { paths = false } = {}) {
  let specifiers
  try {
    specifiers = importSpecifiers(source, fileName).map(s => s.specifier)
  } catch {
    specifiers = []
  }
  for (const m of source.matchAll(MOCKS)) specifiers.push(m[1])
  const out = []
  for (const s of specifiers) {
    let m = /^@rocketflare\/(kit-[a-z-]+)(?:\/(.+))?$/.exec(s)
    if (m) out.push({ pkg: m[1], subpath: m[2] ? `./${m[2]}` : '.', how: 'import' })
    m = /^@testkit\/(.+)$/.exec(s)
    if (m) out.push({ pkg: 'kit-testkit', subpath: `./${m[1]}`, how: 'import' })
  }
  if (paths)
    for (const m of source.matchAll(SOURCE_PATH))
      out.push({ pkg: m[1], subpath: `./${m[2].replace(/\/index$/, '')}`, how: 'path' })
  return out
}

/**
 * The consumer groups: `{ group: [absolute file…] }`. `repoRoot` is the kit checkout; each of
 * `pluginDirs` is a plugin's directory (it holds a `plugin.json`) or a directory of them.
 */
export function consumerGroups(repoRoot, pluginDirs = []) {
  const rel = f => path.relative(repoRoot, f).split(path.sep).join('/')
  const own = [
    ...sourceFilesIn(path.join(repoRoot, 'apps')),
    ...sourceFilesIn(path.join(repoRoot, 'packages/shared')),
    ...sourceFilesIn(path.join(repoRoot, 'packages/kit-examples')),
    ...sourceFilesIn(path.join(repoRoot, 'packages/plugin-example-feature')),
  ].filter(f => !rel(f).startsWith(KIT_ONLY_TESTS))
  const groups = {
    scaffold: own.filter(f => !EXAMPLE.test(rel(f)) && !REFERENCE_PLUGIN.test(rel(f))),
    examples: own.filter(f => EXAMPLE.test(rel(f))),
    'example-feature': own.filter(f => REFERENCE_PLUGIN.test(rel(f))),
  }
  for (const dir of pluginDirs) {
    const abs = path.resolve(dir)
    const plugins = fs.existsSync(path.join(abs, 'plugin.json'))
      ? [abs]
      : fs
          .readdirSync(abs, { withFileTypes: true })
          .filter(d => d.isDirectory() && fs.existsSync(path.join(abs, d.name, 'plugin.json')))
          .map(d => path.join(abs, d.name))
    for (const p of plugins) groups[`plugin:${path.basename(p)}`] = sourceFilesIn(p)
  }
  return groups
}

/**
 * The used set: `pkg → subpath → { group → files }` (files repo- or plugin-relative), and the
 * string-path uses beside it in `paths` (same shape).
 */
export function usedSet(groups) {
  const imports = {}
  const paths = {}
  for (const [group, files] of Object.entries(groups)) {
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8')
      for (const u of usesInSource(source, file, { paths: group === 'scaffold' })) {
        const into = u.how === 'import' ? imports : paths
        into[u.pkg] ??= {}
        into[u.pkg][u.subpath] ??= {}
        const byGroup = into[u.pkg][u.subpath]
        byGroup[group] ??= new Set()
        byGroup[group].add(file)
      }
    }
  }
  return { imports, paths }
}

/**
 * The comparison per package: `public` (every public entry, as subpaths), `used` (public and
 * imported, or reached by a string path), `deliberate` (public, unused, on the deliberate list),
 * `unused` (public, unused, not on it: the cut's remainder), `notPublic` (imported by a consumer
 * though not public: `{ subpath, tier, groups }`), `staleDeliberate` (deliberate keys that name no
 * public entry). Lists are injectable for fixtures.
 */
export function compareUsedSet(
  { imports, paths },
  { entries = PACKAGE_ENTRIES, internal = INTERNAL_ENTRIES, deliberate = DELIBERATE_PUBLIC } = {}
) {
  const report = {}
  for (const [pkg, list] of Object.entries(entries)) {
    const pub = list.map(entrySubpath)
    const internalSubs = new Set((internal[pkg] ?? []).map(entrySubpath))
    const used = new Set([...Object.keys(imports[pkg] ?? {}), ...Object.keys(paths[pkg] ?? {})])
    const entryOf = sub => (sub === '.' ? '.' : sub.slice(2))
    const row = {
      public: pub,
      used: pub.filter(s => used.has(s)),
      deliberate: pub.filter(s => !used.has(s) && isDeliberatePublic(pkg, entryOf(s), deliberate)),
      unused: pub.filter(s => !used.has(s) && !isDeliberatePublic(pkg, entryOf(s), deliberate)),
      notPublic: Object.entries(imports[pkg] ?? {})
        .filter(([s]) => !pub.includes(s))
        .map(([subpath, byGroup]) => ({
          subpath,
          tier: internalSubs.has(subpath) ? 'kit-internal' : 'private',
          groups: Object.keys(byGroup).sort(),
        })),
      staleDeliberate: Object.keys(deliberate[pkg] ?? {}).filter(
        key => !list.some(e => (key.endsWith('/*') ? e.startsWith(key.slice(0, -1)) : e === key))
      ),
    }
    report[pkg] = row
  }
  return report
}
