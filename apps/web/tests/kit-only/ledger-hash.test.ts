/**
 * The ledger's hash (`scripts/lib/ledger-hash.mjs`), on fixture source compiled in memory: which
 * edits must leave a row's hash alone, which must move it, and what a hash cannot see. Each case
 * states its expected outcome in its name. Then the files: rows keyed by subpath (a file moved
 * inside a package keeps its keys), the same output whatever the order, and the entry lists
 * (`scripts/lib/ledger-entries.mjs`). The whole kit's ledger is checked by `kit.yml`
 * (`node scripts/kit-ledger.mjs --check` and `--registries`), not here.
 */
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { packageEntries, subpathOf } from '../../../../scripts/lib/ledger-entries.mjs'
import {
  createLedgerHasher,
  createProgram,
  fixtureRegistrySource,
  hashShape,
  type LedgerRow,
  ledgerRows,
  loadTypeScript,
  registryLeaks,
  renderLedger,
  staleOutputs,
} from '../../../../scripts/lib/ledger-hash.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
// Under the web app, so `zod` resolves from its node_modules; nothing is written here.
const FX = path.join(REPO_ROOT, 'apps/web/tests/kit-only/__ledger_fixture__')
const ts = loadTypeScript()
// The lib and the dependencies' types, parsed once for every fixture program.
const LIB_CACHE = new Map()

type Files = Record<string, string>
interface Entry {
  file: string
  subpath?: string
}

function rows(files: Files, entries: Entry[] = [{ file: 'api.ts' }]): LedgerRow[] {
  const memory = Object.fromEntries(Object.entries(files).map(([f, t]) => [path.join(FX, f), t]))
  const program = createProgram(ts, { files: memory, repoRoot: REPO_ROOT, cache: LIB_CACHE })
  const hasher = createLedgerHasher(ts, program, { repoRoot: REPO_ROOT })
  return ledgerRows(
    hasher,
    entries.map(e => ({
      pkg: 'kit-fixture',
      subpath: e.subpath ?? `./${e.file.replace(/\.ts$/, '')}`,
      file: path.join(FX, e.file),
      tier: 'public' as const,
    }))
  )
}

function row(files: Files, name: string, entries?: Entry[]): LedgerRow {
  const hit = rows(files, entries).find(r => r.name === name)
  if (!hit) throw new Error(`no row ${name}`)
  expect(hit.fallbacks).toEqual([])
  return hit
}

/** The same export, before and after an edit. */
function pair(before: Files, after: Files, name: string) {
  return { a: row(before, name), b: row(after, name) }
}

// ---- the prototype's fixtures, after the real exports they were taken from ------------------------

const CONTEXT = `
  export interface Database { select(): unknown }
  export interface AppContext { db: Database }
  export interface PluginContext { db: Database; tenantId: string }
  export interface Tool { name: string }
  export interface StreamChatTurn { role: 'user' | 'assistant'; content: string }
`

const options = (body: string) => `
  import type { StreamChatTurn, Tool } from './context'
  export interface StreamChatOptions {
    ${body}
  }
`

const OPTIONS = options(`
    feature: string
    /** The prompt's key in the registry. */
    promptKey: string
    message: string
    history?: readonly StreamChatTurn[]
    tools?: () => Tool[]
    maxTurns?: number
`)

const streamChat = (signature: string, extra = '') => `
  import type { AppContext } from './context'
  import type { StreamChatOptions } from './options'
  ${extra}
  export async function streamChat${signature} {
    return new Response(String(ctx ?? opts ?? c ?? o))
  }
`

const STREAM_CHAT = streamChat('(ctx: AppContext, opts: StreamChatOptions): Promise<Response>')

const transaction = (signature: string, extra = '') => `
  import type { PluginContext } from './context'
  ${extra}
  export async function transaction${signature} {
    return fn(db as never)
  }
`

const TRANSACTION = transaction(
  "<T>(db: PluginContext['db'], fn: (tx: PluginContext['db']) => Promise<T>): Promise<T>"
)

const schema = (body: string, extra = '') => `
  import { z } from 'zod'
  ${extra}
  export const runSubjectSchema = z.object({ ${body} })
  export type RunSubject = z.infer<typeof runSubjectSchema>
`

