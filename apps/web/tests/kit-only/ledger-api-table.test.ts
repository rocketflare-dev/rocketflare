/**
 * The API table's generator (`scripts/lib/ledger-api-table.mjs`), over fixture ledger rows: which
 * rows become members, how a ref resolves (by the declaration it stands for, never by name), the
 * aliases and pointers that keep the file small, what the previous release's table carries forward
 * (deprecations keep their first release, removals are recorded), and that two runs write the same
 * bytes whatever the order of their input. The reader (`parseApiTable`, in kit-tools) reads back
 * exactly what was built. The kit's own table is held fresh by `kit.yml`
 * (`node scripts/kit-ledger.mjs --check`), not here: a full generation takes longer than a test may.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { API_TABLE_FILE, parseApiTable } from '@rocketflare/kit-tools/plugins/internal/api-table'
import { describe, expect, it } from 'vitest'
import {
  buildApiTable,
  composesTheApp,
  type LedgerRowIn,
  renderApiTable,
} from '../../../../scripts/lib/ledger-api-table.mjs'
import { staleOutputs } from '../../../../scripts/lib/ledger-hash.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

// Two kit types named `Options`, in two files: `toolCtx` reaches one, `jobCtx` the other.
const SDK = 'packages/kit-sdk/src/ai.ts'
const JOBS = 'packages/kit-sdk/src/jobs.ts'
const INTERNAL = 'packages/kit-core/src/logger.ts'
const packageRows: LedgerRowIn[] = [
  {
    key: 'kit-sdk/./ai#toolCtx',
    tier: 'public',
    hash: 'aaaaaaaaaaaa',
    origin: `${SDK}#toolCtx`,
    refOrigins: { Options: [`${SDK}#Options`] },
  },
  {
    key: 'kit-sdk/./ai#Options',
    tier: 'public',
    hash: 'bbbbbbbbbbbb',
    origin: `${SDK}#Options`,
    refOrigins: { Logger: [`${INTERNAL}#Logger`] },
  },
  {
    key: 'kit-sdk/./jobs#jobCtx',
    tier: 'public',
    hash: 'cccccccccccc',
    origin: `${JOBS}#jobCtx`,
    refOrigins: { Options: [`${JOBS}#Options`], Nowhere: ['apps/web/src/x.ts#Nowhere'] },
  },
  {
    key: 'kit-sdk/./jobs#Options',
    tier: 'public',
    hash: 'dddddddddddd',
    origin: `${JOBS}#Options`,
    deprecated: { use: 'JobOptions' },
  },
  // Kit-internal: never a member, only reached.
  {
    key: 'kit-core/./logger#Logger',
    tier: 'kit-internal',
    hash: 'eeeeeeeeeeee',
    origin: `${INTERNAL}#Logger`,
  },
  // Public, in a package a plugin may not import: never a member.
  {
    key: 'kit-core/./units#units',
    tier: 'public',
    hash: 'ffffffffffff',
    origin: 'packages/kit-core/src/units.ts#units',
  },
]
// The app's barrel re-exports both `toolCtx` and the jobs module whole (`@/jobs` is an alias of
// it); `ComposedThing` is the app's own, hashed by name only.
const pluginRows: LedgerRowIn[] = [
  { ...packageRows[0], key: '@/plugins/api#toolCtx' },
  { ...packageRows[2], key: '@/jobs#jobCtx' },
  { ...packageRows[3], key: '@/jobs#Options' },
  {
    key: '@/plugins/api#ComposedThing',
    hash: null,
    origin: 'apps/web/src/plugins/api/index.ts#ComposedThing',
  },
]
const DECLARED = ['packages/kit-sdk/src']

const build = (prior: { version: string; text: string } | null = null) =>
  buildApiTable({ pluginRows, packageRows, prior, declared: DECLARED })

describe('the API table generator', () => {
  it('takes every plugin-entry row and every public row of a declared package entry', () => {
    const table = build()
    expect([...table.members.keys()]).toEqual([
      '@/jobs#Options',
      '@/jobs#jobCtx',
      '@/plugins/api#ComposedThing',
      '@/plugins/api#toolCtx',
      '@rocketflare/kit-sdk/ai#Options',
      '@rocketflare/kit-sdk/ai#toolCtx',
      '@rocketflare/kit-sdk/jobs#Options',
      '@rocketflare/kit-sdk/jobs#jobCtx',
    ])
    expect(table.counts).toMatchObject({ fromPackages: 4, unhashedMembers: 1, unhashedRefs: 1 })
  })

  it('resolves each ref by the declaration it stands for, so two types of one name stay apart', () => {
    const { members, through } = build()
    expect(members.get('@rocketflare/kit-sdk/ai#toolCtx')?.refs).toEqual([
      '@rocketflare/kit-sdk/ai#Options',
    ])
    expect(members.get('@rocketflare/kit-sdk/jobs#jobCtx')?.refs).toEqual([
      '@rocketflare/kit-sdk/jobs#Options',
    ])
    // A re-export resolves to the member that writes the declaration (a kit package's first).
    expect(members.get('@/plugins/api#toolCtx')?.refs).toEqual(['@rocketflare/kit-sdk/ai#Options'])
    // A kit-internal type a member reaches is a `through` row; a type no ledger row hashes is dropped.
    expect([...through.keys()]).toEqual(['kit-core/./logger#Logger'])
  })

  it('writes an alias entry as its target, a re-export with refs as a pointer, and reads back the same', () => {
    const table = build()
    expect(table.aliases).toEqual(new Map([['@/jobs', '@rocketflare/kit-sdk/jobs']]))
    const text = renderApiTable(table)
    expect(text).toContain('"@/jobs": "@rocketflare/kit-sdk/jobs"')
    expect(text).toContain('"toolCtx": "@rocketflare/kit-sdk/ai#toolCtx"')
    expect(text).toContain('"toolCtx": { "hash": "aaaaaaaaaaaa", "refs": ["Options"] }')
    expect(text).toContain('"ComposedThing": null')
    const read = parseApiTable(text, { kitVersion: '1.0.0' }).table
    if (!read) throw new Error('the rendered table does not read')
    for (const [key, row] of table.members) {
      expect(read.members.get(key), key).toEqual({
        hash: row.hash,
        refs: row.refs,
        deprecated: row.deprecated,
      })
    }
    expect(read.row('kit-core/./logger#Logger')?.hash).toBe('eeeeeeeeeeee')
  })

  it('writes the same bytes on every run, whatever the order of its input', () => {
    const once = renderApiTable(build())
    const reversed = renderApiTable(
      buildApiTable({
        pluginRows: [...pluginRows].reverse(),
        packageRows: [...packageRows].reverse(),
        declared: DECLARED,
      })
    )
    expect(reversed).toBe(once)
    expect(renderApiTable(build())).toBe(once)
  })

  it('carries the previous release forward: first deprecation, removals, a member that came back', () => {
    // 1.0.0 had `oldCtx` (deprecated, use toolCtx) and its table already recorded `older` removed;
    // `@/jobs#Options` was deprecated there too, and `back` was removed and is now back.
    const prior = {
      version: '1.0.0',
      text: JSON.stringify({
        format: 1,
        members: {
          '@/jobs': {
            Options: { hash: 'dddddddddddd', deprecated: { use: 'JobOptions', since: null } },
          },
          '@/plugins/api': {
            oldCtx: { hash: '000000000000', deprecated: { use: 'toolCtx', since: '0.9.0' } },
          },
        },
        removed: {
          '@/plugins/api#older': { in: null, use: null },
          '@/plugins/api#toolCtx': { in: '0.9.0', use: null },
        },
      }),
    }
    const table = build(prior)
    expect(table.members.get('@/jobs#Options')?.deprecated).toEqual({
      use: 'JobOptions',
      since: '1.0.0',
    })
    expect(table.members.get('@rocketflare/kit-sdk/jobs#Options')?.deprecated).toEqual({
      use: 'JobOptions',
      since: null,
    })
    expect(Object.fromEntries(table.removed)).toEqual({
      '@/plugins/api#oldCtx': { in: null, use: 'toolCtx' },
      '@/plugins/api#older': { in: '1.0.0', use: null },
    })
    expect(() => build({ version: '1.0.0', text: '{' })).toThrow(/at 1\.0\.0 cannot be read/)
  })

  it('is one of the outputs the ledger check compares byte for byte', () => {
    const text = renderApiTable(build())
    const outputs: [string, string][] = [[API_TABLE_FILE, text]]
    expect(staleOutputs(outputs, () => text)).toEqual([])
    const stale = staleOutputs(outputs, () => text.replace('aaaaaaaaaaaa', '000000000000'))
    expect(stale.map(([file]) => file)).toEqual([API_TABLE_FILE])
  })
})

describe('a member that composes the app', () => {
  const entryFiles = new Set(['apps/web/src/plugins/api/peers.ts'])
  it('is found by rule: its shape reaches a declaration in an app file', () => {
    // `allTables`: declared in a declared entry, its type every installed unit's tables.
    const allTables = {
      refOrigins: {
        exampleNotes: ['apps/web/src/plugins/example-feature/db/schema/index.ts#exampleNotes'],
        users: ['packages/kit-core/src/db/schema/users.ts#users'],
      },
    }
    expect(composesTheApp(allTables, entryFiles)).toBe(true)
  })

  it('is not a member whose shape reaches only the kit packages and the declared entries', () => {
    const kitOnly = {
      refOrigins: {
        Database: ['packages/kit-core/src/db/client.ts#Database'],
        PeerApi: ['apps/web/src/plugins/api/peers.ts#PeerApi'],
      },
    }
    expect(composesTheApp(kitOnly, entryFiles)).toBe(false)
    expect(composesTheApp({}, entryFiles)).toBe(false)
  })
})

describe('the committed API table', () => {
  it('reads, covers the declared entries and the kit packages a plugin imports, and nothing kit-internal', () => {
    const table = parseApiTable(readFileSync(path.join(REPO_ROOT, API_TABLE_FILE), 'utf8')).table
    if (!table) throw new Error(`${API_TABLE_FILE} does not read`)
    for (const entry of [
      '@/plugins/api',
      '@/db/schema/kit',
      '@testkit/integration',
      '@rocketflare/shared/pagination',
      '@rocketflare/kit-sdk/ai',
      '@rocketflare/kit-contracts/pagination',
      '@rocketflare/kit-testkit/unit',
      '@rocketflare/kit-cli/plugins/api',
    ]) {
      expect(table.entries.has(entry), entry).toBe(true)
    }
    const packages = [...table.entries].filter(e => e.startsWith('@rocketflare/kit-'))
    expect(packages.filter(e => /\/internal(\/|$)/.test(e))).toEqual([])
    expect(
      packages.filter(e => !/^@rocketflare\/kit-(sdk|contracts|testkit|cli)\//.test(e))
    ).toEqual([])
    // Every ref names a row the table has.
    const dangling = [...table.members, ...table.through].flatMap(([key, row]) =>
      row.refs.filter(ref => !table.row(ref)).map(ref => `${key} → ${ref}`)
    )
    expect(dangling).toEqual([])
    // The app's composition is compared by name only: it is a member, with no hash.
    expect(table.row('@/plugins/api/peers#allTables')?.hash ?? null).toBeNull()
  })
})
