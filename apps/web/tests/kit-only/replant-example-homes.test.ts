// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * Where the replant puts a kit example's file. 1.x ships its examples in `packages/kit-examples`
 * and the plant's examples phase copies each one the copy kept into the app (`pnpm examples add`),
 * so git's pairing of an old example file with its package file is not its home: the inventory, the
 * path maps and the sort's path map all answer the app path the add writes. A 0.x copy that kept
 * the HR example and one of the old example agents, edited a file of each, left another untouched
 * and removed the sales example, over a small kit whose target lists the three for copying.
 *
 * Kit-only: the replant is kit tooling.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type Inventory, takeInventory } from '../../../../scripts/replant/inventory.mjs'
import { buildMaps } from '../../../../scripts/replant/maps.mjs'
import { kitSide } from '../../../../scripts/replant/sort-context.mjs'
import { commitTree, git, RENAME_LIB, type Tree, UPGRADE_LIB } from './fixtures/replant-fixture'

vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
vi.stubEnv('XDG_CONFIG_HOME', '/dev/null')

const ROOT = mkdtempSync(path.join(tmpdir(), 'replant-example-homes-'))
const KIT = path.join(ROOT, 'kit')
const COPY = path.join(ROOT, 'copy')

const body = (word: string) =>
  Array.from({ length: 12 }, (_, i) => `export const ${word}${i} = ${i}`).join('\n')

const LEAVE_HR = 'apps/web/src/example-hr/server/leave.ts'
const INDEX_HR = 'apps/web/src/example-hr/index.ts'
const SALES = 'apps/web/src/example-sales/index.ts'
const OLD_AGENT = 'apps/web/src/api/services/agents/examples/summarize-text.ts'
const PKG = 'packages/kit-examples'

/** The pin imports the contracts as the app does; the package as the package does. */
const leave = (spec: string) =>
  `import { leaveTypes } from '${spec}'\n\n${body('leave')}\nexport const types = leaveTypes\n`

const surface = (id: string, anchor: string, extra: object = {}) => ({
  id,
  kind: 'example',
  anchor,
  paths: [`${path.posix.dirname(anchor)}/**`],
  ...extra,
})
const PIN_SURFACES = [
  surface('example-hr', INDEX_HR),
  surface('example-sales', SALES),
  surface('example-agent-summarize-text', OLD_AGENT, { paths: [OLD_AGENT] }),
]
const PIN_MANIFEST = {
  kit: { id: 'rocketflare', repo: 'https://example.test/kit.git', version: '0.51.0', commit: null },
  app: null,
  surfaces: PIN_SURFACES,
  kitOnly: [],
}

const PIN_TREE: Tree = {
  'scripts/lib/rename-lib.mjs': RENAME_LIB,
  'scripts/lib/upgrade-lib.mjs': UPGRADE_LIB,
  'apps/web/src/home.ts': `${body('home')}\n`,
  [INDEX_HR]: `${body('hr')}\n`,
  [LEAVE_HR]: leave('@rocketflare/shared/example-hr/index'),
  [SALES]: `${body('sales')}\n`,
  [OLD_AGENT]: `${body('summary')}\n`,
}

const copyFrom = (id: string, anchor: string, extra: object = {}) => ({
  id,
  kind: 'example',
  anchor,
  copyFrom: `${PKG}/src/${id}`,
  paths: [`apps/web/src/${id}/**`],
  ...extra,
})
const TARGET_TREE: Tree = {
  '.rocketflare.json': JSON.stringify({
    kit: { ...PIN_MANIFEST.kit, version: '1.0.0' },
    app: null,
  }),
  'packages/kit-tools/kit.json': JSON.stringify({
    surfaces: [
      copyFrom('example-hr', INDEX_HR),
      copyFrom('example-sales', SALES),
      copyFrom('example-agents', 'apps/web/src/example-agents/index.ts', {
        replaces: ['example-agent-summarize-text'],
      }),
    ],
  }),
  'apps/web/src/home.ts': `${body('home')}\n`,
  [`${PKG}/package.json`]: JSON.stringify({
    name: '@rocketflare/kit-examples',
    exports: { './example-hr/web/server/leave': './src/example-hr/web/server/leave.ts' },
  }),
  [`${PKG}/src/example-hr/web/index.ts`]: `${body('hr')}\n`,
  [`${PKG}/src/example-hr/web/server/leave.ts`]: leave(
    '@rocketflare/kit-examples/example-hr/shared'
  ),
  [`${PKG}/src/example-sales/web/index.ts`]: `${body('sales')}\n`,
  [`${PKG}/src/example-agents/web/server/summarize-text.ts`]: `${body('summary')}\n`,
}