const SCHEMA = schema('id: z.string().max(200), type: z.string()')

const base = (files: Files): Files => ({ 'context.ts': CONTEXT, 'options.ts': OPTIONS, ...files })

describe('the prototype’s edits that must NOT change a hash', () => {
  it('streamChat: a parameter renamed and the signature reformatted — same', () => {
    const { a, b } = pair(
      base({ 'api.ts': STREAM_CHAT }),
      base({
        'api.ts': streamChat(`(
          c: AppContext,
          o: StreamChatOptions,
        ): Promise<Response>`),
      }),
      'streamChat'
    )
    expect(a.shape).toBe('fn(ref:AppContext,ref:StreamChatOptions)=>ext:Promise<ext:Response>')
    expect(b.hash).toBe(a.hash)
  })

  it('StreamChatOptions: a member moved and a doc comment deleted — same', () => {
    const moved = options(`
      maxTurns?: number
      message: string
      feature: string
      promptKey: string
      tools?: () => Tool[]
      history?: readonly StreamChatTurn[]
    `)
    const a = row(base({ 'api.ts': "export * from './options'" }), 'StreamChatOptions')
    const b = row(
      base({ 'options.ts': moved, 'api.ts': "export * from './options'" }),
      'StreamChatOptions'
    )
    expect(b.hash).toBe(a.hash)
  })

  it('transaction: `T` renamed `R`, a parameter typed through a local alias — same', () => {
    const { a, b } = pair(
      base({ 'api.ts': TRANSACTION }),
      base({
        'api.ts': transaction(
          '<R>(db: Db, fn: (tx: Db) => Promise<R>): Promise<R>',
          "type Db = PluginContext['db']"
        ),
      }),
      'transaction'
    )
    expect(a.shape).toBe(
      'fn<$0>(ref:PluginContext["db"],fn(ref:PluginContext["db"])=>ext:Promise<$0>)=>ext:Promise<$0>'
    )
    expect(b.hash).toBe(a.hash)
  })

  it('runSubjectSchema: keys reordered, a field built from a local const — same', () => {
    const { a, b } = pair(
      { 'api.ts': SCHEMA },
      { 'api.ts': schema('type: kind, id: z.string().max(200)', 'const kind = z.string()') },
      'runSubjectSchema'
    )
    expect(a.shape).toBe('const ext:ZodObject<{id:ext:ZodString;type:ext:ZodString},ext:$strip>')
    expect(b.hash).toBe(a.hash)
  })

  it('StreamChatOptions: a member typed through a local alias — same', () => {
    const aliased = `
      import type { StreamChatTurn, Tool } from './context'
      type Turns = readonly StreamChatTurn[]
      type Count = number
      export interface StreamChatOptions {
        feature: string
        promptKey: string
        message: string
        history?: Turns
        tools?: () => Tool[]
        maxTurns?: Count
      }
    `
    const a = row(base({ 'api.ts': "export * from './options'" }), 'StreamChatOptions')
    const b = row(
      base({ 'options.ts': aliased, 'api.ts': "export * from './options'" }),
      'StreamChatOptions'
    )
    expect(b.hash).toBe(a.hash)
  })
})

