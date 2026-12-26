// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's inventory (`scripts/replant/inventory.mjs`) on a git fixture: a small kit with three tags (an older release, a 0.51-like pin and a
 * 1.0-like target whose files moved into `packages/`, one split, one deleted), a plugin repository,
 * and a copy cut from the pin, renamed, with one file of each class. Every class and count is
 * asserted, the ids are the same on a second run and after an unrelated commit, and the copy is
 * byte-for-byte untouched (HEAD, status, index) by every run.
 *
 * The fixture kit carries its own small rename library at the pin, so the test also proves the
 * inventory translates with the PIN's library read from git, not with today's. Biome is the
 * workbench's own. Built once per file; each inventory run takes about a second.
 *
 * Kit-only: the replant is kit tooling.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { carryOf, itemId, resolveHome } from '../../../../scripts/replant/classify.mjs'
import {
  commentOnlyPatch,
  comparePairs,
  type Inventory,
  type InventoryFile,
  main as inventoryMain,
  kitLayoutHome,
  pluginPackageHome,
  renderReport,
  replantGate,
  reportDir,
  resolvePin,
  type TestHomeRow,
  takeInventory,
} from '../../../../scripts/replant/inventory.mjs'
import { HAS_OLD_RELEASE } from './fixtures/replant-carry'
import {
  checkoutState,
  commitTree,
  git,
  RENAME_LIB,
  type Tree,
  UPGRADE_LIB,
} from './fixtures/replant-fixture'

// A developer's global gitignore (core.excludesFile, or ~/.config/git/ignore) must not reach the fixtures.
vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
vi.stubEnv('XDG_CONFIG_HOME', '/dev/null')

const ROOT = mkdtempSync(path.join(tmpdir(), 'replant-inventory-'))
const KIT = path.join(ROOT, 'kit')
const PLUGINS = path.join(ROOT, 'plugins')
const COPY = path.join(ROOT, 'copy')
const OUT = path.join(ROOT, 'out')

// ---- the texts ----------------------------------------------------------------------------------

const lines = (n: number, word: string) =>
  Array.from({ length: n }, (_, i) => `export const ${word}${i} = ${i}`).join('\n')

/**
 * An import Biome wraps under the kit's name and keeps on one line under the copy's shorter one:
 * one line is 104 columns with `@rocketflare/` and 96 with `@ivy/`.
 */
const WRAP_NAMES = ['alphaAlphaAlpha', 'betaBetaBeta', 'gammaGamma']
const wrapModule = (scope: string) => `@${scope}/shared/some-module-${'x'.repeat(12)}`
const WRAPPED_KIT = `import {\n${WRAP_NAMES.map(n => `  ${n},\n`).join('')}} from '${wrapModule('rocketflare')}'\n\nexport const all = [${WRAP_NAMES.join(', ')}]\n`
const WRAPPED_COPY = `import { ${WRAP_NAMES.join(', ')} } from '${wrapModule('ivy')}'\n\nexport const all = [${WRAP_NAMES.join(', ')}]\n`

const RULE_0_50 = '# API rules\n\nRoutes are thin.\n\nAn old paragraph the next release dropped.\n'
const RULE_0_51 = '# API rules\n\nRoutes are thin.\n\nRocketflare routes validate with zod.\n'
const RULE_COPY = `# API rules\n\nRoutes are thin.\n\nAn old paragraph the next release dropped.\n\nIvy routes validate with zod.\n\n## Billing\n\nEvery billing route reads invoices through one service, so rounding lives in one place.\n`

const LOOP = `${lines(40, 'loop')}\n`
const LOOP_1_0 = `${lines(28, 'loop')}\n${lines(14, 'step')}\n`
const SPLIT_A = lines(12, 'alpha')
const SPLIT_B = lines(30, 'beta')

const PIN_MANIFEST = {
  kit: {
    id: 'rocketflare',
    repo: 'https://example.test/kit.git',
    version: '0.51.0',
    commit: null as string | null,
  },
  app: null as unknown,
  surfaces: [
    {
      id: 'example-notes',
      kind: 'example',
      anchor: 'apps/web/src/examples/notes.ts',
      paths: ['apps/web/src/examples/**'],
    },
    {
      id: 'example-feature',
      kind: 'plugin',
      anchor: 'apps/web/src/plugins/example-feature/index.ts',
      paths: ['apps/web/src/plugins/example-feature/**'],
      source: { repo: 'https://example.test/kit.git', subdir: '', commit: null },
    },
  ],
  kitOnly: ['scripts/kit-only.mjs'],
}

