/**
 * The files `drizzle-kit generate` loads: the app's schema barrel (`apps/web/src/db/schema/index.ts`,
 * the `schema` of `apps/web/drizzle.config.ts`) and everything it imports, followed to the end
 * through relative paths, the app's `@/` alias and the workspace packages' `exports`. `kit:upgrade
 * --apply` defers the migration only while a conflict marker is in one of them: a marker in a test
 * file or a page does not stop drizzle-kit.
 *
 * Read with a regular expression over the import and export statements (the upgrader imports only
 * `node:` modules, so no parser), which may over-reach on an import named in a comment: that only
 * defers more. Null when the reach cannot be told (no barrel, a workspace import that resolves to
 * nothing), and the caller then defers on any marker.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export const SCHEMA_BARREL = 'apps/web/src/db/schema/index.ts'

const SPECIFIER =
  /\b(?:import|export)\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm

/** Every module specifier `code` imports or re-exports. */
export function specifiersOf(code) {
  const out = []
  for (const m of code.matchAll(SPECIFIER)) out.push(m[1] ?? m[2] ?? m[3])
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
 * told. A library outside the workspace is not followed.
 */
export function schemaReach(root) {
  if (!isFile(path.join(root, SCHEMA_BARREL))) return null
  const packages = workspacePackages(root)
  const seen = new Set()
  const queue = [SCHEMA_BARREL]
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
        if (next === null) return null
      } else if (spec.startsWith('@/') && file.startsWith('apps/web/')) {
        next = probe(root, path.join(root, 'apps/web/src', spec.slice(2)))
        if (next === null) return null
      } else {
        const m = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(spec)
        const pkg = m ? packages.get(m[1]) : undefined
        if (!pkg) continue
        const target = exportTarget(pkg.exports[`.${m[2] ?? ''}`])
        next = target ? probe(root, path.join(root, pkg.dir, target)) : null
        if (next === null) return null
      }
      if (!seen.has(next)) queue.push(next)
    }
  }
  return seen
}

/**
 * Of `conflicted` (repository paths holding conflict markers), those the schema reaches: all of
 * them when the reach cannot be told.
 */
export function conflictsInSchema(root, conflicted) {
  if (conflicted.length === 0) return []
  const reach = schemaReach(root)
  return reach === null ? [...conflicted] : conflicted.filter(f => reach.has(f))
}
