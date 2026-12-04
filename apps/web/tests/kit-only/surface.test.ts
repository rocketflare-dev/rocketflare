/**
 * The primitive an OBSERVED compatibility check is built on: the kit emits a ledger of what
 * it provides, a plugin's use is derived from its own imports, and the answer is the set difference
 * between them.
 *
 * Why this suite exists in the shape it does: every function here is exercised against FIXTURES as
 * well as against the real repository. An assertion that only runs over what happens to be
 * installed passes trivially the day nothing is — and "the kit with no plugins" is the kit's own
 * default state, so a suite written only against reality would quietly stop meaning anything. The
 * fixtures are what keep it honest; the real-repo cases are what keep it true.
 *
 * The `config` project: no database, no network.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ledger } from '@rocketflare/kit-tools/plugins/internal/surface'
import {
  canonicalSpecifier,
  hashDrift,
  importSpecifiers,
  isDeclaredForPlugins,
  LEDGER_ENTRIES,
  ledgerEntryOfModule,
  missingFrom,
  moduleImports,
  PLUGIN_LEDGER_FILE,
  PUBLISHED_PLUGIN_CROSSINGS,
  pluginIdOfPath,
  readLedger,
  readPluginLedger,
  recordedCrossing,
  resolveSpecifier,
  usesDrift,
  usesHashes,
  usesOf,
} from '@rocketflare/kit-tools/plugins/internal/surface'
import { afterAll, describe, expect, it } from 'vitest'
import { scaffoldHashes } from '../../../../packages/kit-tools/src/plugins/plugin-sort.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

// ---- fixtures -----------------------------------------------------------------------------------

const temporary: string[] = []

/** A throwaway repo root with exactly these files, so a walk has something deterministic to find. */
function fixtureRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-surface-'))
  temporary.push(dir)
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, body)
  }
  return dir
}

/** A `docs/plugin-surface.json` with these `entry :: kind :: name` members and nothing else. */
const surfaceJson = (rows: string[]) =>
  JSON.stringify({
    schemaVersion: 1,
    aliases: {},
    entries: [],
    members: rows.map(row => {
      const [entry, kind, name] = row.split(' :: ')
      return { entry, kind, name }
    }),
    moved: {},
  })

afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

// ---- readLedger ---------------------------------------------------------------------------------

describe('readLedger', () => {
  /**
   * Both member shapes, because the generator emits both and they are one key: a top-level export,
   * and an expanded interface member with a kind of `member` and a dotted name. Reading only the
   * first would report every context method a plugin calls as missing.
   */
  it('reads a top-level member and an expanded interface member alike', () => {
    const root = fixtureRepo({
      'docs/plugin-surface.json': surfaceJson([
        '@/plugins/api :: function :: requestCtx',
        '@/plugins/api :: member :: RequestCtx.guard',
      ]),
    })
    const ledger = readLedger(root) as Ledger
    expect(ledger.size).toBe(2)
    expect(ledger.has('@/plugins/api', 'requestCtx')).toBe(true)
    expect(ledger.has('@/plugins/api', 'RequestCtx.guard')).toBe(true)
    expect(ledger.get('@/plugins/api', 'RequestCtx.guard')).toEqual({
      entry: '@/plugins/api',
      kind: 'member',
      name: 'RequestCtx.guard',
    })
    // Another entry's symbol of the same name is a different member; the key carries the entry.
    expect(ledger.has('@/plugins/api/ui', 'requestCtx')).toBe(false)
  })

  /**
   * Null, never a throw, for each of the ways there can be nothing to read — all of which are
   * real states of somebody's checkout, a host older than 0.47.0 with only the Markdown among
   * them. The caller owns treating null as its own failure;
   * `missingFrom` cannot tell "nothing missing" from "nothing to compare against".
   */
  it('answers null when there is no JSON, or only the old Markdown ledger', () => {
    expect(readLedger(fixtureRepo({}))).toBeNull()
    expect(
      readLedger(
        fixtureRepo({
          'docs/plugin-api.md':
            '## Surface ledger\n\n```text\n@/plugins/api :: function :: x :: -\n```\n',
        })
      )
    ).toBeNull()
  })

  it('reads the real ledger, and every entry it names is a declared entry', () => {
    const ledger = readLedger(REPO_ROOT) as Ledger
    expect(ledger).not.toBeNull()
    expect(ledger.size).toBeGreaterThan(400)
    const labels = new Set(LEDGER_ENTRIES.map(e => e.import))
    for (const member of ledger.members.values()) {
      expect(labels.has(member.entry), member.entry).toBe(true)
    }
    // The capability index's own first row, as a canary that the key shape still matches reality.
    expect(ledger.has('@/plugins/api', 'requestCtx')).toBe(true)
    expect(ledger.has('@/plugins/api', 'RequestCtx.guard')).toBe(true)
  })
})