const PIN_TREE: Tree = {
  'scripts/lib/rename-lib.mjs': RENAME_LIB,
  'scripts/lib/upgrade-lib.mjs': UPGRADE_LIB,
  'scripts/kit-only.mjs': 'export const maintainer = true\n',
  'CHANGELOG.md': '# Changelog\n\n## 0.51.0\n',
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  'apps/web/wrangler.toml': 'name = "rocketflare"\n',
  'apps/web/migrations/0000_init.sql': 'CREATE TABLE notes (id int);\n',
  'apps/web/src/identical.ts': "import { x } from '@rocketflare/shared/x'\n\nexport const y = x\n",
  'apps/web/src/wrapped.ts': WRAPPED_KIT,
  'apps/web/src/ui/pages/Home.tsx': 'export function Home() {\n  return null\n}\n',
  'apps/web/src/api/services/mailbox.ts': `${lines(6, 'mail')}\n`,
  'apps/web/src/api/services/loop.ts': LOOP,
  'apps/web/src/api/services/legacy.ts': 'export const legacy = 1\n',
  'apps/web/src/api/services/split.ts': `${SPLIT_A}\n${SPLIT_B}\n`,
  'apps/web/src/examples/notes.ts': 'export const notes = []\n',
  'apps/web/src/plugins/example-feature/index.ts': "export const id = 'example-feature'\n",
  'apps/web/src/ui/public/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]),
  'apps/web/tests/api/health.test.ts': "import { it } from 'vitest'\n\nit('is ok', () => {})\n",
  'apps/web/tests/api/unchanged.test.ts': "import { it } from 'vitest'\n\nit('runs', () => {})\n",
  '.claude/rules/api.md': RULE_0_51,
}

const TARGET_TREE: Tree = {
  'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n',
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  'apps/web/wrangler.toml': 'name = "rocketflare"\n',
  'apps/web/src/identical.ts':
    "import { x } from '@rocketflare/kit-contracts/x'\n\nexport const y = x\n",
  'apps/web/src/wrapped.ts': WRAPPED_KIT,
  'apps/web/src/ui/pages/Home.tsx': 'export function Home() {\n  return null\n}\n',
  'packages/kit-core/package.json': JSON.stringify({
    name: '@rocketflare/kit-core',
    exports: { './email/mailbox': './src/email/mailbox.ts' },
  }),
  'packages/kit-core/src/email/mailbox.ts': `${lines(6, 'mail')}\n`,
  'packages/kit-agents/package.json': JSON.stringify({
    name: '@rocketflare/kit-agents',
    exports: {},
  }),
  'packages/kit-agents/src/loop.ts': LOOP_1_0,
  'packages/kit-core/src/split-a.ts': `${SPLIT_A}\n`,
  'apps/web/src/split-b.ts': `${SPLIT_B}\nexport const more = 1\n`,
  'apps/web/src/examples/notes.ts': 'export const notes = []\n',
  'packages/plugin-example-feature/src/index.ts': "export const id = 'example-feature'\n",
  'apps/web/tests/api/health.test.ts': "import { it } from 'vitest'\n\nit('is ok', () => {})\n",
  'packages/kit-core/tests/api/unchanged.test.ts':
    "import { it } from 'vitest'\n\nit('runs', () => {})\n",
  '.claude/rules/kit/api.md': RULE_0_51,
}

/** The layout's prediction for the fixture: the split file's real home is the package half. */
const LAYOUT: Record<string, string> = {
  'apps/web/src/api/services/split.ts': 'packages/kit-core/src/split-a.ts',
  'apps/web/src/api/services/mailbox.ts': 'packages/kit-core/src/email/mailbox.ts',
}
const TEST_HOMES = new Map<string, TestHomeRow[]>([
  [
    'apps/web/tests/api/health.test.ts',
    [
      {
        from: 'apps/web/tests/api/health.test.ts',
        to: 'apps/web/tests/api/health.test.ts',
        home: 'app',
        kind: 'scaffold',
        rule: 'named',
      },
    ],
  ],
])

const PLUGIN_FILES: Tree = {
  'plugins/reports/apps/web/src/plugins/reports/index.ts': "export const id = 'reports'\n",
  'plugins/reports/apps/web/src/plugins/reports/view.ts': 'export const view = 1\n',
}