describe('the prototype’s edits that MUST change a hash', () => {
  it('StreamChatOptions.maxTurns made required — that row changes; streamChat’s own row does not, its refs name it', () => {
    const required = OPTIONS.replace('maxTurns?: number', 'maxTurns: number')
    const before = rows(base({ 'api.ts': `${STREAM_CHAT}\nexport * from './options'` }))
    const after = rows(
      base({ 'options.ts': required, 'api.ts': `${STREAM_CHAT}\nexport * from './options'` })
    )
    const get = (list: LedgerRow[], name: string) => list.find(r => r.name === name)
    expect(get(after, 'StreamChatOptions')?.hash).not.toBe(get(before, 'StreamChatOptions')?.hash)
    expect(get(after, 'streamChat')?.hash).toBe(get(before, 'streamChat')?.hash)
    expect(get(after, 'streamChat')?.refs).toEqual(['AppContext', 'StreamChatOptions'])
  })

  it('streamChat returns `Response | null` — changes', () => {
    const { a, b } = pair(
      base({ 'api.ts': STREAM_CHAT }),
      base({
        'api.ts': streamChat(
          '(ctx: AppContext, opts: StreamChatOptions): Promise<Response | null>'
        ),
      }),
      'streamChat'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('transaction returns `T | Promise<T>` — changes', () => {
    const { a, b } = pair(
      base({ 'api.ts': TRANSACTION }),
      base({
        'api.ts': transaction(
          "<T>(db: PluginContext['db'], fn: (tx: PluginContext['db']) => Promise<T>): Promise<T | Promise<T>>"
        ),
      }),
      'transaction'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('runSubjectSchema.id made optional — changes', () => {
    const { a, b } = pair(
      { 'api.ts': SCHEMA },
      { 'api.ts': schema('id: z.string().max(200).optional(), type: z.string()') },
      'runSubjectSchema'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('runSubjectSchema gains a field — changes', () => {
    const { a, b } = pair(
      { 'api.ts': SCHEMA },
      { 'api.ts': schema('id: z.string().max(200), type: z.string(), label: z.string()') },
      'runSubjectSchema'
    )
    expect(b.hash).not.toBe(a.hash)
  })
})

describe('what a hash cannot see (asserted, as documentation of the limit)', () => {
  it('a zod refinement: `.max(200)` → `.max(10)` — same (the type of z.string().max(10) is z.string()’s)', () => {
    const { a, b } = pair(
      { 'api.ts': SCHEMA },
      { 'api.ts': schema('id: z.string().max(10), type: z.string()') },
      'runSubjectSchema'
    )
    expect(b.hash).toBe(a.hash)
  })

  it('a default value and a function body — same', () => {
    const { a, b } = pair(
      { 'api.ts': 'export function page(size = 20): number { return size }' },
      { 'api.ts': 'export function page(size = 50): number { return size * 2 }' },
      'page'
    )
    expect(b.hash).toBe(a.hash)
  })

  it('a zod schema’s inferred type changed (string → number) — changes, on the schema and on its inferred type’s value', () => {
    const { a, b } = pair(
      { 'api.ts': SCHEMA },
      { 'api.ts': schema('id: z.number(), type: z.string()') },
      'runSubjectSchema'
    )
    expect(b.hash).not.toBe(a.hash)
    // `RunSubject` is `z.infer<typeof runSubjectSchema>`: a name; the schema's row carries it.
    const t = pair(
      { 'api.ts': SCHEMA },
      { 'api.ts': schema('id: z.number(), type: z.string()') },
      'RunSubject'
    )
    expect(t.a.shape).toBe('type=ext:output<typeof:ref:runSubjectSchema>')
    expect(t.b.hash).toBe(t.a.hash)
    expect(t.a.refs).toEqual(['runSubjectSchema'])
  })
})

describe('more edits, each with its expected outcome', () => {
  const iface = (body: string) => ({ 'api.ts': `export interface Options { ${body} }` })

  it('an optional member made required — changes', () => {
    const { a, b } = pair(
      iface('limit?: number; name: string'),
      iface('limit: number; name: string'),
      'Options'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('a union member added to a parameter (accepts more) — changes', () => {
    const { a, b } = pair(
      { 'api.ts': "export function set(mode: 'a' | 'b'): void {}" },
      { 'api.ts': "export function set(mode: 'a' | 'b' | 'c'): void {}" },
      'set'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('a union member added to a return (returns more) — changes; the hash cannot say which direction', () => {
    const { a, b } = pair(
      { 'api.ts': "export function get(): 'a' | 'b' { return 'a' }" },
      { 'api.ts': "export function get(): 'a' | 'b' | 'c' { return 'a' }" },
      'get'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('union members reordered — same', () => {
    const { a, b } = pair(
      { 'api.ts': "export type Mode = 'a' | 'b' | null" },
      { 'api.ts': "export type Mode = null | 'b' | 'a'" },
      'Mode'
    )
    expect(b.hash).toBe(a.hash)
  })

  it('an overload added — changes', () => {
    const one = `
      export function parse(x: string): number
      export function parse(x: string | number): number { return Number(x) }
    `
    const two = `
      export function parse(x: string): number
      export function parse(x: number): number
      export function parse(x: string | number): number { return Number(x) }
    `
    const { a, b } = pair({ 'api.ts': one }, { 'api.ts': two }, 'parse')
    expect(b.hash).not.toBe(a.hash)
    // The implementation's signature is not a caller's: only the overloads are hashed.
    expect(a.shape).toBe('fn(string)=>number')
  })

  it('a default type parameter changed — changes', () => {
    const { a, b } = pair(
      { 'api.ts': 'export interface Box<T = string> { value: T }' },
      { 'api.ts': 'export interface Box<T = number> { value: T }' },
      'Box'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('`readonly` added to a member — changes', () => {
    const { a, b } = pair(iface('name: string'), iface('readonly name: string'), 'Options')
    expect(b.hash).not.toBe(a.hash)
  })

  it('a `const` object’s literal type (`as const`) against its widened type — changes', () => {
    const { a, b } = pair(
      { 'api.ts': "export const LIMITS = { mode: 'strict', max: 10 }" },
      { 'api.ts': "export const LIMITS = { mode: 'strict', max: 10 } as const" },
      'LIMITS'
    )
    expect(a.shape).toBe('const {max:number;mode:string}')
    expect(b.shape).toBe('const {readonly max:10;readonly mode:"strict"}')
  })

  it('an enum member added — changes', () => {
    const { a, b } = pair(
      { 'api.ts': 'export enum Level { Low, High }' },
      { 'api.ts': 'export enum Level { Low, High, Top }' },
      'Level'
    )
    expect(b.hash).not.toBe(a.hash)
  })

  it('a re-export moved to another file with the same shape — same (a row is keyed by subpath and name)', () => {
    const shape =
      'export interface Options { limit?: number }\nexport function run(o: Options): void {}'
    const before = rows({ 'api.ts': "export * from './a'", 'a.ts': shape })
    const after = rows({ 'api.ts': "export { Options, run } from './b'", 'b.ts': shape })
    expect(after.map(r => [r.key, r.hash])).toEqual(before.map(r => [r.key, r.hash]))
  })

  it('a class’s public member changed — changes; a private member changed — same', () => {
    const cls = (pub: string, priv: string) => ({
      'api.ts': `export class Store { ${pub}; private ${priv}; #secret = 1; get size(): number { return 0 } }`,
    })
    const base = row(cls('name: string', 'cache: string'), 'Store')
    expect(row(cls('name: number', 'cache: string'), 'Store').hash).not.toBe(base.hash)
    expect(row(cls('name: string', 'cache: number'), 'Store').hash).toBe(base.hash)
    expect(base.shape).toBe('class{name:string;get size:number}')
  })

  it('an inferred return — seen: changes when the body returns another type', () => {
    const { a, b } = pair(
      { 'api.ts': 'export function count(xs: string[]) { return xs.length }' },
      { 'api.ts': 'export function count(xs: string[]) { return String(xs.length) }' },
      'count'
    )
    expect(a.shape).toBe('fn(string[])=>number')
    expect(b.hash).not.toBe(a.hash)
  })

  it('JSDoc and comments anywhere — same', () => {
    const { a, b } = pair(
      { 'api.ts': 'export function f(a: string): number { return 1 }' },
      {
        'api.ts':
          '/** Counts. @param a the thing */\nexport function f(/* the */ a: string /* ! */): /** n */ number { return 1 }',
      },
      'f'
    )
    expect(b.hash).toBe(a.hash)
  })
})

describe('template literal types — walked, never printed', () => {
  it('a written template literal type and an inferred one: no fallback, and the text is in the hash', () => {
    const tpl = (prefix: string) => ({
      'api.ts': `
        export type PluginKey = \`${prefix}:\${string}\`
        export function keyOf(id: string) { return \`${prefix}:\${id}\` as const }
      `,
    })
    const a = rows(tpl('plugin'))
    const b = rows(tpl('unit'))
    for (const r of [...a, ...b]) expect(r.fallbacks).toEqual([])
    expect(a.find(r => r.name === 'PluginKey')?.shape).toBe(`type=tpl("plugin:"\${string}"")`)
    expect(a.find(r => r.name === 'keyOf')?.shape).toBe(`fn(string)=>tpl("plugin:"\${string}"")`)
    expect(b.find(r => r.name === 'keyOf')?.hash).not.toBe(a.find(r => r.name === 'keyOf')?.hash)
  })
})

describe('kit types that depend on the app’s registry', () => {
  // The fixture's registry: an interface the "app" fills by augmentation, as `KitRegistry`,
  // `DatabaseRegistry` and `ConfigRegistry` are filled by `src/env.ts` and `units.ts`.
  const registry = `
    export interface KitRegistry {}
    type Units = KitRegistry extends { units: infer U extends readonly { key: string; job: string }[] } ? U : readonly []
    export type AgentKey = Units[number]['key']
    export type JobType = 'core.purge' | Units[number]['job']
    export interface DatabaseRegistry {}
    export type Database = DatabaseRegistry extends { schema: infer S } ? { tables: S } : { tables: {} }
    export interface ConfigRegistry {}
    export type AppConfig = ConfigRegistry extends { config: infer C } ? C : { APP_ENV: string }
  `
  const kit = `
    import type { AgentKey, AppConfig, Database, JobType, KitRegistry } from './registry'
    export interface RunRow { agentKey: AgentKey; job: JobType }
    export function start(db: Database, config: AppConfig, key: AgentKey): RunRow {
      return { agentKey: key, job: 'core.purge' }
    }
    function column<T>() { return { data: undefined as unknown as T } }
    // Inferred: the alias is lost on the way through the indexed access, and given back.
    export const agentKeyColumn = column<RunRow['agentKey']>()
    export function keysOf(rows: RunRow[]) { return rows.map(r => r.agentKey) }
    export type Registry = KitRegistry
  `
  const app = (units: string, schema: string, config: string) => `
    declare module './registry' {
      interface KitRegistry { units: ${units} }
      interface DatabaseRegistry { schema: ${schema} }
      interface ConfigRegistry { config: ${config} }
    }
    export {}
  `
  const one = app(
    "readonly [{ key: 'research'; job: 'research.run' }, { key: 'triage'; job: 'triage.run' }]",
    '{ notes: { id: string } }',
    '{ APP_ENV: string; NOTES_LIMIT: number }'
  )
  const other = app(
    "readonly [{ key: 'orders-reconcile'; job: 'orders.sync' }]",
    '{ orders: { id: number } }',
    '{ APP_ENV: string }'
  )

  it('AgentKey, JobType, Database, AppConfig, the registry itself and what names them: equal under two registries', () => {
    const read = (appFile: string) =>
      rows({ 'registry.ts': registry, 'kit.ts': kit, 'app.ts': appFile }, [
        { file: 'registry.ts' },
        { file: 'kit.ts' },
      ])
    const a = read(one)
    const b = read(other)
    expect(b.map(r => [r.key, r.hash])).toEqual(a.map(r => [r.key, r.hash]))
    const shape = (name: string) => a.find(r => r.name === name)?.shape
    expect(shape('agentKeyColumn')).toBe('const {data:ref:AgentKey}')
    expect(shape('keysOf')).toBe('fn(ref:RunRow[])=>ref:AgentKey[]')
    // The augmentation point is hashed from its own declaration: the app's members never reach it.
    expect(shape('KitRegistry')).toBe('interface{}')
  })

  it('the fixture registry swaps every key an augmentation declares (`--registries`)', () => {
    const swapped = fixtureRegistrySource(
      ts,
      'env.ts',
      "declare module './kit/registry' {\n  interface KitRegistry {\n    units: typeof UNITS\n    bindings: AppBindings\n  }\n}\n",
      '/repo'
    )
    expect(swapped).toContain(
      "units: typeof import('/repo/packages/shared/type-tests/kit-fixture/units').FIXTURE_UNITS"
    )
    expect(swapped).toContain('bindings: { readonly LEDGER_FIXTURE_BINDING: string }')
    expect(swapped).toContain("roles: 'owner' | 'admin' | 'member' | 'support' | 'ledger-auditor'")
    expect(swapped).not.toContain('AppBindings')
  })
})

describe('the ledger files', () => {
  const lib = 'export interface Options { limit?: number }'
  const api = (from: string) => `
    import type { Options } from '${from}'
    export function run(o: Options): void {}
    export type { Options }
  `

  it('a file moved within its package, the subpath kept — the identical ledger', () => {
    const render = (list: LedgerRow[]) => renderLedger('kit-fixture', list)
    const before = rows({ 'chat.ts': api('./options'), 'options.ts': lib }, [
      { file: 'chat.ts', subpath: './chat' },
    ])
    const after = rows({ 'deep/moved/chat.ts': api('../../lib/options'), 'lib/options.ts': lib }, [
      { file: 'deep/moved/chat.ts', subpath: './chat' },
    ])
    expect(render(after)).toBe(render(before))
    expect(before.map(r => r.key)).toEqual(['kit-fixture/./chat#Options', 'kit-fixture/./chat#run'])
  })

  it('the same text whatever order the modules are read in', () => {
    const files = {
      'a.ts': "export interface A { b: import('./b').B }\nexport const a = (x: A) => x.b",
      'b.ts':
        'export interface B { n: number }\nexport function b<T>(x: T): [T, B] { return [x, { n: 1 }] }',
      'c.ts': "export * from './a'\nexport * from './b'\nexport const c = { a: 1 } as const",
    }
    const entries = [{ file: 'a.ts' }, { file: 'b.ts' }, { file: 'c.ts' }]
    const forward = renderLedger('kit-fixture', rows(files, entries))
    const backward = renderLedger('kit-fixture', rows(files, [...entries].reverse()))
    expect(backward).toBe(forward)
  })

  it('writes hashes, not shapes: one row per line, sorted by key, `deprecated` only where tagged', () => {
    const list = rows({
      'api.ts':
        '/** @deprecated Use `next` since 0.40.0. */\nexport const old = 1\nexport const next = 2',
    })
    expect(list.find(r => r.name === 'old')?.deprecated).toEqual({ since: '0.40.0', use: 'next' })
    expect(renderLedger('kit-fixture', list)).toBe(`{
  "generatedBy": "node scripts/kit-ledger.mjs",
  "schemaVersion": 1,
  "shapeVersion": 1,
  "package": "kit-fixture",
  "rows": {
    "kit-fixture/./api#next": { "kind": "const", "tier": "public", "hash": "${hashShape('const 2')}", "refs": [] },
    "kit-fixture/./api#old": { "kind": "const", "tier": "public", "hash": "${hashShape('const 1')}", "refs": [], "deprecated": {"since":"0.40.0","use":"next"} }
  }
}
`)
  })
})

describe('the entries of each package', () => {
  it('a listed package takes its list (public, and kit-internal from INTERNAL_ENTRIES); the rest are measured', () => {
    const analysis = {
      files: [
        { file: 'apps/web/src/api/services/x.ts', group: 'kit-core', kind: 'package' },
        { file: 'apps/web/src/api/services/y.ts', group: 'kit-core', kind: 'package' },
        { file: 'apps/web/src/api/services/ai/z.ts', group: 'kit-ai', kind: 'package' },
        { file: 'apps/web/src/api/routes/r.ts', group: 'shell', kind: 'shell' },
      ],
      edges: [
        {
          from: 'apps/web/src/api/routes/r.ts',
          to: 'apps/web/src/api/services/x.ts',
          fromGroup: 'shell',
          toGroup: 'kit-core',
        },
        {
          from: 'apps/web/src/api/services/ai/z.ts',
          to: 'apps/web/src/api/services/y.ts',
          fromGroup: 'kit-ai',
          toGroup: 'kit-core',
        },
        {
          from: 'apps/web/src/api/routes/r.ts',
          to: 'apps/web/src/api/services/ai/z.ts',
          fromGroup: 'shell',
          toGroup: 'kit-ai',
        },
      ],
    }
    const measured = packageEntries(REPO_ROOT, {
      analysis,
      lists: { KIT_PACKAGES: [{ id: 'kit-core' }, { id: 'kit-ai' }] },
    })
    expect(measured.get('kit-core')).toEqual([
      { subpath: './x', file: 'apps/web/src/api/services/x.ts', tier: 'public' },
      { subpath: './y', file: 'apps/web/src/api/services/y.ts', tier: 'kit-internal' },
    ])
    const listed = packageEntries(REPO_ROOT, {
      analysis,
      lists: {
        KIT_PACKAGES: [{ id: 'kit-core' }, { id: 'kit-ai' }],
        PACKAGE_ENTRIES: {
          'kit-ai': { root: 'apps/web/src/api/services', entries: ['ai/kit-unit'] },
        },
        INTERNAL_ENTRIES: {
          'kit-ai': { root: 'apps/web/src/api/services', entries: ['ai/budgets'] },
        },
      },
    })
    expect(listed.get('kit-ai')).toEqual([
      {
        subpath: './ai/budgets',
        file: 'apps/web/src/api/services/ai/budgets.ts',
        tier: 'kit-internal',
      },
      {
        subpath: './ai/kit-unit',
        file: 'apps/web/src/api/services/ai/kit-unit.ts',
        tier: 'public',
      },
    ])
    // A package under two roots today gives two lists; kit-core is still measured above.
    const twoRoots = packageEntries(REPO_ROOT, {
      analysis,
      lists: {
        KIT_PACKAGES: [{ id: 'kit-core' }],
        PACKAGE_ENTRIES: {
          'kit-core': [
            { root: 'apps/web/src/api/services', entries: ['features'] },
            { root: 'apps/web/tests/mocks', entries: ['storage'] },
          ],
        },
      },
    })
    expect(twoRoots.get('kit-core')?.map(e => [e.subpath, e.file])).toEqual([
      ['./features', 'apps/web/src/api/services/features.ts'],
      ['./storage', 'apps/web/tests/mocks/storage.ts'],
    ])
  })

  it('a measured module’s subpath is its path under the first matching source root', () => {
    expect(subpathOf('apps/web/src/api/services/ai/chat-turn.ts')).toBe('./ai/chat-turn')
    expect(subpathOf('apps/web/src/ui/components/shared/index.ts')).toBe('./components/shared')
    expect(subpathOf('apps/web/tests/mocks/storage.ts')).toBe('./testing/storage')
    expect(subpathOf('scripts/lib/surface.mjs')).toBe('./lib/surface')
    expect(() => subpathOf('docs/x.md')).toThrow(/under no source root/)
  })
})

describe('the two checks kit.yml runs', () => {
  it('--check: a file whose committed text differs, or is missing, is stale; an equal one is not', () => {
    const outputs: [string, string][] = [
      ['docs/ledger/a.json', 'A'],
      ['docs/ledger/b.json', 'B'],
      ['docs/ledger/c.json', 'C'],
    ]
    const committed: Record<string, string> = {
      'docs/ledger/a.json': 'A',
      'docs/ledger/b.json': 'b',
    }
    expect(staleOutputs(outputs, f => committed[f] ?? null).map(([f]) => f)).toEqual([
      'docs/ledger/b.json',
      'docs/ledger/c.json',
    ])
  })

  it('--registries: a row whose hash moved, or a key one side lacks, leaks; an exempt key does not', () => {
    const app = [
      { key: 'k/./a#same', hash: '1' },
      { key: 'k/./a#moved', hash: '2' },
      { key: 'k/./a#exempt', hash: '3' },
      { key: 'k/./a#appOnly', hash: '4' },
    ]
    const fixture = [
      { key: 'k/./a#same', hash: '1' },
      { key: 'k/./a#moved', hash: '9' },
      { key: 'k/./a#exempt', hash: '8' },
      { key: 'k/./a#fixtureOnly', hash: '5' },
    ]
    const { differ, fixtureOnly } = registryLeaks(app, fixture, { 'k/./a#exempt': 'the registry' })
    expect(differ.map(r => r.key)).toEqual(['k/./a#moved', 'k/./a#appOnly'])
    expect(fixtureOnly.map(r => r.key)).toEqual(['k/./a#fixtureOnly'])
  })
})
