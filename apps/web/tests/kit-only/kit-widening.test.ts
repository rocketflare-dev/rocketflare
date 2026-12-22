/**
 * The kit widens a narrow handle in exactly two places, both kit-core functions:
 * `asAppDatabase` (`db/client.ts`) for the database and `asAppConfig` (`kit-config/registry.ts`)
 * for the config, called where the kit hands its view OUTWARD to code typed against the app's
 * whole schema or config (a unit hook, a visibility resource, a plugin's declaration, an agent's
 * context, a tool builder's context). Any other assertion to `Database` or `AppConfig` in a file
 * of a kit package (`x as Database`, `x as unknown as AppConfig`, `<Database>x`) fails
 * here: it is the cast the retyping removed, back. One more assertion is allowed, and it is not a
 * widening: the egress check's stub database (`noDatabase`, `services/ai/tools/egress.ts`), a
 * `Proxy` whose every member throws, stands in for a handle in the tool context it builds; no
 * schema describes it, so it is asserted to the type the context carries. The scan covers every
 * kit package: the four service packages, the Cloudflare platform, the SDK, the test kit, the
 * tools and the eval kit (the last five take their views too; what of them hands the app's whole
 * type on is a named carrier in `scripts/lib/kit-wide-params.mjs`, a parameter, not a cast).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'
import { analyse } from '../../../../scripts/lib/kit-boundaries.mjs'
import { KIT_PACKAGES } from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const WIDE = new Set(['Database', 'AppConfig'])
/**
 * The two widenings and the egress stub, by file (package and subpath, `packages/kit-tools/src/repository/kit-files.mjs`):
 * the assertion inside each is the only one allowed.
 */
const CLIENT = kitFile('kit-core/db/client')
const EGRESS = kitFile('kit-ai/tool-loop/internal/egress')
const ALLOWED = new Map([
  [CLIENT, 'asAppDatabase'],
  [kitFile('kit-core/config/registry'), 'asAppConfig'],
  [EGRESS, 'noDatabase'],
])
/** Every kit package: each takes its own views. */
const SCANNED = new Set(KIT_PACKAGES.map(p => p.id))
/** The packages that can name `Database` or `AppConfig` at all (the rest never reach `apps/web`). */
const SERVER = [
  'kit-core',
  'kit-ai',
  'kit-agents',
  'kit-integrations',
  'kit-mcp',
  'kit-platform-cloudflare',
  'kit-sdk',
  'kit-tools',
  'kit-testkit',
  'kit-evals',
]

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
      const t = n.typeAnnotation as
        | { type?: string; typeName?: { name?: string }; qualifier?: { name?: string } }
        | undefined
      // `x as Database`, or the type named inline: `x as import('@/db/client').Database`.
      const name =
        t?.type === 'TSTypeReference'
          ? t.typeName?.name
          : t?.type === 'TSImportType'
            ? t.qualifier?.name
            : undefined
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

describe('widenings in the retyped kit packages', () => {
  it('flags an assertion to Database or AppConfig, and only inside the two named widenings passes', () => {
    const text = `
      export function asAppDatabase(db: KitDatabase): Database { return db as unknown as Database }
      export function f(tx: KitDatabase) { return hook(tx as unknown as Database, <AppConfig>cfg) }
      const g = (cfg: CoreConfig) => run(cfg as AppConfig)
      export function narrow(db: Database) { return db as KitDatabase }
    `
    const found = widenings(CLIENT, text)
    expect(found.map(w => `${w.type}@${w.inside}`)).toEqual([
      'Database@asAppDatabase',
      'Database@f',
      'AppConfig@f',
      'AppConfig@null',
    ])
    expect(found.filter(forbidden).map(w => w.line)).toEqual([3, 3, 4])
  })

  it('flags a cast in a kit-ai file, and passes only the stub in the egress check', () => {
    const text = `
      function noDatabase(): Database { return new Proxy({} as Database, {}) }
      export function stubContext() { return { db: {} as Database } }
      export async function search(db: AiKnowledgeDatabase) { return resolver({ db: db as unknown as Database }) }
    `
    const egress = widenings(EGRESS, text)
    expect(egress.filter(forbidden).map(w => `${w.line}@${w.inside}`)).toEqual([
      '3@stubContext',
      '4@search',
    ])
    const elsewhere = widenings('apps/web/src/api/services/knowledge/entities.ts', text)
    expect(elsewhere.filter(forbidden).map(w => w.line)).toEqual([2, 3, 4])
  })

  it('flags a cast in a kit-agents or kit-mcp file', () => {
    const text = `
      export async function replay(db: AgentsDatabase) { return db.transaction(tx => inside(tx as unknown as Database)) }
      export function toolsOf(db: McpDatabase, cfg: McpConfig) { return toolsFor({ db: db as Database, cfg: cfg as AppConfig }) }
      export function runCtx(db: AgentsDatabase) { return { db: db as unknown as import('@/db/client').Database } }
    `
    for (const file of [
      'apps/web/src/api/services/agents/replay.ts',
      'apps/web/src/api/services/mcp/tools.ts',
    ]) {
      expect(
        widenings(file, text)
          .filter(forbidden)
          .map(w => `${w.type}@${w.line}`)
      ).toEqual(['Database@2', 'Database@3', 'AppConfig@3', 'Database@4'])
    }
  })

  it('flags a cast in the test kit, the tools, the eval kit, the platform or the SDK', () => {
    const text = `
      export function pooled<D extends object>(open: () => D): D { return new Proxy({}, {}) as D }
      export async function seed(db: KitDatabase) { return hooks.seed(db as unknown as Database) }
      export function platform(cfg: CoreConfig) { return app.platform(env, cfg as AppConfig) }
    `
    for (const file of [
      'packages/kit-testkit/src/fixtures/db.ts',
      'packages/kit-tools/src/seed/seed.ts',
      'packages/kit-evals/src/providers.ts',
      'apps/web/src/platform/cloudflare/platform.ts',
      'apps/web/src/plugins/api/secrets.ts',
    ]) {
      expect(
        widenings(file, text)
          .filter(forbidden)
          .map(w => `${w.type}@${w.line}`)
      ).toEqual(['Database@3', 'AppConfig@4'])
    }
  })

  it('finds none in this checkout but the two widenings and the egress stub', () => {
    const files = analyse(REPO_ROOT).files.filter(
      f => SCANNED.has(f.group ?? '') && /\.tsx?$/.test(f.file)
    )
    for (const group of SERVER)
      expect(
        files.some(f => f.group === group),
        group
      ).toBe(true)
    expect(files.length).toBeGreaterThan(300)
    const all = files.flatMap(f =>
      widenings(f.file, readFileSync(path.join(REPO_ROOT, f.file), 'utf8'))
    )
    expect(all.filter(forbidden)).toEqual([])
    expect(all.map(w => `${w.file}#${w.inside}`).sort()).toEqual(
      [...ALLOWED].map(([file, inside]) => `${file}#${inside}`).sort()
    )
  })
})