/** The copy: the pin's tree in the copy's names, then the app's own work. */
const FORMER_TEST = 'apps/web/tests/config/patch-toml.test.ts'
const FORMER_TEXT =
  "import { patchToml } from '@rocketflare/kit-tools'\n\nit('patches', () => patchToml())\n"

function copyTree(pluginCommit: string): Tree {
  const tr = (s: string) =>
    s
      .replaceAll('@rocketflare/', '@ivy/')
      .replaceAll('Rocketflare', 'Ivy')
      .replaceAll('rocketflare', 'ivy')
  const tree: Tree = {}
  for (const [rel, body] of Object.entries(PIN_TREE)) {
    if (rel === 'scripts/kit-only.mjs') continue
    tree[rel] = typeof body === 'string' && rel !== 'CHANGELOG.md' ? tr(body) : body
  }
  // The rename's own Biome run re-wrapped the import under the shorter name.
  tree['apps/web/src/wrapped.ts'] = WRAPPED_COPY
  // A file 0.50.0 had and 0.51.0 removed, which the copy's upgrade never deleted.
  tree[FORMER_TEST] = tr(FORMER_TEXT)
  // Edits.
  tree['CHANGELOG.md'] = '# Changelog\n\n## 0.2.0\n\nIvy release.\n'
  tree['apps/web/src/ui/pages/Home.tsx'] =
    'export function Home() {\n  onboardIvy()\n  return null\n}\n'
  tree['apps/web/src/api/services/mailbox.ts'] = `${lines(6, 'mail')}\nexport const ivyMail = 1\n`
  tree['apps/web/src/api/services/loop.ts'] = `${LOOP}export const ivyLoop = 1\n`
  tree['apps/web/src/api/services/legacy.ts'] = 'export const legacy = 2\n'
  tree['apps/web/tests/api/health.test.ts'] =
    "import { it } from 'vitest'\n\nit('is ok', () => {})\n\nit('answers HEAD', () => {})\n"
  tree['.claude/rules/api.md'] = RULE_COPY
  tree['apps/web/migrations/0001_ivy.sql'] = 'CREATE TABLE invoices (id int);\n'
  // Own work, a removed example, and a plugin.
  tree['apps/web/src/api/services/billing.ts'] = 'export const round = (n: number) => n\n'
  tree['apps/web/tests/api/billing.test.ts'] =
    "import { it } from 'vitest'\n\nit('rounds', () => {})\n"
  delete tree['apps/web/src/examples/notes.ts']
  tree['apps/web/src/plugins/reports/index.ts'] = "export const id = 'reports'\n"
  tree['apps/web/src/plugins/reports/view.ts'] = 'export const view = 2\n'
  // The provenance file, renamed with the app (an old copy's rename did that): found by shape.
  tree['.ivy.json'] = `${JSON.stringify(
    {
      kit: { ...PIN_MANIFEST.kit, commit: KIT_PIN },
      app: { slug: 'ivy', display: 'Ivy' },
      surfaces: [
        PIN_MANIFEST.surfaces[1],
        {
          id: 'reports',
          kind: 'plugin',
          paths: ['apps/web/src/plugins/reports/**'],
          source: {
            repo: 'https://example.test/plugins.git',
            subdir: 'plugins/reports',
            commit: pluginCommit,
          },
        },
      ],
    },
    null,
    2
  )}\n`
  return tree
}

let KIT_PIN = ''
let first: Inventory
const byPath = (inv: Inventory, p: string) => {
  const f = inv.files.find(x => x.path === p)
  if (!f) throw new Error(`no record for ${p}`)
  return f
}
const run = () =>
  takeInventory({
    copy: COPY,
    kitDir: KIT,
    layout: p => LAYOUT[p] ?? null,
    testHomes: TEST_HOMES,
    pluginSources: [PLUGINS],
  })

/** What a run must not change: HEAD, the status, the index's bytes and time, the file list. */
const copyState = () => checkoutState(COPY)

