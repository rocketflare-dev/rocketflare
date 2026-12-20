/**
 * The primitive an OBSERVED compatibility check is built on: the kit emits a ledger of what
 * it provides, a plugin's use is derived from its own imports, and the answer is the set difference
 * between them.
 *
 * Why this suite exists in the shape it does: every function here is exercised against FIXTURES.
 * An assertion that only runs over what happens to be installed passes trivially the day nothing
 * is — and "the kit with no plugins" is the kit's own default state, so a suite written only
 * against reality would quietly stop meaning anything. The fixtures are what keep it honest; the
 * real-repo case (the checkout's own ledger) is kit-only, in
 * `apps/web/tests/kit-only/kit-tools/surface.test.ts`, and keeps it true.
 *
 * The `config` project: no database, no network.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Ledger } from '../../src/plugins/internal/surface.mjs'
import {
  canonicalSpecifier,
  importSpecifiers,
  isDeclaredForPlugins,
  ledgerEntryOfModule,
  missingFrom,
  moduleImports,
  pluginIdOfPath,
  readLedger,
  resolveSpecifier,
  usesDrift,
  usesOf,
} from '../../src/plugins/internal/surface.mjs'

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

/** A `packages/kit-tools/plugin-surface.json` with these `entry :: kind :: name` members and nothing else. */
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
      'packages/kit-tools/plugin-surface.json': surfaceJson([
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

  it('reads the old path only on a host that has no new one', () => {
    const at = (name: string) => surfaceJson([`@/plugins/api :: function :: ${name}`])
    const old = { 'docs/plugin-surface.json': at('old') }
    expect(readLedger(fixtureRepo(old))?.has('@/plugins/api', 'old')).toBe(true)
    const both = { ...old, 'packages/kit-tools/plugin-surface.json': at('new') }
    expect(readLedger(fixtureRepo(both))?.has('@/plugins/api', 'new')).toBe(true)
    expect(readLedger(fixtureRepo(both))?.has('@/plugins/api', 'old')).toBe(false)
    const broken = { ...old, 'packages/kit-tools/plugin-surface.json': '{ not json' }
    expect(readLedger(fixtureRepo(broken))).toBeNull()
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

// ---- missingFrom --------------------------------------------------------------------------------

describe('missingFrom', () => {
  const ledger = readLedger(
    fixtureRepo({
      'packages/kit-tools/plugin-surface.json': surfaceJson([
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
        "import { paginationQuerySchema } from '@rocketflare/shared/pagination'",
        "import { notDeclared } from '@rocketflare/kit-core'",
        "import { own } from './own'",
      ].join('\n'),
      'packages/plugin-orders/src/own.ts': 'export const own = 1',
    })
    expect(usesOf(root, 'orders')).toEqual({
      '@rocketflare/shared/pagination': ['paginationQuerySchema'],
      '@rocketflare/kit-sdk': ['createRouter'],
    })
  })
})

// ---- the plugin side of the ledger --------------------------------------------------------------

describe('the plugin import rule vocabulary', () => {
  it('declares the kit packages a plugin imports, never an app module', () => {
    expect(isDeclaredForPlugins('packages/kit-sdk/src/http.ts')).toBe(true)
    expect(isDeclaredForPlugins('packages/kit-sdk/src/ui-wiring.ts')).toBe(true)
    expect(isDeclaredForPlugins('apps/web/src/plugins/api/index.ts')).toBe(false)
    expect(isDeclaredForPlugins('apps/web/src/plugins/api/ai.ts')).toBe(false)
    expect(isDeclaredForPlugins('packages/shared/src/pagination.ts')).toBe(true)
    expect(isDeclaredForPlugins('apps/web/src/db/client.ts')).toBe(false)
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