// ---- resolving an import back to an entry -------------------------------------------------------

describe('ledgerEntryOfModule', () => {
  it('matches an entry exactly, never by prefix', () => {
    expect(ledgerEntryOfModule('apps/web/src/plugins/api/index.ts')).toBe('@/plugins/api')
    expect(ledgerEntryOfModule('apps/web/src/plugins/api')).toBe('@/plugins/api')
    // A prefix rule would fold the peers into the barrel and report every peer symbol as missing.
    expect(ledgerEntryOfModule('apps/web/src/plugins/api/peers')).toBe('@/plugins/api/peers')
    expect(ledgerEntryOfModule('apps/web/src/api/services/jobs')).toBeNull()
    expect(ledgerEntryOfModule(null)).toBeNull()
  })

  it('resolves the spellings a plugin actually writes', () => {
    const from = 'apps/web/src/plugins/orders/api/routes.ts'
    expect(ledgerEntryOfModule(resolveSpecifier(from, '@/plugins/api'))).toBe('@/plugins/api')
    expect(
      ledgerEntryOfModule(
        resolveSpecifier('apps/web/src/plugins/orders/db/schema/x.ts', '../../../../db/schema/kit')
      )
    ).toBe('@/db/schema/kit')
    expect(
      ledgerEntryOfModule(resolveSpecifier('apps/cli/src/plugins/orders/index.ts', '../api'))
    ).toBe("'../api' (apps/cli/src/plugins/api.ts)")
    expect(ledgerEntryOfModule(resolveSpecifier(from, 'zod'))).toBeNull()
  })
})

// ---- moduleImports ------------------------------------------------------------------------------

describe('moduleImports', () => {
  /**
   * The shapes that all mean "this file uses that symbol". A regex over them is a check that stops
   * matching without saying so, which is why this is a parse.
   */
  it('reads named, aliased, type-only and re-exported bindings', () => {
    const imports = moduleImports(
      [
        "import { createRouter } from '@/plugins/api'",
        "import type { RequestCtx } from '@/plugins/api'",
        "import { type Database, requestCtx as rc } from '@/plugins/api'",
        "import * as everything from '@/plugins/api/ui'",
        "export { validate } from '@/plugins/api'",
      ].join('\n')
    )
    const names = imports.flatMap(i => i.names)
    expect(names).toEqual(['createRouter', 'RequestCtx', 'Database', 'requestCtx', 'validate'])
    expect(imports[1].typeOnly).toBe(true)
    expect(imports[3]).toMatchObject({ namespace: true, names: [] })
    expect(imports[0].line).toBe(1)
  })

  /**
   * `staticImports` gets no file name, so a `.tsx` or `.d.mts` source arrives named `.ts`; the
   * parse retries rather than losing every import after the first JSX. A real syntax error is a
   * throw naming the file — the parser yields nothing past it, and a shorter list of uses is a
   * plugin measured as using less than it does.
   */
  it('reads JSX and declarations under a .ts name, and throws on a syntax error', () => {
    const jsx = ["import { api } from '@/plugins/api/ui'", 'export const A = () => <div />'].join(
      '\n'
    )
    expect(moduleImports(jsx).map(i => i.names)).toEqual([['api']])
    const dts = "import type { A } from '@/plugins/api'\nexport declare const x: A"
    expect(moduleImports(dts).map(i => i.names)).toEqual([['A']])
    expect(() => moduleImports("import { a } from '@/plugins/api'\nconst = ;", 'p.ts')).toThrow(
      /^p\.ts: /
    )
  })
})

// ---- usesOf -------------------------------------------------------------------------------------

