/**
 * kit-core widens a narrow handle in exactly one place each: `asAppDatabase` (`db/client.ts`) for
 * the database and `asAppConfig` (`kit-config/registry.ts`) for the config, called where the kit
 * hands its view OUTWARD to code typed against the app's whole schema or config (a unit hook, a
 * visibility resource, a plugin's declaration). Any other assertion to `Database` or `AppConfig`
 * in a kit-core file (`x as Database`, `x as unknown as AppConfig`, `<Database>x`) fails here: it
 * is the cast the retyping removed, back. The packages above kit-core are retyped in later slices
 * and join the scan as they are.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'
import { analyse } from '../../../../scripts/lib/kit-boundaries.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const WIDE = new Set(['Database', 'AppConfig'])
/** The two widenings, by file: the assertion inside each is the only one allowed. */
const ALLOWED = new Map([
  ['apps/web/src/db/client.ts', 'asAppDatabase'],
  ['apps/web/src/kit-config/registry.ts', 'asAppConfig'],
])
/** The packages whose functions take their own views (one per retyping slice). */
const SCANNED = new Set(['kit-core'])

interface Widening {
  file: string
  line: number
  type: string
  inside: string | null
}

/** Every type assertion to a wide type in a source text, with the function it sits in. */
function widenings(file: string, text: string): Widening[] {
  const { program, errors } = parseSync(file, text, { sourceType: 'module' })
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message}`)
  const out: Widening[] = []
  const lineOf = (offset: number) => text.slice(0, offset).split('\n').length
  const visit = (node: unknown, fn: string | null): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const n of node) visit(n, fn)
      return
    }
    const n = node as Record<string, unknown> & { type?: string; start?: number }
    const id = n.id as { name?: string } | undefined
    const inside = n.type === 'FunctionDeclaration' && id?.name ? id.name : fn
    if (n.type === 'TSAsExpression' || n.type === 'TSTypeAssertion') {
      const t = n.typeAnnotation as { type?: string; typeName?: { name?: string } } | undefined
      const name = t?.type === 'TSTypeReference' ? t.typeName?.name : undefined
      if (name && WIDE.has(name)) out.push({ file, line: lineOf(n.start ?? 0), type: name, inside })
    }
    for (const key in n) {
      if (key === 'parent') continue
      const v = n[key]
      if (v && typeof v === 'object') visit(v, inside)
    }
  }
  visit(program, null)
  return out
}

const forbidden = (w: Widening) => ALLOWED.get(w.file) !== w.inside

describe('widenings in kit-core', () => {
  it('flags an assertion to Database or AppConfig, and only inside the two named widenings passes', () => {
    const text = `
      export function asAppDatabase(db: KitDatabase): Database { return db as unknown as Database }
      export function f(tx: KitDatabase) { return hook(tx as unknown as Database, <AppConfig>cfg) }
      const g = (cfg: CoreConfig) => run(cfg as AppConfig)
      export function narrow(db: Database) { return db as KitDatabase }
    `
    const found = widenings('apps/web/src/db/client.ts', text)
    expect(found.map(w => `${w.type}@${w.inside}`)).toEqual([
      'Database@asAppDatabase',
      'Database@f',
      'AppConfig@f',
      'AppConfig@null',
    ])
    expect(found.filter(forbidden).map(w => w.line)).toEqual([3, 3, 4])
  })

  it('finds none in this checkout but the two widenings themselves', () => {
    const files = analyse(REPO_ROOT).files.filter(
      f => SCANNED.has(f.group ?? '') && /\.tsx?$/.test(f.file)
    )
    expect(files.length).toBeGreaterThan(100)
    const all = files.flatMap(f =>
      widenings(f.file, readFileSync(path.join(REPO_ROOT, f.file), 'utf8'))
    )
    expect(all.filter(forbidden)).toEqual([])
    expect(all.map(w => `${w.file}#${w.inside}`).sort()).toEqual([
      'apps/web/src/db/client.ts#asAppDatabase',
      'apps/web/src/kit-config/registry.ts#asAppConfig',
    ])
  })
})
