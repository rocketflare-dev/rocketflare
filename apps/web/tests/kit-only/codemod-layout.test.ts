/**
 * The exact folder layout of the twelve kit packages (`scripts/codemod/layout.mjs`,
 * docs/plans/hybrid-kit-1-0-phase-b1.md §1.4, and phase-b2.md §1.2–1.4 for kit-tools, kit-testkit
 * and kit-evals), held to its rules over this checkout: every file the
 * planner assigns to the twelve is placed exactly once and no two share a destination; the tier
 * decides `internal/`; the standard root files carry their names; no folder is outside the size
 * limits without a listed reason; and the reviewed tree (docs/plans/hybrid-kit-1-0-phase-b1-tree.md)
 * is the generator's output. Since the move the files are the packages' folders (`movedFiles`),
 * each traced back to its 0.x path through the rules (`layoutOrigin`) or listed as added after
 * the move, so a later move is a rule edit plus `layout.mjs --write`, held by the same checks.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  FOLDER_LIMIT,
  folderOf,
  LAYOUT,
  LAYOUT_PACKAGES,
  layoutDestination,
  layoutOrigin,
  layoutSubpath,
  type PackageLayout,
  type PlacedFile,
  type PlannedFile,
  packageBeforeLayout,
  placeAll,
  plannedFiles,
  renderTree,
  STANDARD_ROOT_FILES,
  subpathBeforeLayout,
  unexplainedSizes,
} from '../../../../scripts/codemod/layout.mjs'
import { compareLedgers } from '../../../../scripts/codemod/rekey-check.mjs'
import {
  entryTier,
  INTERNAL_ENTRIES,
  movedPathOf,
  PACKAGE_ENTRIES,
  PACKAGE_ROOTS,
  subpathOf,
} from '../../../../scripts/lib/kit-packages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const TREE = 'docs/plans/hybrid-kit-1-0-phase-b1-tree.md'

let files: PlannedFile[]
let placed: PlacedFile[]
let problems: string[]

beforeAll(async () => {
  const planned = await plannedFiles(REPO_ROOT)
  expect(planned.problems).toEqual([])
  files = planned.files
  ;({ placed, problems } = placeAll(files))
})

describe('the layout over this checkout', () => {
  it('places every file the planner assigns to the twelve packages exactly once, each rule placing some', () => {
    expect(problems).toEqual([])
    expect(new Set(files.map(f => f.pkg))).toEqual(new Set(LAYOUT_PACKAGES))
    expect(placed.map(p => p.file).sort()).toEqual(files.map(f => f.file).sort())
  })

  it('lands no two files on one destination, and no two modules on one subpath', () => {
    const dests = placed.map(p => `${p.pkg}/${p.dest}`)
    expect(dests.length - new Set(dests).size).toBe(0)
    // A module's hand-written types (`x.d.mts` beside `x.mjs`) share its subpath by design.
    const subs = placed
      .filter(p => p.tier !== 'private' && !p.dest.endsWith('.d.mts'))
      .map(p => `${p.pkg}${p.subpath}`)
    expect(subs.length - new Set(subs).size).toBe(0)
  })

  it('puts every kit-internal module, and only those, in an internal/ folder', () => {
    const wrong = placed.filter(
      p => (p.tier === 'kit-internal') !== /(^|\/)internal\//.test(p.dest)
    )
    expect(wrong.map(p => `${p.tier} ${p.file} → ${p.dest}`)).toEqual([])
    // One internal/ per area, directly under the area: an area's tables/ is part of it, so a
    // kit-internal table is `<area>/internal/tables/<t>.ts`, never `<area>/tables/internal/`.
    for (const p of placed.filter(x => x.tier === 'kit-internal')) {
      expect(p.dest.split('/').filter(s => s === 'internal')).toHaveLength(1)
      const dir = folderOf(p.dest).replace(/\/tables$/, '')
      expect(path.posix.basename(dir), p.dest).toBe('internal')
    }
    expect(placed.filter(p => p.dest.includes('tables/internal/')).map(p => p.dest)).toEqual([])
  })

  it('names the standard root files as §1.4 does, and gives a root no other file by those names', () => {
    const standard = new Set(Object.keys(STANDARD_ROOT_FILES))
    const source =
      /\/kit-unit\.ts$|\/db\/schema\/pkg\/|^apps\/web\/src\/kit-config\/core\.ts$|\/services\/(ai|agents|mcp)\/config\.ts$/
    const atRoot = placed.filter(p => ['', 'internal'].includes(folderOf(p.dest)))
    const impostors = atRoot.filter(
      p => standard.has(path.posix.basename(p.dest)) && !source.test(p.file ?? '')
    )
    // Three packages hold no slice and use the word for their own thing: kit-cli's `config.ts` is
    // the CLI's stored config (`~/.rocketflare/config.json`), each kit-platform-cloudflare
    // module is named for the Platform capability it implements (`database`, `storage`, `queue`),
    // and kit-testkit's `unit.ts` is `@testkit/unit`, the entry a plugin's tests import by name.
    expect(impostors.map(p => `${p.pkg}:${p.dest}`).sort()).toEqual([
      'kit-cli:config.ts',
      'kit-platform-cloudflare:database.ts',
      'kit-testkit:unit.ts',
    ])
    // A database view below the root is one of kit-ai's contexts' (spend, models, knowledge).
    const views = placed
      .filter(p => p.file?.endsWith('-database.ts'))
      .map(p => `${p.pkg}:${p.dest}`)
    expect(views.sort()).toEqual([
      'kit-agents:internal/database.ts',
      'kit-ai:internal/database.ts',
      'kit-ai:knowledge/internal/database.ts',
      'kit-ai:models/internal/database.ts',
      'kit-ai:spend/internal/database.ts',
      'kit-mcp:internal/database.ts',
    ])
    const unitFiles = placed.filter(p => /\/kit-unit\.ts$/.test(p.file ?? ''))
    expect(unitFiles.map(p => `${p.pkg}:${p.dest}`).sort()).toEqual(
      ['kit-agents', 'kit-ai', 'kit-core', 'kit-mcp'].map(id => `${id}:unit.ts`)
    )
    for (const p of placed.filter(x => /db\/schema\/pkg\//.test(x.file ?? ''))) {
      const base = path.posix.basename(p.file ?? '', '.ts')
      const kind = base.endsWith('-database')
        ? 'database.ts'
        : base.endsWith('-relations')
          ? 'relations.ts'
          : base.endsWith('-supplements')
            ? 'supplements.ts'
            : 'schema.ts'
      expect(path.posix.basename(p.dest), p.file ?? '').toBe(kind)
    }
    const slices = [
      'kit-config/core.ts',
      'services/ai/config.ts',
      'services/agents/config.ts',
      'services/mcp/config.ts',
    ]
    for (const s of slices) {
      const p = placed.find(x => x.file?.endsWith(s))
      expect(p?.dest, s).toBe('config.ts')
    }
  })

  it('keeps every folder inside the size limits or lists the reason', () => {
    expect(FOLDER_LIMIT).toBe(20)
    expect(unexplainedSizes(placed)).toEqual([])
    // A listed reason names a folder that exists, so a stale one cannot linger.
    for (const id of LAYOUT_PACKAGES) {
      const folders = new Set(placed.filter(p => p.pkg === id).map(p => folderOf(p.dest)))
      for (const f of [...Object.keys(LAYOUT[id].large), ...Object.keys(LAYOUT[id].single)]) {
        expect(folders.has(f), `${id}: ${f}`).toBe(true)
      }
    }
  })

  it('has no grab-bag folder and describes every folder it makes', () => {
    const grab = /(^|\/)(misc|utils?|common|helpers?)(\/|$)/
    expect(placed.filter(p => grab.test(folderOf(p.dest))).map(p => p.dest)).toEqual([])
    for (const id of LAYOUT_PACKAGES) {
      const named = placed
        .filter(p => p.pkg === id)
        .map(p => folderOf(p.dest))
        .filter(f => !/(^|\/)(internal|tables)$/.test(f))
      for (const f of new Set(named))
        expect(LAYOUT[id].folders[f], `${id}: ${f || '.'}`).toBeTypeOf('string')
    }
  })

  it("is the map's one placement: movedPathOf and subpathOf give every file its layout place", () => {
    // A module added after the move has no 0.x path to place.
    const wrong = placed.filter(
      p =>
        p.file !== null &&
        (movedPathOf(p.pkg, p.file) !== `packages/${p.pkg}/src/${p.dest}` ||
          subpathOf(p.pkg, p.file) !== p.subpath)
    )
    expect(wrong.map(p => `${p.file} → ${p.dest}`)).toEqual([])
    // Every package is placed by the layout: no package keeps folder roots.
    expect(PACKAGE_ROOTS).toEqual({})
  })

  it('lists every public and kit-internal module of the twelve by its layout subpath', () => {
    const listed = (list: Readonly<Record<string, readonly string[]>>, p: PlacedFile) =>
      (list[p.pkg] ?? []).includes(p.subpath === '.' ? '.' : p.subpath.slice(2))
    for (const p of placed) {
      expect(listed(PACKAGE_ENTRIES, p), `${p.file} public`).toBe(p.tier === 'public')
      expect(listed(INTERNAL_ENTRIES, p), `${p.file} kit-internal`).toBe(p.tier === 'kit-internal')
      const at = p.file ?? `packages/${p.pkg}/src/${p.dest}`
      expect(entryTier(p.pkg, at) ?? 'private', at).toBe(p.tier)
    }
  })

  it('commits the generator output as the reviewed tree', () => {
    const tree = renderTree(placed, {
      before: (p: PlacedFile) => subpathBeforeLayout(packageBeforeLayout(p), p.file),
      beforePackage: (p: PlacedFile) => packageBeforeLayout(p),
    })
    expect(readFileSync(path.join(REPO_ROOT, TREE), 'utf8')).toBe(`${tree}\n`)
  })
})

describe('layoutDestination', () => {
  const layout: Record<string, PackageLayout> = {
    'kit-x': {
      purpose: '',
      folders: {},
      rules: [
        ['src/a/', 'area/'],
        ['src/a/deep/', 'deep/'],
        ['src/t/', 'area/tables/'],
        ['src/a/b.ts', 'other/renamed.ts'],
        ['src/root.ts', 'unit.ts'],
      ],
      large: {},
      single: {},
    },
  }
  it('takes the file rule, else the longest folder rule, and keeps the path below it', () => {
    expect(layoutDestination('kit-x', 'src/a/b.ts', 'public', layout)).toBe('other/renamed.ts')
    expect(layoutDestination('kit-x', 'src/a/c/d.ts', null, layout)).toBe('area/c/d.ts')
    expect(layoutDestination('kit-x', 'src/a/deep/e.ts', 'public', layout)).toBe('deep/e.ts')
    expect(layoutDestination('kit-x', 'src/z.ts', 'public', layout)).toBeNull()
  })
  it('puts a kit-internal module in internal/ directly below its folder', () => {
    expect(layoutDestination('kit-x', 'src/a/c/d.ts', 'kit-internal', layout)).toBe(
      'area/c/internal/d.ts'
    )
    expect(layoutDestination('kit-x', 'src/root.ts', 'kit-internal', layout)).toBe(
      'internal/unit.ts'
    )
  })
  it("puts a kit-internal table in its area's internal/, a public one in the area's tables/", () => {
    expect(layoutDestination('kit-x', 'src/t/g.ts', 'kit-internal', layout)).toBe(
      'area/internal/tables/g.ts'
    )
    expect(layoutDestination('kit-x', 'src/t/g.ts', null, layout)).toBe('area/tables/g.ts')
  })
  it('traces a moved file back to the one 0.x path that existed and places it there', () => {
    const known = new Set(['src/a/c/d.ts', 'src/a/b.ts', 'src/t/g.ts', 'src/root.ts'])
    expect(layoutOrigin('kit-x', 'area/c/d.ts', known, layout)).toBe('src/a/c/d.ts')
    expect(layoutOrigin('kit-x', 'area/c/internal/d.ts', known, layout)).toBe('src/a/c/d.ts')
    expect(layoutOrigin('kit-x', 'other/renamed.ts', known, layout)).toBe('src/a/b.ts')
    expect(layoutOrigin('kit-x', 'area/internal/tables/g.ts', known, layout)).toBe('src/t/g.ts')
    expect(layoutOrigin('kit-x', 'internal/unit.ts', known, layout)).toBe('src/root.ts')
    // A file rule shadows the folder rule: `area/b.ts` is not where src/a/b.ts went.
    expect(layoutOrigin('kit-x', 'area/b.ts', known, layout)).toBeNull()
    // A path the rules could place but that never existed is not an origin: a module added later.
    expect(layoutOrigin('kit-x', 'area/new.ts', known, layout)).toBeNull()
    // Two rules flattening into one folder: only the path that existed answers, and two throw.
    const flat: Record<string, PackageLayout> = {
      'kit-x': {
        ...layout['kit-x'],
        rules: [
          ['src/u/', ''],
          ['src/', ''],
        ],
      },
    }
    expect(layoutOrigin('kit-x', 'c.ts', new Set(['src/c.ts']), flat)).toBe('src/c.ts')
    expect(layoutOrigin('kit-x', 'c.ts', new Set(['src/u/c.ts']), flat)).toBe('src/u/c.ts')
    expect(() => layoutOrigin('kit-x', 'c.ts', new Set(['src/c.ts', 'src/u/c.ts']), flat)).toThrow(
      /traces to/
    )
  })
  it('places a module added after the move where it is, by its listed reason', () => {
    const added: Record<string, PackageLayout> = {
      'kit-x': { ...layout['kit-x'], added: { 'area/new.ts': 'split from area/c/d.ts' } },
    }
    const out = placeAll(
      [
        { pkg: 'kit-x', file: null, dest: 'area/new.ts', tier: 'private' },
        { pkg: 'kit-x', file: null, dest: 'area/stray.ts', tier: 'private' },
      ],
      added
    )
    expect(out.placed.map(p => [p.dest, p.subpath, p.rule.reason])).toEqual([
      ['area/new.ts', './area/new', 'split from area/c/d.ts'],
      ['area/stray.ts', './area/stray', undefined],
    ])
    expect(out.problems).toContain('kit-x: area/stray.ts has no 0.x path and is not added')
  })
  it('names a module moved across packages by the package it had before the layout', () => {
    const crossed: Record<string, PackageLayout> = {
      'kit-x': { ...layout['kit-x'], crossed: { 'area/c/d.ts': 'kit-y' } },
    }
    const { placed } = placeAll(
      [
        { pkg: 'kit-x', file: 'src/a/c/d.ts', tier: 'public' },
        { pkg: 'kit-x', file: 'src/root.ts', tier: 'public' },
      ],
      crossed
    )
    expect(placed.map(p => packageBeforeLayout(p, crossed))).toEqual(['kit-y', 'kit-x'])
  })
  it('names a module by its place, a folder index by the folder', () => {
    expect(layoutSubpath('org/members.ts')).toBe('./org/members')
    expect(layoutSubpath('identity/providers/index.ts')).toBe('./identity/providers')
    expect(layoutSubpath('index.ts')).toBe('.')
  })
})

describe('the ledger re-key check', () => {
  const row = (hash: string) => ({ kind: 'const', tier: 'public', hash, refs: [] })
  const map = new Map([
    ['kit-x/./old/a', 'kit-x/./new/a'],
    ['kit-x/./old/b', 'kit-x/./new/b'],
  ])
  it('maps every old row to one new row with the same value', () => {
    const r = compareLedgers(
      { 'kit-x/./old/a#f': row('1'), 'kit-x/./same#g': row('2') },
      { 'kit-x/./new/a#f': row('1'), 'kit-x/./same#g': row('2') },
      map
    )
    expect(r).toMatchObject({
      oldRows: 2,
      mapped: 2,
      renamed: 1,
      changed: [],
      dropped: [],
      added: [],
    })
  })
  it('names a changed hash, a dropped, an added and a merged row', () => {
    const r = compareLedgers(
      {
        'kit-x/./old/a#f': row('1'),
        'kit-x/./old/b#f': row('2'),
        'kit-x/./new/a#f': row('3'),
      },
      { 'kit-x/./new/a#f': row('9'), 'kit-x/./extra#h': row('4') },
      map
    )
    expect(r.changed).toEqual(['kit-x/./old/a#f → kit-x/./new/a#f'])
    expect(r.dropped).toEqual(['kit-x/./old/b#f → kit-x/./new/b#f'])
    expect(r.merged).toEqual(['kit-x/./old/a#f and kit-x/./new/a#f → kit-x/./new/a#f'])
    expect(r.added).toEqual(['kit-x/./extra#h'])
  })
})
