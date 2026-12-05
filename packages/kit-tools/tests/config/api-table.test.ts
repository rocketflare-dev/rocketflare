/**
 * The API table an app carries (`packages/kit-tools/api.json`) and the one comparison every caller
 * makes with it: a plugin's recorded `uses` and `hashes` against a table → compatible, incompatible
 * (each member named and why), or unknown (and why). Fixture tables only, plus one read of the
 * table this checkout ships. The `config` project: no database, no network.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ApiTable } from '../../src/plugins/internal/api-table.mjs'
import {
  API_TABLE_FILE,
  apiFindingAdvice,
  apiRange,
  apiTableHashes,
  compareWithApiTable,
  describeApiFinding,
  nextMinor,
  parseApiTable,
  readApiTable,
  readApiTableState,
} from '../../src/plugins/internal/api-table.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const temporary: string[] = []
afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

/** A table in the file's own shape: members by entry, `through` by module, `removed` flat. */
function tableOf(
  members: Record<string, unknown>,
  { removed = {}, through = {}, kitVersion = '1.2.0', format = 1 } = {}
): ApiTable {
  const parsed = parseApiTable({ format, members, through, removed }, { kitVersion })
  if (!parsed.table) throw new Error(parsed.error)
  return parsed.table
}

// `toolCtx` reaches `ToolCtx`, which reaches a kit-internal `Logger`; `JobType` is app-shaped.
const MEMBERS = {
  '@rocketflare/kit-sdk/ai': {
    toolCtx: { hash: 'aaaaaaaaaaaa', refs: ['ToolCtx'] },
    ToolCtx: { hash: 'bbbbbbbbbbbb', refs: ['kit-core/./logger#Logger'] },
    recordActivity: { hash: 'eeeeeeeeeeee', deprecated: { use: 'recordActivityAs', since: null } },
    recordActivityAs: 'ffffffffffff',
  },
  '@/plugins/api': {
    toolCtx: '@rocketflare/kit-sdk/ai#toolCtx',
    createRouter: '111111111111',
  },
  '@rocketflare/shared/jobs': { JobType: null },
  '@testkit/unit': '@rocketflare/kit-testkit/unit',
  '@rocketflare/kit-testkit/unit': { makeCtx: '222222222222' },
}
const THROUGH = { 'kit-core/./logger': { Logger: 'cccccccccccc' } }
const table = tableOf(MEMBERS, { through: THROUGH })
const uses = {
  '@/plugins/api': ['createRouter', 'toolCtx'],
  '@rocketflare/shared/jobs': ['JobType'],
}
const recorded = { uses, hashes: apiTableHashes(uses, table) }

describe('the API table file', () => {
  it('reads members by entry, bare refs in their own entry, pointers, aliases and through rows', () => {
    expect(table.members.get('@rocketflare/kit-sdk/ai#toolCtx')?.refs).toEqual([
      '@rocketflare/kit-sdk/ai#ToolCtx',
    ])
    // A re-export is the row of the member that writes its declaration.
    expect(table.members.get('@/plugins/api#toolCtx')).toBe(
      table.members.get('@rocketflare/kit-sdk/ai#toolCtx')
    )
    expect(table.members.get('@testkit/unit#makeCtx')?.hash).toBe('222222222222')
    expect(table.row('kit-core/./logger#Logger')?.hash).toBe('cccccccccccc')
    expect(table.members.get('@rocketflare/shared/jobs#JobType')?.hash).toBeNull()
    expect(table.entries.has('@testkit/unit')).toBe(true)
  })

  it('ignores keys it does not know, and refuses a newer format or a broken file', () => {
    expect(parseApiTable({ format: 1, members: {}, later: { x: 1 } }).table).toBeTruthy()
    expect(parseApiTable({ format: 2, members: {} }).error).toMatch(/format 2.*upgrade the kit/)
    expect(parseApiTable('{').error).toMatch(/is not JSON/)
    expect(parseApiTable({ members: {} }).error).toMatch(/no format/)
    expect(parseApiTable({ format: 1, members: { e: { a: 'f#nowhere' } } }).error).toMatch(
      /pointing at f#nowhere/
    )
  })

  it('records each used member and every row it reaches, never an app-shaped one', () => {
    expect(recorded.hashes).toEqual({
      '@/plugins/api#createRouter': '111111111111',
      '@/plugins/api#toolCtx': 'aaaaaaaaaaaa',
      '@rocketflare/kit-sdk/ai#ToolCtx': 'bbbbbbbbbbbb',
      'kit-core/./logger#Logger': 'cccccccccccc',
    })
    expect(apiTableHashes(uses, null)).toEqual({})
  })

  it('is shipped by this checkout, readable, with its release beside it', () => {
    const state = readApiTableState(REPO_ROOT)
    expect(state.reason).toBeNull()
    expect(state.table?.members.size).toBeGreaterThan(1000)
    expect(state.table?.kitVersion).toMatch(/^\d+\.\d+\.\d+$/)
    const empty = mkdtempSync(path.join(os.tmpdir(), 'rf-api-table-'))
    temporary.push(empty)
    expect(readApiTable(empty)).toBeNull()
    expect(readApiTableState(empty).reason).toContain(API_TABLE_FILE)
    mkdirSync(path.join(empty, 'packages/kit-tools'), { recursive: true })
    writeFileSync(path.join(empty, API_TABLE_FILE), '{"format": 9, "members": {}}')
    expect(readApiTableState(empty).reason).toMatch(/format 9/)
  })
})