describe('usesOf', () => {
  const root = fixtureRepo({
    'apps/web/src/plugins/orders/api/routes.ts': [
      "import { z } from 'zod'",
      "import { createRouter, requestCtx } from '@/plugins/api'",
      "import type { RequestCtx } from '@/plugins/api'",
      "import { ORDERS_ENTITY } from '../shared'",
      "import { allTables } from '@/plugins/api/peers'",
    ].join('\n'),
    'apps/web/src/plugins/orders/shared.ts': "export const ORDERS_ENTITY = 'orders'",
    'apps/web/src/plugins/orders/db/schema/orders.ts':
      "import { tenantIsolation, tenantRef } from '../../../../db/schema/kit'",
    'apps/web/src/plugins/orders/tests/api/orders.test.ts':
      "import { createTestEnv, request } from '@testkit/integration'",
    'apps/cli/src/plugins/orders/index.ts': "import { requireClient } from '../api'",
    'packages/shared/src/plugins/orders/index.ts':
      "import type { SharedPlugin } from '../types'\nimport { paginationQuerySchema } from '../../pagination'",
    // Another plugin entirely: never this one's use.
    'apps/web/src/plugins/billing/api/routes.ts': "import { notify } from '@/plugins/api'",
  })

  it('is derived from the plugin’s own files, tests included', () => {
    expect(usesOf(root, 'orders')).toEqual({
      // Ledger entries first, in ledger order…
      '@/plugins/api': ['createRouter', 'requestCtx', 'RequestCtx'],
      '@/plugins/api/peers': ['allTables'],
      '@/db/schema/kit': ['tenantIsolation', 'tenantRef'],
      "'../api' (apps/cli/src/plugins/api.ts)": ['requireClient'],
      '@testkit/integration': ['createTestEnv', 'request'],
      // …then the declared entries the ledger does not cover, alphabetically. They are RECORDED
      // rather than dropped in the walk; `missingFrom` is what declines to judge them.
      '@rocketflare/shared/pagination': ['paginationQuerySchema'],
      '@rocketflare/shared/plugins/types': ['SharedPlugin'],
    })
  })

  /**
   * A type is part of the surface: removing one breaks a plugin exactly as removing a value does,
   * it just breaks at compile time. So `RequestCtx` above is not an oversight — it is the point.
   */
  it('counts a type-only import', () => {
    expect(usesOf(root, 'orders')['@/plugins/api']).toContain('RequestCtx')
  })

  /**
   * Third-party packages and the plugin's own files are absent: there is no host surface on the
   * other side of either, so there is nothing to compare against. Another plugin's imports are
   * absent for the same reason — `deepImportIssue` is what rules on whether reaching there was
   * allowed at all.
   */
  it('ignores third-party, intra-plugin and cross-plugin imports', () => {
    const uses = usesOf(root, 'orders')
    expect(Object.values(uses).flat()).not.toContain('z')
    expect(Object.values(uses).flat()).not.toContain('ORDERS_ENTITY')
    expect(Object.values(uses).flat()).not.toContain('notify')
  })

  /**
   * **A declared entry that is not ledgered is RECORDED, not dropped.** The whole of
   * `packages/shared/src` is importable while only part of it is ledgered, and keying the walk by
   * ledger entry alone meant a plugin importing `@rocketflare/shared/pagination` measured as using
   * *nothing* — indistinguishable from a plugin that imports nothing at all. Losing the
   * measurement in the walk is the silent drift this machinery exists to remove, so the data is
   * kept here and `missingFrom` owns the policy of which entries the ledger may judge.
   */
  it('records an importable entry the ledger does not cover', () => {
    expect(usesOf(root, 'orders')['@rocketflare/shared/pagination']).toEqual([
      'paginationQuerySchema',
    ])
  })

  it('leaves an unledgered entry out of the DIFF, which is where the policy lives', () => {
    const uses = { '@rocketflare/shared/pagination': ['paginationQuerySchema'] }
    const onlyApi = readLedger(
      fixtureRepo({
        'docs/plugin-surface.json': surfaceJson(['@/plugins/api :: function :: requestCtx']),
      })
    ) as Ledger
    // The ledger carries no `@rocketflare/shared/pagination` row, so it is not entitled to judge
    // that entry — reporting every symbol under it as missing would be a flood that says nothing.
    expect(missingFrom(uses, onlyApi)).toEqual([])
  })

  it('answers an empty object for a plugin that is not installed', () => {
    expect(usesOf(root, 'nothing-here')).toEqual({})
  })
})

// ---- missingFrom --------------------------------------------------------------------------------