beforeAll(async () => {
  for (const d of [KIT, PLUGINS, COPY]) {
    mkdirSync(d)
    git(d, 'init', '-q', '-b', 'main')
  }
  const older: Tree = {
    ...PIN_TREE,
    '.claude/rules/api.md': RULE_0_50,
    [FORMER_TEST]: FORMER_TEXT,
    '.rocketflare.json': JSON.stringify({
      ...PIN_MANIFEST,
      kit: { ...PIN_MANIFEST.kit, version: '0.50.0' },
    }),
  }
  commitTree(KIT, older, 'Release 0.50.0', '0.50.0')
  KIT_PIN = commitTree(
    KIT,
    { ...PIN_TREE, '.rocketflare.json': JSON.stringify(PIN_MANIFEST) },
    'Release 0.51.0',
    '0.51.0'
  )
  commitTree(KIT, TARGET_TREE, 'The 1.0 layout', '1.0.0')
  git(PLUGINS, 'remote', 'add', 'origin', 'https://example.test/plugins.git')
  const pluginCommit = commitTree(PLUGINS, PLUGIN_FILES, 'reports 1.0.0')
  commitTree(COPY, copyTree(pluginCommit), 'Ivy at 0.51.0')
  const before = copyState()
  first = await run()
  expect(copyState()).toEqual(before)
})

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true })
})

const cls = (p: string) => byPath(first, p).class