describe('compareWithApiTable', () => {
  it('is compatible when every recorded hash matches', () => {
    const r = compareWithApiTable(recorded, table)
    expect(r).toMatchObject({ status: 'compatible', removed: [], changed: [], warnings: [] })
  })

  it('is incompatible on a removed member, naming its release and replacement', () => {
    const gone = tableOf(
      { ...MEMBERS, '@/plugins/api': { toolCtx: MEMBERS['@/plugins/api'].toolCtx } },
      { through: THROUGH, removed: { '@/plugins/api#createRouter': { in: null, use: 'router' } } }
    )
    const r = compareWithApiTable(recorded, gone)
    expect(r.status).toBe('incompatible')
    expect(r.removed).toEqual([
      {
        kind: 'removed',
        key: '@/plugins/api#createRouter',
        entry: '@/plugins/api',
        symbol: 'createRouter',
        in: null,
        use: 'router',
      },
    ])
    const plugin = { id: 'orders', version: '4.0.0', hashesFrom: '1.1.0' }
    expect(describeApiFinding(r.removed[0], gone, plugin)).toBe(
      'orders 4.0.0 uses `@/plugins/api#createRouter`, which kit 1.2.0 removed (use `router`)'
    )
    expect(apiFindingAdvice(r.removed[0], plugin, gone)).toMatch(
      /^upgrade the plugin .*`pnpm plugin upgrade orders`.*or remove it/
    )
  })

  it('calls a member with no row and no record missing, and points a newer plugin at the kit', () => {
    const older = tableOf(
      { ...MEMBERS, '@/plugins/api': { toolCtx: MEMBERS['@/plugins/api'].toolCtx } },
      { through: THROUGH, kitVersion: '1.0.0' }
    )
    const r = compareWithApiTable(recorded, older)
    expect(r.removed.map(f => f.kind)).toEqual(['missing'])
    expect(apiFindingAdvice(r.removed[0], { id: 'orders', hashesFrom: '1.2.0' }, older)).toMatch(
      /^upgrade the kit \(`pnpm kit:upgrade`\): the plugin was built against a newer kit/
    )
  })

  it('refuses a change to the member itself, and warns on a change to a type it only reaches', () => {
    const moved = tableOf(MEMBERS, { through: { 'kit-core/./logger': { Logger: '000000000000' } } })
    const reaches = compareWithApiTable(recorded, moved)
    expect(reaches.status).toBe('compatible')
    expect(reaches.changed).toEqual([])
    expect(reaches.warnings).toEqual([
      {
        kind: 'reaches-changed',
        key: '@/plugins/api#toolCtx',
        entry: '@/plugins/api',
        symbol: 'toolCtx',
        through: ['kit-core/./logger#Logger'],
      },
    ])
    expect(describeApiFinding(reaches.warnings[0], moved, { id: 'orders' })).toBe(
      'orders uses `@/plugins/api#toolCtx`, which reaches types that changed since the plugin was exported: `kit-core/./logger#Logger`, which it reaches'
    )
    const own = tableOf(
      {
        ...MEMBERS,
        '@/plugins/api': { ...MEMBERS['@/plugins/api'], createRouter: '999999999999' },
      },
      { through: THROUGH }
    )
    const r = compareWithApiTable(recorded, own)
    expect(r.status).toBe('incompatible')
    expect(r.changed).toEqual([
      {
        kind: 'changed',
        key: '@/plugins/api#createRouter',
        entry: '@/plugins/api',
        symbol: 'createRouter',
        own: true,
        through: [],
      },
    ])
    expect(describeApiFinding(r.changed[0], own, { id: 'orders', hashesFrom: '1.1.0' })).toBe(
      'orders uses `@/plugins/api#createRouter`, whose signature changed since the plugin was exported against kit 1.1.0: its own signature'
    )
    expect(apiFindingAdvice(r.changed[0], { id: 'orders', hashesFrom: '1.1.0' }, own)).toMatch(
      /re-run with `--accept-changed=@\/plugins\/api#createRouter`$/
    )
  })

  it('warns on a deprecated member with its replacement, a hash not recorded, and gone refs', () => {
    const r = compareWithApiTable(
      {
        uses: { '@rocketflare/kit-sdk/ai': ['recordActivity', 'recordActivityAs'] },
        hashes: {
          '@rocketflare/kit-sdk/ai#recordActivity': 'eeeeeeeeeeee',
          'x/./y#Gone': 'aaaaaaaaaaaa',
        },
      },
      table
    )
    expect(r.status).toBe('compatible')
    expect(r.warnings.map(w => w.kind)).toEqual(['deprecated', 'unrecorded', 'gone-refs'])
    expect(describeApiFinding(r.warnings[0], table, { id: 'orders' })).toBe(
      'orders uses `@rocketflare/kit-sdk/ai#recordActivity`, deprecated since kit 1.2.0 — use `recordActivityAs`; a release from 1.3.0 on may remove it'
    )
  })

  it('compares by name only without recorded hashes, and never judges an entry it does not cover', () => {
    const byName = compareWithApiTable({ uses }, table)
    expect(byName).toMatchObject({ status: 'unknown', removed: [], changed: [] })
    expect(byName.reason).toMatch(/records no hashes/)
    // By name, a member the table does not have is still known to be gone.
    const gone = compareWithApiTable({ uses: { '@/plugins/api': ['nope'] } }, table)
    expect(gone.status).toBe('incompatible')
    expect(compareWithApiTable({ uses: { '@/host/guide/x': ['y'] } }, table).removed).toEqual([])
  })

  it('calls every member of a kit subpath the table lacks missing; another kit package is outside the API', () => {
    // A whole subpath of a package the table covers: gone, not passed over.
    const gone = compareWithApiTable({ uses: { '@rocketflare/kit-sdk/old': ['thing'] } }, table)
    expect(gone.status).toBe('incompatible')
    expect(gone.removed).toEqual([
      expect.objectContaining({ kind: 'missing', key: '@rocketflare/kit-sdk/old#thing' }),
    ])
    // A kit package no plugin entry covers: a warning, by name, since nothing can compare it.
    const outside = compareWithApiTable({ uses: { '@rocketflare/kit-core/db': ['x'] } }, table)
    expect(outside.removed).toEqual([])
    expect(outside.warnings).toEqual([
      expect.objectContaining({ kind: 'outside-api', entry: '@rocketflare/kit-core/db' }),
    ])
    expect(describeApiFinding(outside.warnings[0], table, { id: 'orders' })).toContain(
      'not part of the kit API'
    )
    expect(compareWithApiTable(recorded, null)).toMatchObject({
      status: 'unknown',
      reason: 'there is no API table to compare with',
    })
  })
})