describe('missingFrom', () => {
  const ledger = readLedger(
    fixtureRepo({
      'docs/plugin-surface.json': surfaceJson([
        '@/plugins/api :: function :: requestCtx',
        '@/plugins/api :: function :: createRouter',
        '@/plugins/api/ui :: const :: api',
      ]),
    })
  ) as Ledger

  it('is empty when everything a plugin names is provided', () => {
    expect(missingFrom({ '@/plugins/api': ['requestCtx', 'createRouter'] }, ledger)).toEqual([])
  })

  /** A symbol that exists nowhere: named, with no suggestion invented for it. */
  it('reports a removed symbol with no suggestion', () => {
    expect(missingFrom({ '@/plugins/api': ['withAuthAndDb'] }, ledger)).toEqual([
      { entry: '@/plugins/api', symbol: 'withAuthAndDb', suggestion: null },
    ])
  })

  /**
   * The common case, and the one worth computing: the surface was reorganised rather than cut, so
   * the replacement import is a FACT rather than a guess.
   */
  it('reports a moved symbol with the exact replacement import', () => {
    expect(missingFrom({ '@/plugins/api': ['api'] }, ledger)).toEqual([
      {
        entry: '@/plugins/api',
        symbol: 'api',
        suggestion: "import { api } from '@/plugins/api/ui'",
      },
    ])
  })

  /** Nothing in the set difference can throw — that is the whole reason it replaces a matcher. */
  it('never throws, whatever it is handed', () => {
    expect(missingFrom(null, ledger)).toEqual([])
    expect(missingFrom({}, ledger)).toEqual([])
    expect(missingFrom({ '@/plugins/api': [] }, ledger)).toEqual([])
    // A null ledger yields an empty list: the CALLER owns treating that as its own failure.
    expect(missingFrom({ '@/plugins/api': ['anything'] }, null)).toEqual([])
  })

  /**
   * The live canary. `example-feature` is migrated onto the contract and vendored with the kit, so
   * every symbol it names must be in the ledger this checkout emits — if this fails, either the
   * document is stale or the reference plugin has reached for something the kit no longer provides.
   */
  it('finds nothing missing for the reference plugin against the real ledger', () => {
    const real = readLedger(REPO_ROOT)
    const uses = usesOf(REPO_ROOT, 'example-feature')
    expect(Object.keys(uses).length).toBeGreaterThan(0)
    expect(missingFrom(uses, real)).toEqual([])
  })
})

describe('a plugin or kit code built as a workspace package', () => {
  it('places packages/plugin-<id> in plugin <id>, and maps package names both ways', () => {
    expect(pluginIdOfPath('packages/plugin-orders/src/api/routes.ts')).toBe('orders')
    expect(pluginIdOfPath('packages/kit-core/src/db/client.ts')).toBeNull()
    expect(resolveSpecifier('x.ts', '@rocketflare/kit-sdk')).toBe('packages/kit-sdk/src/index')
    expect(resolveSpecifier('x.ts', '@rocketflare/plugin-orders/ui')).toBe(
      'packages/plugin-orders/src/ui'
    )
    expect(canonicalSpecifier('packages/kit-sdk/src/index.ts')).toBe('@rocketflare/kit-sdk')
    expect(canonicalSpecifier('packages/kit-core/src/tables/users.ts')).toBe(
      '@rocketflare/kit-core/tables/users'
    )
  })

  it('measures what a plugin package uses of a declared package entry', () => {
    const root = fixtureRepo({
      'packages/plugin-orders/src/index.ts': [
        "import { createRouter } from '@rocketflare/kit-sdk'",
        "import { paginationQuerySchema } from '@rocketflare/kit-contracts/pagination'",
        "import { notDeclared } from '@rocketflare/kit-core'",
        "import { own } from './own'",
      ].join('\n'),
      'packages/plugin-orders/src/own.ts': 'export const own = 1',
    })
    expect(usesOf(root, 'orders')).toEqual({
      '@rocketflare/kit-contracts/pagination': ['paginationQuerySchema'],
      '@rocketflare/kit-sdk': ['createRouter'],
    })
  })
})

// ---- the plugin side of the ledger (step 8 L4) --------------------------------------------------