describe('the classes', () => {
  it('drops a file identical by translation alone, and one identical only after formatting', () => {
    expect(byPath(first, 'apps/web/src/identical.ts').evidence.via).toBe('translated')
    expect(byPath(first, 'apps/web/src/wrapped.ts').evidence.via).toBe('formatted')
    expect(byPath(first, 'apps/web/src/ui/public/logo.png').evidence.via).toBe('bytes')
    expect(cls('apps/web/src/api/services/split.ts')).toBe('identical')
  })

  it('homes an edited scaffold file, a sealed one unchanged on the kit side, a changed one, and a gone one', () => {
    const home = byPath(first, 'apps/web/src/ui/pages/Home.tsx')
    expect(home).toMatchObject({ class: 'edited', area: 'code', home: { kind: 'scaffold' } })
    expect(home.edit).toEqual({ added: 1, removed: 0 })

    const mail = byPath(first, 'apps/web/src/api/services/mailbox.ts')
    expect(mail.home).toMatchObject({
      kind: 'sealed',
      package: 'kit-core',
      module: './email/mailbox',
      tier: 'public',
      kitChange: { added: 0, removed: 0 },
    })
    expect(mail.reappliesWithoutJudgement).toBe(true)

    const loop = byPath(first, 'apps/web/src/api/services/loop.ts')
    expect(loop.home).toMatchObject({
      kind: 'sealed',
      package: 'kit-agents',
      module: './loop',
      tier: 'private',
    })
    expect(
      (loop.home?.kitChange?.added ?? 0) + (loop.home?.kitChange?.removed ?? 0)
    ).toBeGreaterThan(10)
    expect(loop.reappliesWithoutJudgement).toBe(false)

    expect(byPath(first, 'apps/web/src/api/services/legacy.ts').home).toMatchObject({
      kind: 'gone',
      path: null,
    })
  })

  it('classes an edit the copy never recorded in localEdits as edited: the pin is the reference', () => {
    // A real copy had nine kit files edited with no localEdits entry; the inventory diffs against
    // the pin, so the record is not what finds them.
    const copyProvenance = JSON.parse(git(COPY, 'show', 'HEAD:.ivy.json'))
    expect(copyProvenance.localEdits ?? []).toEqual([])
    for (const p of [
      'apps/web/src/ui/pages/Home.tsx',
      'apps/web/src/api/services/mailbox.ts',
      'apps/web/src/api/services/loop.ts',
    ]) {
      expect(cls(p), p).toBe('edited')
    }
  })

  it("carries the copy's own files by kind, and its migrations, tomls and provenance by seam", () => {
    expect(byPath(first, 'apps/web/src/api/services/billing.ts')).toMatchObject({
      class: 'own',
      kind: 'code',
    })
    expect(byPath(first, 'apps/web/tests/api/billing.test.ts')).toMatchObject({
      class: 'own',
      kind: 'test',
    })
    expect(byPath(first, 'apps/web/migrations/0000_init.sql')).toMatchObject({
      class: 'carry',
      seam: 'migrations',
    })
    expect(byPath(first, 'apps/web/migrations/0001_ivy.sql')).toMatchObject({
      class: 'carry',
      seam: 'migrations',
    })
    expect(byPath(first, 'apps/web/wrangler.toml')).toMatchObject({ class: 'carry', seam: 'tomls' })
    expect(byPath(first, '.ivy.json')).toMatchObject({ class: 'carry', seam: 'provenance' })
    expect(first.copy.provenance).toBe('.ivy.json')
  })

  it('reports the deleted example as a surface to leave out, and never a kit-only file', () => {
    expect(byPath(first, 'apps/web/src/examples/notes.ts')).toMatchObject({
      class: 'deleted',
      surface: { id: 'example-notes', kind: 'example' },
    })
    expect(first.surfacesRemoved).toEqual([
      { id: 'example-notes', kind: 'example', anchor: 'apps/web/src/examples/notes.ts' },
    ])
    expect(first.files.some(f => f.path === 'scripts/kit-only.mjs')).toBe(false)
    expect(first.files.some(f => f.path === '.rocketflare.json')).toBe(false)
  })

  it("compares an installed plugin with its upstream, and the kit's own with the kit", () => {
    expect(byPath(first, 'apps/web/src/plugins/reports/index.ts').plugin).toMatchObject({
      origin: 'external',
      status: 'identical',
    })
    expect(byPath(first, 'apps/web/src/plugins/reports/view.ts').plugin).toMatchObject({
      status: 'edited',
    })
    expect(byPath(first, 'apps/web/src/plugins/example-feature/index.ts').plugin).toMatchObject({
      origin: 'kit',
      status: 'identical',
    })
  })

  it("splits an edited guidance file against every release up to the pin: the copy's own text only", () => {
    const rule = byPath(first, '.claude/rules/api.md')
    expect(rule).toMatchObject({ class: 'guidance', appFile: '.claude/rules/app/api.md' })
    // The 0.50.0 paragraph is the kit's, so is the translated 0.51.0 one; the heading and the
    // paragraph under it are the app's.
    expect(rule.guidance).toMatchObject({ releases: 2, appBlocks: 2, editedBlocks: 0 })
  })

  it('homes a changed kit test by test-homes, drops an unchanged one, carries the changelog', () => {
    expect(byPath(first, 'apps/web/tests/api/health.test.ts')).toMatchObject({
      class: 'test',
      disposition: 'kept-as-the-apps',
    })
    expect(cls('apps/web/tests/api/unchanged.test.ts')).toBe('identical')
    // The copy's CHANGELOG.md is its own release history, never the kit's machinery.
    expect(byPath(first, 'CHANGELOG.md')).toMatchObject({ class: 'carry', seam: 'release' })
    expect(cls('pnpm-lock.yaml')).toBe('identical')
  })

  it('marks an own file at a path an earlier release had, and as that release had it', () => {
    expect(byPath(first, FORMER_TEST)).toMatchObject({
      class: 'own',
      formerKit: { release: '0.50.0', same: true },
    })
    expect(first.summary.formerKit).toEqual({ all: 1, same: 1 })
    expect(first.files.filter(f => f.formerKit).map(f => f.path)).toEqual([FORMER_TEST])
  })

  it('counts every class', () => {
    expect(first.summary.classes).toEqual({
      identical: 8,
      own: 3,
      edited: 4,
      test: 1,
      guidance: 1,
      regenerated: 0,
      carry: 5,
      plugin: 3,
      deleted: 1,
    })
    expect(first.summary.edited).toMatchObject({ scaffold: 1, sealed: 2, gone: 1, kitSideSmall: 2 })
    // What the loop takes in: each edited file is an item (two of them quick: their kit side did
    // not change), the changed test; the guidance file carries only the app's own text, which the
    // guidance step settles without an item. The edit to the published plugin is an item too: the
    // plugins step installs its package and the edit is re-made on it.
    expect(first.summary.agentItems).toEqual({
      all: 6,
      edited: 4,
      quick: 2,
      tests: 1,
      guidance: 0,
      plugins: 0,
      pluginsPublished: 1,
    })
    expect(first.copy.tracked).toBe(first.files.filter(f => f.class !== 'deleted').length)
  })
})

describe('the 1.0 home', () => {
  it('trusts the layout over git where a split file was paired with the wrong half', () => {
    expect(first.disagreements).toContainEqual({
      path: 'apps/web/src/api/services/split.ts',
      git: 'apps/web/src/split-b.ts',
      layout: 'packages/kit-core/src/split-a.ts',
      trusted: 'layout',
    })
  })

  it('keeps git where the layout names a path 1.0 does not have, and agrees silently', () => {
    const exists = (p: string) => p === 'b.ts'
    expect(
      resolveHome({ status: 'renamed', to: 'b.ts', score: 90 }, 'nowhere.ts', exists)
    ).toMatchObject({
      path: 'b.ts',
      source: 'git',
      disagreement: { trusted: 'git' },
    })
    expect(
      resolveHome({ status: 'renamed', to: 'b.ts', score: 90 }, ['a.ts', 'b.ts'], exists)
    ).toEqual({
      path: 'b.ts',
      source: 'git',
      score: 90,
      split: ['a.ts', 'b.ts'],
    })
  })
})