/** The pin in the copy's names; HR and the agent kept and edited, sales removed. */
function copyTree(pin: string): Tree {
  const tree: Tree = {}
  for (const [rel, text] of Object.entries(PIN_TREE)) {
    if (rel.startsWith('scripts/')) continue
    tree[rel] = String(text).replaceAll('@rocketflare/', '@ivy/')
  }
  delete tree[SALES]
  tree[LEAVE_HR] = `${tree[LEAVE_HR]}export const ivyLeave = 1\n`
  tree[OLD_AGENT] = `${tree[OLD_AGENT]}export const ivySummary = 1\n`
  tree['.ivy.json'] = `${JSON.stringify(
    {
      kit: { ...PIN_MANIFEST.kit, commit: pin },
      app: { slug: 'ivy', display: 'Ivy' },
      surfaces: [PIN_SURFACES[0], PIN_SURFACES[2]],
    },
    null,
    2
  )}\n`
  return tree
}

let inv: Inventory
let target = ''
let pin = ''
const record = (p: string) => {
  const f = inv.files.find(x => x.path === p)
  if (!f) throw new Error(`no record for ${p}`)
  return f
}

beforeAll(async () => {
  for (const d of [KIT, COPY]) {
    mkdirSync(d)
    git(d, 'init', '-q', '-b', 'main')
  }
  pin = commitTree(
    KIT,
    { ...PIN_TREE, '.rocketflare.json': JSON.stringify(PIN_MANIFEST) },
    'Release 0.51.0',
    '0.51.0'
  )
  target = commitTree(KIT, TARGET_TREE, 'Release 1.0.0', '1.0.0')
  commitTree(COPY, copyTree(pin), 'Ivy at 0.51.0')
  inv = await takeInventory({ copy: COPY, kitDir: KIT, layout: () => null })
})

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
})

describe("a kept example's homes", () => {
  it('adds the kept examples only: HR, and the agents domain through the agent it replaces', () => {
    expect(inv.examplesAdded).toEqual(['example-hr', 'example-agents'])
  })

  it("homes an edited HR file at the app path the add writes, the app's own, not the package", () => {
    const f = record(LEAVE_HR)
    expect(f.class).toBe('edited')
    expect(f.home).toMatchObject({
      path: LEAVE_HR,
      kind: 'scaffold',
      source: 'example',
      example: { id: 'example-hr', from: `${PKG}/src/example-hr/web/server/leave.ts` },
      // The package file as the add writes it: its specifier rewritten, the pin's line again.
      kitChange: { added: 0, removed: 0, binary: false },
    })
    expect(f.home?.package).toBeUndefined()
  })

  it("homes an old example agent's edited file at its mirrored destination in the app", () => {
    expect(record(OLD_AGENT).home).toMatchObject({
      path: 'apps/web/src/example-agents/server/summarize-text.ts',
      kind: 'scaffold',
      source: 'example',
      example: { id: 'example-agents' },
    })
  })

  it('reads an unedited kept file as identical, and a removed example as a deleted surface', () => {
    expect(record(INDEX_HR).class).toBe('identical')
    expect(record(SALES)).toMatchObject({ class: 'deleted' })
    expect(inv.disagreements).toEqual([])
  })

  it('maps the paths and names the same way', () => {
    const maps = buildMaps({ kitDir: KIT, pin, target })
    expect(maps.paths[LEAVE_HR]).toMatchObject({
      homes: [LEAVE_HR],
      kind: 'scaffold',
      source: 'example',
      tier: 'scaffold',
      spec: '@/example-hr/server/leave',
    })
    expect(maps.paths[OLD_AGENT].homes).toEqual([
      'apps/web/src/example-agents/server/summarize-text.ts',
    ])
    expect(maps.symbols[LEAVE_HR].leave0).toMatchObject({
      to: 'entry',
      spec: '@/example-hr/server/leave',
      tier: 'scaffold',
    })
  })

  it("agrees in the sort's path map", async () => {
    const kit = await kitSide(inv, { layout: () => null })
    try {
      const map = await kit.pathMap()
      expect(map.file(LEAVE_HR).path).toBe(LEAVE_HR)
      expect(map.file(OLD_AGENT).path).toBe('apps/web/src/example-agents/server/summarize-text.ts')
      expect(map.dir('apps/web/src/example-hr')).toBe('apps/web/src/example-hr')
    } finally {
      kit.close()
    }
  })
})