describe('the plugin import rule vocabulary', () => {
  it('declares the plugin API entries, never the SDK files behind the barrel', () => {
    expect(isDeclaredForPlugins('apps/web/src/plugins/api/index.ts')).toBe(true)
    expect(isDeclaredForPlugins('apps/web/src/plugins/api/ui-wiring.ts')).toBe(true)
    expect(isDeclaredForPlugins('apps/web/src/plugins/api/ai.ts')).toBe(false)
    expect(isDeclaredForPlugins('apps/web/src/plugins/api/http')).toBe(false)
    expect(isDeclaredForPlugins('packages/shared/src/pagination.ts')).toBe(true)
    expect(isDeclaredForPlugins('apps/web/src/db/client.ts')).toBe(false)
  })

  it('covers a recorded crossing for the release it was recorded at and earlier, never later', () => {
    const [ai] = PUBLISHED_PLUGIN_CROSSINGS
    expect(ai?.plugin).toBe('sites')
    expect(recordedCrossing('sites', '0.13.1', 'apps/web/src/plugins/api/ai')).toBe(ai)
    expect(recordedCrossing('sites', '0.12.0', 'apps/web/src/plugins/api/ai.ts')).toBe(ai)
    expect(recordedCrossing('sites', '0.13.2', 'apps/web/src/plugins/api/ai.ts')).toBeNull()
    expect(recordedCrossing('sites', null, 'apps/web/src/plugins/api/ai.ts')).toBeNull()
    expect(recordedCrossing('inbox', '0.13.1', 'apps/web/src/plugins/api/ai.ts')).toBeNull()
  })

  it('reads every module specifier, a type-level and a dynamic import included', () => {
    const source = [
      "import type { A } from '@/plugins/api'",
      "export { b } from './b'",
      "type Db = typeof import('@/db/client')",
      "const lazy = () => import('./page')",
      "declare module '@rocketflare/shared/kit/registry' {}",
      "const notAnImport = 'import(@/x)'",
    ].join('\n')
    expect(importSpecifiers(source, 'x.ts')).toEqual([
      { specifier: '@/plugins/api', typeOnly: true, line: 1 },
      { specifier: './b', typeOnly: false, line: 2 },
      { specifier: '@/db/client', typeOnly: true, line: 3 },
      { specifier: './page', typeOnly: false, line: 4 },
      { specifier: '@rocketflare/shared/kit/registry', typeOnly: true, line: 5 },
    ])
  })
})

describe('uses, recorded against derived', () => {
  it('names what is used and not recorded, and what is recorded and not used', () => {
    expect(
      usesDrift(
        { '@/plugins/api': ['requestCtx', 'gone'], '@/db/schema/kit': ['tenantRef'] },
        { '@/plugins/api': ['createRouter', 'requestCtx'], '@/db/schema/kit': ['tenantRef'] }
      )
    ).toEqual({
      unrecorded: [{ entry: '@/plugins/api', symbol: 'createRouter' }],
      unused: [{ entry: '@/plugins/api', symbol: 'gone' }],
    })
    expect(usesDrift(undefined, {})).toEqual({ unrecorded: [], unused: [] })
  })
})

