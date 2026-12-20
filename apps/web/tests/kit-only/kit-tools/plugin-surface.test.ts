/**
 * The plugin surface this checkout publishes (#182), split from the package test
 * `packages/kit-tools/tests/config/plugin-surface.test.ts` (the machinery, over fixture trees).
 *
 * **The parser is proved against the type checker it replaced.** The surface used to be extracted
 * with TypeScript's checker (`typescript6`); it is extracted with `oxc-parser` now, which follows
 * re-exports by syntax alone. The first test runs both over the real declared entries and demands
 * the same set of `entry :: kind :: name` rows — so a barrel shape the parser misreads (a default
 * re-export, an `export *`, a merged declaration) fails here by name rather than silently dropping a
 * member from every plugin's compatibility check. `typescript6` stays a dev dependency regardless —
 * the `tests/config` source guards and `plugin check` (`packages/kit-tools/src/plugins/internal/plugin-lib.mjs`, whose
 * unresolved-import audit needs TypeScript's own module resolution) still use it — so this keeps
 * the real checker rather than a pinned fixture; it goes when `typescript6` does. Then the JSON it
 * is written to, the real ledger, and the hand-written "What you want to do" index in the
 * `rf-plugin` reference, whose every name must exist.
 *
 * Kit-only: the surface is the kit's published API, and a copy publishes none.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'
import type { Ledger } from '../../../../../packages/kit-tools/src/plugins/internal/surface.mjs'
import {
  LEDGER_ENTRIES,
  missingFrom,
  readLedger,
  SURFACE_ALIASES,
} from '../../../../../packages/kit-tools/src/plugins/internal/surface.mjs'
import {
  expands,
  readDeclaredSurface,
  renderSurfaceJson,
} from '../../../../../packages/kit-tools/src/plugins/plugin-surface.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

// ---- the type checker's answer, as the generator before #182 computed it -------------------------

/** The kind word the old generator gave a declaration (`describe` in its `plugin-api-doc.mjs`). */
function checkerKind(d: ts.Declaration): string {
  if (ts.isInterfaceDeclaration(d)) return 'interface'
  if (ts.isTypeAliasDeclaration(d)) return 'type'
  if (ts.isClassDeclaration(d) && d.name) return 'class'
  if (ts.isFunctionDeclaration(d) && d.name) return 'function'
  if (ts.isEnumDeclaration(d)) return 'enum'
  if (ts.isVariableDeclaration(d)) return 'const'
  return 'value'
}

function checkerRows(): Set<string> {
  const files = LEDGER_ENTRIES.map(e => path.join(REPO_ROOT, e.file))
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    noEmit: true,
    noResolve: false,
    baseUrl: path.join(REPO_ROOT, 'apps/web'),
    paths: { '@/*': ['src/*'], '@testkit/*': ['tests/kit/*'] },
    types: [],
  })
  const checker = program.getTypeChecker()
  const rows = new Set<string>()
  for (const entry of LEDGER_ENTRIES) {
    const source = program.getSourceFile(path.join(REPO_ROOT, entry.file))
    const moduleSymbol = source && checker.getSymbolAtLocation(source)
    if (!moduleSymbol) throw new Error(`no module symbol: ${entry.file}`)
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      const symbol =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
      const declaration = symbol.declarations?.[0]
      if (!declaration) continue
      const name = exported.getName()
      rows.add(`${entry.import} :: ${checkerKind(declaration)} :: ${name}`)
      if (!expands(name) || !ts.isInterfaceDeclaration(declaration)) continue
      for (const m of declaration.members) {
        if (!(m.name || ts.isCallSignatureDeclaration(m) || ts.isIndexSignatureDeclaration(m)))
          continue
        rows.add(`${entry.import} :: member :: ${name}.${m.name ? m.name.getText() : '()'}`)
      }
    }
  }
  return rows
}

describe('the parser', () => {
  it('lists every declared entry exactly as the type checker does', { timeout: 60_000 }, () => {
    const parsed = new Set(
      readDeclaredSurface(REPO_ROOT).members.map(m => `${m.entry} :: ${m.kind} :: ${m.name}`)
    )
    const checked = checkerRows()
    expect(checked.size).toBeGreaterThan(400)
    expect(
      [...parsed].filter(row => !checked.has(row)),
      'only the parser has'
    ).toEqual([])
    expect(
      [...checked].filter(row => !parsed.has(row)),
      'only the checker has'
    ).toEqual([])
  })
})

// ---- the two files ------------------------------------------------------------------------------

describe('packages/kit-tools/plugin-surface.json', () => {
  it('is what the generator writes from this checkout', () => {
    const committed = readFileSync(
      path.join(REPO_ROOT, 'packages/kit-tools/plugin-surface.json'),
      'utf8'
    )
    expect(committed).toBe(renderSurfaceJson(readDeclaredSurface(REPO_ROOT)))
  })

  it('records the moved-symbol map and the @rf alias', () => {
    const surface = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'packages/kit-tools/plugin-surface.json'), 'utf8')
    )
    expect(surface.aliases).toEqual(SURFACE_ALIASES)
    expect(surface.aliases['@rf/*']).toBe('@/plugins/api/*')
    expect(surface.moved.requestCtx).toEqual(['@rocketflare/kit-sdk/http'])
    // A name two entries both provide lists both, in ledger order.
    expect(surface.moved.CliPlugin).toEqual([
      '@rocketflare/kit-cli/plugins/api',
      '@rocketflare/kit-cli/plugins/types',
    ])
  })
})

describe('readLedger', () => {
  it('reads the real surface, with the moved-symbol answers', () => {
    const ledger = readLedger(REPO_ROOT) as Ledger
    expect(ledger.source).toBe('json')
    expect(ledger.size).toBeGreaterThan(400)
    expect(missingFrom({ '@rocketflare/kit-sdk/http': ['api'] }, ledger)).toEqual([
      {
        entry: '@rocketflare/kit-sdk/http',
        symbol: 'api',
        suggestion: "import { api } from '@rocketflare/kit-sdk/ui-kit'",
      },
    ])
  })

  it('docs/plugin-api.md carries no member list any more', () => {
    expect(readFileSync(path.join(REPO_ROOT, 'docs/plugin-api.md'), 'utf8')).not.toContain(
      '## Surface ledger'
    )
  })
})

// ---- the index in the rf-plugin reference --------------------------------------------------------

describe('"What you want to do" in the rf-plugin reference', () => {
  const reference = readFileSync(
    path.join(REPO_ROOT, '.claude/skills/rf-plugin/reference.md'),
    'utf8'
  )
  const section = reference.slice(reference.indexOf('## What you want to do'))
  const rows = section
    .slice(0, section.indexOf('\n## ', 3))
    .split('\n')
    .filter(line => /^\| .* \| `[^`]+` \| `[^`]+` \|$/.test(line))
    .map(line => {
      const codes = [...line.matchAll(/`([^`]+)`/g)].map(m => m[1])
      return { line, use: codes.at(-2) as string, from: codes.at(-1) as string }
    })

  /**
   * An index nobody checks is worse than none: it sends the next reader to a name that is not
   * there. Every `Use` must be a member of its `From` entry in the surface this checkout publishes.
   */
  it('names only members that exist, each under the entry it says', () => {
    const ledger = readLedger(REPO_ROOT) as Ledger
    expect(rows.length).toBeGreaterThan(30)
    const missing = rows.filter(r => !ledger.has(r.from, r.use)).map(r => r.line)
    expect(missing).toEqual([])
  })
})
