/**
 * Each moved kit package's manifest says exactly which kit packages it uses: its `dependencies`
 * name every `@rocketflare/kit-*` package its `src/` imports (a type-only import, a re-export, an
 * `import()` and a `declare module` augmentation included) and no other. An undeclared one fails
 * the package's own typecheck and resolution today, but only because pnpm links nothing it was
 * not told to; an unused one is caught by nothing else, and an installed copy would pull a
 * package it never loads. Kit packages are always `dependencies`, never a peer or dev entry.
 *
 * Every edge also goes DOWN the map's order (`KIT_PACKAGES`, lowest first), so the graph of the
 * manifests is the map's and has no cycle. `pnpm kit:boundaries` holds the same order over each
 * import, along with the other package rules: no `@/` or `@testkit` alias, no relative path out of
 * the package, no import of a stub at an old path, and every stub naming a public subpath; and
 * `exportsDrift` (`kit-packages-moved.test.ts`) holds `exports` to the lists.
 *
 * Kit-only: it pins the kit's own makeup.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { testFiles } from '@rocketflare/kit-testkit/setup/isolation'
import { importSpecifiers, PACKAGE_SCOPE } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'
import { isMoved, KIT_PACKAGES } from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

const KIT = new RegExp(`^${PACKAGE_SCOPE.replace('/', '\\/')}(kit-[a-z-]+)(?:\\/|$)`)
const AUGMENTS = /^declare module ['"]([^'"]+)['"]/gm

/** The kit packages the sources under `src` (absolute) import, but `self`. */
function importedKitPackages(src: string, self: string): Set<string> {
  const out = new Set<string>()
  for (const rel of testFiles(src, /\.(ts|tsx|mts)$/)) {
    const code = readFileSync(path.join(src, rel), 'utf8')
    const specifiers = [
      ...importSpecifiers(code, rel).map(s => s.specifier),
      ...[...code.matchAll(AUGMENTS)].map(m => m[1] as string),
    ]
    for (const s of specifiers) {
      const id = KIT.exec(s)?.[1]
      if (id && id !== self) out.add(id)
    }
  }
  return out
}

interface Manifest {
  name: string
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

/** The kit packages a manifest's field names, without the scope. */
const kitNames = (field: Record<string, string> | undefined) =>
  Object.keys(field ?? {})
    .filter(k => KIT.test(k))
    .map(k => k.slice(PACKAGE_SCOPE.length))
    .sort()

const MOVED = KIT_PACKAGES.map(p => p.id).filter(id => isMoved(id, REPO_ROOT))
const RANK = new Map(KIT_PACKAGES.map((p, i) => [p.id, i]))
const manifestOf = (id: string): Manifest =>
  JSON.parse(readFileSync(path.join(REPO_ROOT, 'packages', id, 'package.json'), 'utf8'))

describe('each kit package declares the kit packages it imports, and only those', () => {
  it('reads the nine moved packages, and finds imports in them', () => {
    expect(MOVED.length).toBeGreaterThanOrEqual(9)
    const edges = MOVED.flatMap(id => [
      ...importedKitPackages(path.join(REPO_ROOT, 'packages', id, 'src'), id),
    ])
    expect(edges.length).toBeGreaterThan(15)
  })

  for (const id of MOVED) {
    it(`${id}: dependencies equal its imports, and no kit package is a peer or dev entry`, () => {
      const manifest = manifestOf(id)
      const imported = [...importedKitPackages(path.join(REPO_ROOT, 'packages', id, 'src'), id)]
      expect(kitNames(manifest.dependencies), 'dependencies').toEqual(imported.sort())
      expect(kitNames(manifest.peerDependencies), 'peerDependencies').toEqual([])
      expect(kitNames(manifest.devDependencies), 'devDependencies').toEqual([])
      for (const name of kitNames(manifest.dependencies)) {
        expect(manifest.dependencies?.[`${PACKAGE_SCOPE}${name}`], name).toBe('workspace:*')
      }
    })
  }

  it('depends only down the map, so the graph has no cycle', () => {
    const upward = MOVED.flatMap(id =>
      kitNames(manifestOf(id).dependencies)
        .filter(dep => !RANK.has(dep) || (RANK.get(dep) as number) >= (RANK.get(id) as number))
        .map(dep => `${id} -> ${dep}`)
    )
    expect(upward).toEqual([])
  })

  it('reads an import of each kind, and only a kit package', () => {
    const fixture = [
      "import { a } from '@rocketflare/kit-core/db/client'",
      "import type { B } from '@rocketflare/kit-ai/schema'",
      "export * from '@rocketflare/kit-contracts'",
      "const c = () => import('@rocketflare/kit-agents/runs/runs')",
      "declare module '@rocketflare/kit-mcp/registry' {}",
      "import { d } from '@rocketflare/shared/errors'",
      "import { e } from './local'",
      "// import { f } from '@rocketflare/kit-ui/x'",
    ].join('\n')
    const specifiers = [
      ...importSpecifiers(fixture, 'x.ts').map(s => s.specifier),
      ...[...fixture.matchAll(AUGMENTS)].map(m => m[1] as string),
    ]
    expect(
      specifiers
        .map(s => KIT.exec(s)?.[1])
        .filter(Boolean)
        .sort()
    ).toEqual(['kit-agents', 'kit-ai', 'kit-contracts', 'kit-core', 'kit-mcp'])
  })
})
