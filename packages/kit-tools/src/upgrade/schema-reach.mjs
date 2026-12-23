/**
 * The files `drizzle-kit generate` loads: the app's schema barrel (`apps/web/src/db/schema/index.ts`,
 * the `schema` of `apps/web/drizzle.config.ts`) and everything it imports, followed to the end
 * through relative paths, the app's `@/` alias and the workspace packages' `exports`. `kit:upgrade
 * --apply` defers the migration only while a conflict marker is in one of them: a marker in a test
 * file or a page does not stop drizzle-kit.
 *
 * Read with a regular expression over the import and export statements once the comments are
 * stripped (the upgrader imports only `node:` modules, so no parser), which may over-reach on an
 * import written in a string: that only defers more. A relative or `@/` import that resolves to no
 * file is skipped and listed in `unresolved`. Null when the reach cannot be told (no barrel, a
 * workspace import that resolves to nothing), and the caller then defers on any marker.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export const SCHEMA_BARREL = 'apps/web/src/db/schema/index.ts'

const SPECIFIER =
  /\b(?:import|export)\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm

/**
 * `code` with its `//` and `/* *\/` comments blanked, its string and template literals kept. A
 * quoted string ends at its line's end, so a quote the scan misreads (in a regular expression
 * literal) cannot swallow the rest of the file.
 */
export function stripComments(code) {
  let out = ''
  let i = 0
  while (i < code.length) {
    const c = code[i]
    const next = code[i + 1]
    if (c === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i++
    } else if (c === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2)
      const stop = end === -1 ? code.length : end + 2
      // Newlines kept, so the `^` of an import at a line's start still matches after it.
      out += code.slice(i, stop).replace(/[^\n]/g, ' ')
      i = stop
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < code.length && code[j] !== c && (c === '`' || code[j] !== '\n')) {
        j += code[j] === '\\' ? 2 : 1
      }
      out += code.slice(i, j + 1)
      i = j + 1
    } else {
      out += c
      i++
    }
  }
  return out
}

/** Every module specifier `code` imports or re-exports, comments left out. */
export function specifiersOf(code) {
  const out = []
  for (const m of stripComments(code).matchAll(SPECIFIER)) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

const isFile = abs => statSync(abs, { throwIfNoEntry: false })?.isFile() ?? false

/** The workspace's packages by name: `{ dir, exports }`, read from `packages/*` and `apps/*`. */
function workspacePackages(root) {
  const byName = new Map()
  for (const parent of ['packages', 'apps']) {
    let dirs = []
    try {
      dirs = readdirSync(path.join(root, parent))
    } catch {
      continue
    }
    for (const d of dirs) {
      const manifest = path.join(root, parent, d, 'package.json')
      if (!existsSync(manifest)) continue
      try {
        const json = JSON.parse(readFileSync(manifest, 'utf8'))
        if (json.name) byName.set(json.name, { dir: `${parent}/${d}`, exports: json.exports ?? {} })
      } catch {}
    }
  }
  return byName
}

/** An `exports` target: a string, or the first string of a conditions object. */
function exportTarget(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    for (const key of ['import', 'default', 'types', 'node']) {
      const t = exportTarget(value[key])
      if (t) return t
    }
  }
  return null
}

/**
 * The target `exports` maps `subpath` (`./x/y`) to, by Node's rules: the exact key, else the
 * pattern key (one `*`) with the longest prefix that matches, its `*` replaced in the target by
 * the matched part. Null when no key matches or the target excludes it.
 */
export function resolveExport(exports, subpath) {
  if (
    typeof exports === 'string' ||
    (exports && !Object.keys(exports).some(k => k.startsWith('.')))
  )
    return subpath === '.' ? exportTarget(exports) : null
  if (!exports || typeof exports !== 'object') return null
  if (Object.hasOwn(exports, subpath)) return exportTarget(exports[subpath])
  let best = null
  for (const key of Object.keys(exports)) {
    const star = key.indexOf('*')
    if (star === -1 || key.indexOf('*', star + 1) !== -1) continue
    const [prefix, suffix] = [key.slice(0, star), key.slice(star + 1)]
    if (subpath.length < key.length - 1) continue
    if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue
    if (best && best.prefix.length >= prefix.length) continue
    best = { prefix, key, match: subpath.slice(prefix.length, subpath.length - suffix.length) }
  }
  if (!best) return null
  const target = exportTarget(exports[best.key])
  return target ? target.replaceAll('*', best.match) : null
}

/** The repository file at `base` (absolute, no extension or a `.js` one), or null. */
function probe(root, base) {
  const stems = [base, base.replace(/\.(?:m?js|jsx)$/, '')]
  for (const stem of stems) {
    for (const ext of ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx']) {
      if (isFile(stem + ext))
        return path
          .relative(root, stem + ext)
          .split(path.sep)
          .join('/')
    }
  }
  return null
}

/**
 * The repository paths the schema barrel reaches, the barrel included, or null when that cannot be
 * told. A library outside the workspace is not followed. The set's `unresolved` lists each relative
 * or `@/` import that named no file (`<file>: <specifier>`), skipped.
 */
export function schemaReach(root) {
  if (!isFile(path.join(root, SCHEMA_BARREL))) return null
  const packages = workspacePackages(root)
  const seen = new Set()
  const queue = [SCHEMA_BARREL]
  const unresolved = []
  while (queue.length > 0) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    let code
    try {
      code = readFileSync(path.join(root, file), 'utf8')
    } catch {
      return null
    }
    for (const spec of specifiersOf(code)) {
      let next = null
      if (spec.startsWith('.')) {
        next = probe(root, path.resolve(path.dirname(path.join(root, file)), spec))
      } else if (spec.startsWith('@/') && file.startsWith('apps/web/')) {
        next = probe(root, path.join(root, 'apps/web/src', spec.slice(2)))
      } else {
        const m = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(spec)
        const pkg = m ? packages.get(m[1]) : undefined
        if (!pkg) continue
        const target = resolveExport(pkg.exports, `.${m[2] ?? ''}`)
        next = target ? probe(root, path.join(root, pkg.dir, target)) : null
        if (next === null) return null
      }
      if (next === null) {
        unresolved.push(`${file}: ${spec}`)
        continue
      }
      if (!seen.has(next)) queue.push(next)
    }
  }
  return Object.assign(seen, { unresolved })
}

/**
 * Of `conflicted` (repository paths holding conflict markers), those the schema reaches: all of
 * them when the reach cannot be told. `onUnresolved` hears the imports the reach skipped.
 */
export function conflictsInSchema(root, conflicted, onUnresolved = () => {}) {
  if (conflicted.length === 0) return []
  const reach = schemaReach(root)
  if (reach && reach.unresolved.length > 0) onUnresolved(reach.unresolved)
  return reach === null ? [...conflicted] : conflicted.filter(f => reach.has(f))
}