describe('comment-only edits', () => {
  const patch = (minus: string, plus: string) =>
    `--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n context\n-${minus}\n+${plus}\n`
  it('reads a diff that changes only comment lines as no edit, and nothing else', () => {
    expect(commentOnlyPatch('a.ts', patch('// the kit says', '// the app says'))).toBe(true)
    expect(commentOnlyPatch('a.ts', patch(' * a doc line', " * the app's doc line"))).toBe(true)
    expect(commentOnlyPatch('a.toml', patch('# kit', '# app'))).toBe(true)
    // Code, a trailing comment on code, a URL in a string, a Markdown file: edits.
    expect(commentOnlyPatch('a.ts', patch('const a = 1', 'const a = 2'))).toBe(false)
    expect(commentOnlyPatch('a.ts', patch('f() // kit', 'f() // app'))).toBe(false)
    expect(commentOnlyPatch('a.ts', patch("u = 'https://a'", "u = 'https://b'"))).toBe(false)
    expect(commentOnlyPatch('a.md', patch('# kit', '# app'))).toBe(false)
  })
})

describe('the rename’s domain swap', () => {
  it('reads a kit file differing only by the domain the rename put in as identical, nothing else', () => {
    const kit = "Release: then update rocketflare.dev's changelog.\n"
    const pair = (copy: string) => ({
      key: 'k',
      rel: 'docs/DEPLOY.md',
      kit: Buffer.from(kit),
      copy: Buffer.from(copy),
    })
    const context = {
      translate: (_rel: string, t: string) => t,
      isBinary: () => false,
      formatter: {
        formatAll: (list: { key: string; text: string }[]) =>
          new Map(list.map(x => [x.key, x.text])),
      },
    }
    const domains = ['acme.example', 'rocketflare.dev', 'rocketflare.local']
    const swapped = pair("Release: then update acme.example's changelog.\n")
    expect(comparePairs([swapped], context as never).get('k')?.identical).toBe(false)
    expect(comparePairs([swapped], { ...context, domains } as never).get('k')).toMatchObject({
      identical: true,
      via: 'domain',
    })
    const edited = pair("Release: then update acme.example's changelog and tell Sam.\n")
    expect(comparePairs([edited], { ...context, domains } as never).get('k')?.identical).toBe(false)
    // Exactly the swap: a host of the app's own where the kit named another is the app's edit.
    const kitHost = pair("Served from crm.acme.example's edge.\n")
    const host = { ...kitHost, kit: Buffer.from("Served from app.rocketflare.dev's edge.\n") }
    expect(comparePairs([host], { ...context, domains } as never).get('k')?.identical).toBe(false)
  })

  it('never folds a domain in a code file: a host there is configuration', () => {
    const context = {
      translate: (_rel: string, t: string) => t,
      isBinary: () => false,
      formatter: {
        formatAll: (list: { key: string; text: string }[]) =>
          new Map(list.map(x => [x.key, x.text])),
      },
      domains: ['acme.example', 'rocketflare.dev', 'rocketflare.local'],
    }
    const pair = (kit: string, copy: string) => ({
      key: 'k',
      rel: 'apps/web/src/api/cors.ts',
      kit: Buffer.from(kit),
      copy: Buffer.from(copy),
    })
    // The app changed one host under its own domain for another.
    const subdomain = pair(
      "export const ORIGINS = ['https://app.acme.example']\n",
      "export const ORIGINS = ['https://admin.acme.example']\n"
    )
    expect(comparePairs([subdomain], context as never).get('k')).toMatchObject({ identical: false })
    const swapped = pair(
      "export const ORIGINS = ['https://app.rocketflare.dev']\n",
      "export const ORIGINS = ['https://app.acme.example']\n"
    )
    expect(comparePairs([swapped], context as never).get('k')).toMatchObject({ identical: false })
  })
})

describe('the carries', () => {
  it('takes the brand mark and the theme toggle by the seams that convert them, not as edited files', () => {
    expect(carryOf('apps/web/src/ui/components/shared/LogoMark.tsx')).toEqual({
      seam: 'brand',
      always: false,
    })
    expect(carryOf('apps/web/src/ui/components/ThemeToggle.tsx')).toEqual({
      seam: 'theme',
      always: false,
    })
  })

  it("takes the app's CHANGELOG.md by the release seam, whatever it holds", () => {
    expect(carryOf('CHANGELOG.md')).toEqual({ seam: 'release', always: true })
  })
})

