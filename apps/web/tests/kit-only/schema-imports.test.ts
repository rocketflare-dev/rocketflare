/**
 * A kit package's schema reaches only tables. Everything its `./schema` subpath and its table files
 * import, followed to the end, is a table file, a schema or relations barrel, the contracts, or one
 * of the leaf helpers below, never a runtime module, even by `import type`.
 *
 * Why: `kit-sdk/types`' `KitSchema` is `typeof import('<package>/schema')` for every package, so an
 * app's shared package that imports `@rocketflare/kit-sdk/types` (an app plugin's contracts naming
 * `PluginContext`) typechecks every module the schema reaches, in a program that registers no
 * schema. A table that imported a type from `client/mcp-declared.ts` pulled in the registry,
 * kit-ai and the knowledge tools there, and failed the app's typecheck. A shape a `jsonb` column
 * keeps is declared in a types-only leaf (`kit-integrations/src/table-types.ts`) and re-exported by
 * the module that writes it.
 *
 * Kit-only: it judges the kit's packages; the copy's own typecheck over that case is the divergent
 * recipe `shared-imports-sdk-types` (`scripts/lib/divergent-recipe.mjs`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { importSpecifiers } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const PACKAGES = path.join(REPO_ROOT, 'packages')

/** Modules a table may reach that are neither tables nor contracts, each with its reason. */
const LEAF_HELPERS: Record<string, string> = {
  'packages/kit-core/src/db/internal/columns.ts':
    'the shared column builders (tenantRef, timestamps)',
  'packages/kit-core/src/db/internal/rls.ts': 'the row-level security policy builders',
  'packages/kit-core/src/db/supplements.ts': 'the SQL supplements a schema barrel exports',
  'packages/kit-core/src/units/internal/kit-unit-ids.ts':
    "the kit units' ids a supplement is keyed by",
  'packages/kit-integrations/src/table-types.ts':
    'the shapes the integrations tables keep in jsonb columns, types only over the contracts',
  'packages/kit-core/src/permissions/internal/actor.ts':
    "the actor's kinds, which the activity and audit rows record; imports only the contracts",
}

/** Every kit package (not the examples, which an app copies as a domain) and its exports map. */
const kitPackages = readdirSync(PACKAGES)
  .filter(d => d.startsWith('kit-') && d !== 'kit-examples')
  .map(d => {
    const manifest = JSON.parse(readFileSync(path.join(PACKAGES, d, 'package.json'), 'utf8')) as {
      name: string
      exports?: Record<string, string>
    }
    return { dir: d, name: manifest.name, exports: manifest.exports ?? {} }
  })
const byName = new Map(kitPackages.map(p => [p.name, p]))

const rel = (abs: string) => path.relative(REPO_ROOT, abs).split(path.sep).join('/')
const isFile = (abs: string) => statSync(abs, { throwIfNoEntry: false })?.isFile() ?? false

/** The repo file `specifier` names from `from`, null for a library outside the kit. */
function resolve(from: string, specifier: string): string | null {
  if (specifier.startsWith('.')) {
    const base = path.resolve(path.dirname(path.join(REPO_ROOT, from)), specifier)
    for (const probe of ['', '.ts', '.tsx', '/index.ts']) {
      if (isFile(base + probe)) return rel(base + probe)
    }
    throw new Error(`${from}: cannot resolve ${specifier}`)
  }
  const m = /^(@rocketflare\/kit-[a-z-]+)(\/.*)?$/.exec(specifier)
  if (!m) return null
  const pkg = byName.get(m[1] as string)
  if (!pkg) return null
  const target = pkg.exports[`.${m[2] ?? ''}`]
  if (!target) throw new Error(`${from}: ${specifier} is not an export of ${pkg.name}`)
  return rel(path.join(PACKAGES, pkg.dir, target))
}

const allowed = (file: string) =>
  /\/tables\//.test(file) ||
  /\/(schema|relations|supplements)\.ts$/.test(file) ||
  file.startsWith('packages/kit-contracts/') ||
  file in LEAF_HELPERS

const tableFiles = kitPackages.flatMap(p =>
  readdirSync(path.join(PACKAGES, p.dir, 'src'), { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && /\.ts$/.test(e.name) && !/\.test(-d)?\.ts$/.test(e.name))
    .map(e => rel(path.join(e.parentPath, e.name)))
    .filter(f => /\/tables\//.test(f))
)
const roots = [
  ...kitPackages.flatMap(p =>
    p.exports['./schema'] ? [rel(path.join(PACKAGES, p.dir, p.exports['./schema']))] : []
  ),
  ...tableFiles,
]

/** Each module the roots reach that is not allowed, with the chain that reached it. */
function offenders(): string[] {
  const seen = new Map<string, string[]>()
  const queue = roots.map(r => [r] as string[])
  const out: string[] = []
  while (queue.length) {
    const chain = queue.shift() as string[]
    const file = chain[chain.length - 1] as string
    if (seen.has(file)) continue
    seen.set(file, chain)
    if (!allowed(file)) {
      out.push(chain.join(' -> '))
      continue
    }
    const code = readFileSync(path.join(REPO_ROOT, file), 'utf8')
    for (const { specifier } of importSpecifiers(code, file)) {
      const next = resolve(file, specifier)
      if (next && !seen.has(next)) queue.push([...chain, next])
    }
  }
  return out.sort()
}

describe('kit schemas reach only tables', () => {
  it('finds the schemas and tables it judges', () => {
    expect(roots).toContain('packages/kit-integrations/src/schema.ts')
    expect(tableFiles.length).toBeGreaterThan(20)
  })

  it('reaches no runtime module from a schema or a table file', () => {
    expect(offenders()).toEqual([])
  })

  it('names only leaf helpers that exist', () => {
    for (const file of Object.keys(LEAF_HELPERS))
      expect(isFile(path.join(REPO_ROOT, file))).toBe(true)
  })
})