describe('hashes, recorded against the plugin ledger', () => {
  type FixtureRow = { hash: string | null; refs?: string[]; deprecated?: unknown }
  const ledgerOf = (rows: Record<string, FixtureRow>) => {
    const root = fixtureRepo({
      [PLUGIN_LEDGER_FILE]: JSON.stringify({
        rows: Object.fromEntries(
          Object.entries(rows).map(([k, r]) => [k, { kind: 'type', refs: [], ...r }])
        ),
      }),
    })
    const ledger = readPluginLedger(root)
    if (!ledger) throw new Error('fixture ledger did not read')
    return ledger
  }
  const rows: Record<string, FixtureRow> = {
    '@/plugins/api#toolCtx': { hash: 'aaaaaaaaaaaa', refs: ['ToolCtx'] },
    '@/plugins/api#ToolCtx': { hash: 'bbbbbbbbbbbb', refs: ['Database'] },
    '@/plugins/api#Database': { hash: 'cccccccccccc' },
    '@rocketflare/shared/jobs#JobType': { hash: null },
  }
  const uses = { '@/plugins/api': ['toolCtx'], '@rocketflare/shared/jobs': ['JobType'] }
  const without = (key: string) =>
    Object.fromEntries(Object.entries(rows).filter(([k]) => k !== key))

  it('records each used row and every row it reaches, never a registry-shaped one', () => {
    expect(usesHashes(uses, ledgerOf(rows))).toEqual({
      '@/plugins/api#Database': 'cccccccccccc',
      '@/plugins/api#ToolCtx': 'bbbbbbbbbbbb',
      '@/plugins/api#toolCtx': 'aaaaaaaaaaaa',
    })
    expect(usesHashes(uses, null)).toEqual({})
  })

  it('finds a change through refs, a missing row, a vanished ref and a deprecation', () => {
    const recorded = usesHashes(uses, ledgerOf(rows))
    expect(hashDrift(uses, recorded, ledgerOf(rows))).toEqual({
      missing: [],
      changed: [],
      goneRefs: [],
      deprecated: [],
    })
    const moved = ledgerOf({ ...rows, '@/plugins/api#Database': { hash: '000000000000' } })
    expect(hashDrift(uses, recorded, moved).changed).toEqual([
      {
        entry: '@/plugins/api',
        symbol: 'toolCtx',
        own: false,
        through: ['@/plugins/api#Database'],
      },
    ])
    const own = ledgerOf({
      ...rows,
      '@/plugins/api#toolCtx': {
        hash: '111111111111',
        refs: ['ToolCtx'],
        deprecated: { since: null, use: 'agentCtx' },
      },
    })
    expect(hashDrift(uses, recorded, own).changed).toEqual([
      { entry: '@/plugins/api', symbol: 'toolCtx', own: true, through: [] },
    ])
    expect(hashDrift(uses, recorded, own).deprecated).toEqual([
      { entry: '@/plugins/api', symbol: 'toolCtx', use: 'agentCtx' },
    ])
    expect(hashDrift(uses, recorded, ledgerOf(without('@/plugins/api#toolCtx'))).missing).toEqual([
      { entry: '@/plugins/api', symbol: 'toolCtx' },
    ])
    expect(hashDrift(uses, recorded, ledgerOf(without('@/plugins/api#Database'))).goneRefs).toEqual(
      ['@/plugins/api#Database']
    )
  })

  it('compares nothing without a ledger (a copy) or without recorded hashes (a published release)', () => {
    const empty = { missing: [], changed: [], goneRefs: [], deprecated: [] }
    expect(hashDrift(uses, { '@/plugins/api#toolCtx': 'ffffffffffff' }, null)).toEqual(empty)
    expect(hashDrift(uses, undefined, ledgerOf(rows))).toEqual(empty)
    expect(readPluginLedger(fixtureRepo({ 'x.txt': '' }))).toBeNull()
  })

  /**
   * The vendored reference plugin is the first manifest to carry hashes, and it stays FRESH: its
   * recorded `uses` is what its source imports and its `hashes` are this checkout's rows. Stale?
   * Run `pnpm kit:ledger`, then `pnpm plugin export example-feature --in-place`.
   */
  it('keeps the reference plugin manifest fresh: uses and hashes as this checkout derives them', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'apps/web/src/plugins/example-feature/plugin.json'), 'utf8')
    )
    const derived = usesOf(REPO_ROOT, 'example-feature')
    expect(manifest.uses).toEqual(derived)
    expect(manifest.hashes).toEqual(usesHashes(derived, readPluginLedger(REPO_ROOT)))
    expect(Object.keys(manifest.hashes).length).toBeGreaterThan(0)
  })

  /** Its `scaffold.hashes` too: each scaffold file as this checkout has it. Stale? `--in-place`. */
  it('keeps the reference plugin manifest fresh: the scaffold hashes', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'apps/web/src/plugins/example-feature/plugin.json'), 'utf8')
    )
    const files = [
      'apps/web/src/plugins/example-feature',
      'packages/shared/src/plugins/example-feature',
      'apps/cli/src/plugins/example-feature',
    ].flatMap(dir =>
      readdirSync(path.join(REPO_ROOT, dir), { recursive: true, withFileTypes: true })
        .filter(e => e.isFile())
        .map(e =>
          path.relative(REPO_ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/')
        )
    )
    const hashes = scaffoldHashes(manifest, files, f => readFileSync(path.join(REPO_ROOT, f)))
    expect(manifest.scaffold.hashes).toEqual(hashes)
    expect(Object.keys(hashes ?? {}).length).toBeGreaterThan(0)
  })
})