describe("the kit's own layout", () => {
  it('places an old kit path where the layout and test-homes put it, a split test in both halves', async () => {
    const { layout } = await kitLayoutHome()
    expect(layout('apps/web/src/api/utils/core/mailbox.ts')).toBe(
      'packages/kit-core/src/email/mailbox.ts'
    )
    expect(layout('apps/web/tests/api/agent-recordings.test.ts')).toEqual([
      'packages/kit-testkit/checks/api/agent-recordings.test.ts',
      'packages/kit-agents/tests/config/version-bump.test.ts',
    ])
    expect(layout('apps/web/src/app.ts')).toBeNull()
  })

  it.skipIf(!HAS_OLD_RELEASE)(
    'follows a pin path already in packages/ at the layout base, and a kit example plugin into its package',
    async () => {
      const { layout } = await kitLayoutHome(undefined, { pin: '0.51.4' })
      // The layout base already holds these in packages/: placed there, not "gone".
      expect(layout('apps/web/src/ui/hooks/useNavBadges.ts')).toBe(
        'packages/kit-ui/src/hooks/useNavBadges.ts'
      )
      expect(layout('apps/web/src/api/services/member-ability.ts')).toBe(
        'packages/kit-core/src/permissions/internal/member-ability.ts'
      )
      expect(layout('apps/web/src/plugins/example-feature/plugin.json')).toBe(
        'packages/plugin-example-feature/plugin.json'
      )
      expect(layout('apps/web/src/plugins/example-feature/api/notes.ts')).toBe(
        'packages/plugin-example-feature/src/services/notes.ts'
      )
    }
  )

  it("finds a kit example plugin's file in its package only when one file answers", () => {
    const files = [
      'packages/plugin-x/plugin.json',
      'packages/plugin-x/src/services/notes.ts',
      'packages/plugin-x/src/a/index.ts',
      'packages/plugin-x/src/b/index.ts',
      'packages/plugin-x/scaffold/apps/web/src/plugins/x/notes.ts',
    ]
    expect(pluginPackageHome('apps/web/src/plugins/x/plugin.json', files)).toBe(
      'packages/plugin-x/plugin.json'
    )
    expect(pluginPackageHome('apps/web/src/plugins/x/api/notes.ts', files)).toBe(
      'packages/plugin-x/src/services/notes.ts'
    )
    expect(pluginPackageHome('apps/web/src/plugins/x/api/index.ts', files)).toBeNull()
    expect(pluginPackageHome('apps/web/src/plugins/y/api/notes.ts', files)).toBeNull()
  })
})