describe('apiRange: the kit releases a plugin fits', () => {
  const at = (v: string, over: Record<string, unknown> = {}, removed = {}) => ({
    version: v,
    table: tableOf({ ...MEMBERS, ...over }, { through: THROUGH, kitVersion: v, removed }),
  })
  const changedRouter = {
    '@/plugins/api': { ...MEMBERS['@/plugins/api'], createRouter: '999999999999' },
  }
  const noRouter = { '@/plugins/api': { toolCtx: MEMBERS['@/plugins/api'].toolCtx } }

  it('names the oldest and newest release of the run the newest fit sits in', () => {
    const range = apiRange(recorded, [
      at('1.3.0', noRouter, { '@/plugins/api#createRouter': { in: null, use: null } }),
      at('1.0.0', changedRouter),
      at('1.1.0'),
      at('1.2.0'),
    ])
    expect(range).toMatchObject({ fits: ['1.1.0', '1.2.0'], oldest: '1.1.0', newest: '1.2.0' })
    expect(range.results.map(r => [r.version, r.status])).toEqual([
      ['1.0.0', 'incompatible'],
      ['1.1.0', 'compatible'],
      ['1.2.0', 'compatible'],
      ['1.3.0', 'incompatible'],
    ])
    expect(range.results[3].removed).toEqual(['@/plugins/api#createRouter'])
  })

  it('takes a changed release in with acceptChanged, never a removed one, and none without hashes', () => {
    const tables = [at('1.0.0', changedRouter), at('1.1.0'), at('1.2.0', noRouter)]
    expect(apiRange(recorded, tables, { acceptChanged: true })).toMatchObject({
      oldest: '1.0.0',
      newest: '1.1.0',
    })
    expect(apiRange({ uses }, tables)).toMatchObject({ fits: [], oldest: null, newest: null })
    expect(nextMinor('1.2.7')).toBe('1.3.0')
  })
})