describe('ids, the pin and safety', () => {
  it('gives every file an id from its class and path, the same on a second run and after an unrelated commit', async () => {
    const ids = (inv: Inventory) =>
      Object.fromEntries(inv.files.map((f: InventoryFile) => [f.path, f.id]))
    expect(byPath(first, 'apps/web/src/ui/pages/Home.tsx').id).toBe(
      itemId('edited', 'apps/web/src/ui/pages/Home.tsx')
    )
    const second = await run()
    expect(ids(second)).toEqual(ids(first))

    writeFileSync(path.join(COPY, 'notes.md'), '# Notes\n')
    git(COPY, 'add', 'notes.md')
    git(COPY, 'commit', '-q', '-m', 'An unrelated note')
    const before = copyState()
    const third = await run()
    expect(copyState()).toEqual(before)
    const { 'notes.md': added, ...rest } = ids(third)
    expect(added).toBe(itemId('own', 'notes.md'))
    expect(rest).toEqual(ids(first))
  })

  it('reads HEAD of a dirty copy and says what is uncommitted', async () => {
    writeFileSync(path.join(COPY, 'apps/web/src/identical.ts'), 'changed on disk\n')
    writeFileSync(path.join(COPY, 'apps/web/src/half.ts.rej'), 'a reject\n')
    try {
      const inv = await run()
      expect(byPath(inv, 'apps/web/src/identical.ts').class).toBe('identical')
      expect(inv.copy.uncommitted.changed).toEqual(['apps/web/src/identical.ts'])
      expect(inv.copy.midUpgrade).toMatchObject({
        active: true,
        rejects: ['apps/web/src/half.ts.rej'],
      })
    } finally {
      git(COPY, 'checkout', '--', 'apps/web/src/identical.ts')
      rmSync(path.join(COPY, 'apps/web/src/half.ts.rej'))
    }
  })

  it('reads main, as check and plant do, when the checkout has another branch out', async () => {
    const mainTip = git(COPY, 'rev-parse', 'main').trim()
    git(COPY, 'checkout', '-q', '-b', 'side')
    writeFileSync(path.join(COPY, 'side.md'), '# Side\n')
    git(COPY, 'add', 'side.md')
    git(COPY, 'commit', '-q', '-m', 'Work on a side branch')
    try {
      const inv = await takeInventory({
        copy: COPY,
        kitDir: KIT,
        main: 'main',
        layout: (p: string) => LAYOUT[p] ?? null,
        testHomes: TEST_HOMES,
        pluginSources: [PLUGINS],
      })
      expect(inv.copy).toMatchObject({ head: mainTip, branch: 'main' })
      expect(inv.files.some((f: InventoryFile) => f.path === 'side.md')).toBe(false)
      expect(inv.copy.read).toMatch(/the checkout has side out; main was read/)
      expect(renderReport(inv)).toContain('the checkout has side out; main was read')
      await expect(
        takeInventory({ copy: COPY, kitDir: KIT, main: 'trunk', layout: () => null })
      ).rejects.toThrow(/no branch trunk: name the branch .* with --main/)
      const err: string[] = []
      const code = await inventoryMain([COPY, '--kit', KIT, '--main', 'trunk', '--out', OUT], {
        out: () => {},
        err: l => err.push(l),
      })
      expect(code).toBe(1)
      expect(err.join('\n')).toMatch(/no branch trunk/)
    } finally {
      git(COPY, 'checkout', '-q', 'main')
      git(COPY, 'branch', '-q', '-D', 'side')
    }
  })

  it('reads an empty .upgrade/decisions/ as no upgrade in flight, as check does', async () => {
    mkdirSync(path.join(COPY, '.upgrade', 'decisions'), { recursive: true })
    try {
      const inv = await run()
      expect(inv.copy.midUpgrade).toMatchObject({ active: false, lines: [], upgradeFolder: true })
    } finally {
      rmSync(path.join(COPY, '.upgrade'), { recursive: true, force: true })
    }
  })

  it("falls back to the version's tag when the recorded commit is not in the kit, and refuses below 0.51.0", () => {
    const pin = resolvePin(KIT, { version: '0.51.0', commit: 'f'.repeat(40) })
    expect(pin).toMatchObject({ ref: '0.51.0', commit: KIT_PIN, source: 'kit.version' })
    expect('notes' in pin && pin.notes[0]).toMatch(/not in this kit's history/)
    expect(resolvePin(KIT, { version: '0.9.9', commit: null })).toHaveProperty('error')
    expect(replantGate('0.50.0')).toMatchObject({ allowed: false })
    expect(replantGate('0.51.0')).toEqual({ allowed: true, reason: null })
    expect(first.replant.allowed).toBe(true)
  })

  it('writes the report outside the copy only', () => {
    expect(
      reportDir({ out: path.join(COPY, 'report'), kitDir: KIT, copy: COPY, slug: 'ivy' })
    ).toHaveProperty('error')
    expect(reportDir({ out: OUT, kitDir: KIT, copy: COPY, slug: 'ivy' })).toEqual({ dir: OUT })
  })
})

describe('the printed report', () => {
  it("speaks 1.0's words: a kit package, never sealed", () => {
    const text = renderReport(first)
    expect(text).toContain('-> kit package kit-core ./email/mailbox (public)')
    expect(text).not.toMatch(/\bsealed\b/)
  })

  it('suggests --own for a published plugin whose release could not be read', () => {
    const plugin = {
      id: 'reports',
      origin: 'external',
      files: 3,
      identical: 0,
      edited: 0,
      manifest: 0,
      notUpstream: 0,
      notCompared: 3,
      own: 0,
      reason: 'the install recorded no commit',
    }
    const text = renderReport({ ...first, plugins: [plugin] } as Inventory)
    expect(text).toContain(
      "    not compared (the install recorded no commit): give --plugin-source <a clone holding the installed commit>, or, when none can be had (an unreachable repository, no recorded commit), carry it as the app's own: `plugins --own reports`"
    )
  })
})
