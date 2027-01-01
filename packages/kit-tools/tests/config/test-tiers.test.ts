/**
 * Which kit packages' tests a checkout collects (packages/kit-tools/src/gate/test-tiers.mjs), over
 * fixture checkouts: every package in the kit, in an app none (an edited one said, never collected), the
 * flag and the variable that add one for a run, the line it prints, and the written forms
 * (the tsconfig includes, Biome's skip list) it derives and rewrites. Biome run with this
 * checkout's `biome.json` over the app's form is kit-only:
 * `apps/web/tests/kit-only/kit-tools/test-tiers.test.ts`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ALWAYS_KINDS,
  alwaysDirs,
  alwaysLines,
  biomeSkips,
  driverSeam,
  fixtureTestDirs,
  KIT_TESTS_ENV,
  kitRequest,
  kitTestsCommand,
  packageKindDirs,
  packageTestDirs,
  platformOf,
  sealedOverride,
  TYPECHECK_PROGRAMS,
  takeKitFlag,
  testTiers,
  tiersLine,
  typecheckIncludes,
  writtenFormEdits,
} from '../../src/gate/test-tiers.mjs'
import { LEGACY_LOCK_FILE as LOCK_FILE } from '../../src/upgrade/legacy-lock.mjs'
import { sealedTree } from './fixtures/sealed-tree'

// kit-alpha and kit-delta stand for kit packages not over the fixture app (not in FIXTURE_APP_PACKAGES).
const PACKAGES = ['kit-alpha', 'kit-cli', 'kit-delta', 'kit-mcp']
const KIT = { app: null }
const APP = { app: { slug: 'my-app' } }
/** A manifest carrying a key no tool reads now (a 1.0 pre-release ownership record). */
const app = (ownership: unknown) => ({ ...APP, ownership })
const patch = { mode: 'patch', kind: 'fix', reason: 'r', since: '1.0.0' }
const eject = { mode: 'eject', reason: 'r', since: '1.0.0' }

let root: string
const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8')

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'test-tiers-'))
  for (const id of PACKAGES) mkdirSync(path.join(root, 'packages', id), { recursive: true })
  // Not kit packages: the app's own shared package, and a stray file.
  mkdirSync(path.join(root, 'packages/shared'), { recursive: true })
  write('packages/kit-notes.md', 'x')
  write('packages/kit-alpha/tests/api/a.test.ts', '')
  write('packages/kit-alpha/tests/config/b.test.ts', '')
  write('packages/kit-mcp/tests/api/c.test.ts', '')
  write('packages/kit-cli/tests/cli/d.test.ts', '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('which packages', () => {
  it('the kit repository collects every package, whatever the variable says', () => {
    write(
      '.rocketflare.json',
      JSON.stringify({ ...KIT, ownership: { 'kit-alpha': { mode: 'x' } } })
    )
    const tiers = testTiers(root, { env: { [KIT_TESTS_ENV]: 'nonsense' } })
    expect(tiers).toEqual({
      repository: 'kit',
      packages: PACKAGES,
      own: [],
      forced: [],
      edited: [],
      // kit-cli and kit-mcp run over the test kit's fixture app (FIXTURE_APP_PACKAGES), in the package projects.
      collected: ['kit-alpha', 'kit-delta'],
      fixture: ['kit-cli', 'kit-mcp'],
      skipped: [],
      variable: null,
      always: ALWAYS_KINDS.map(kind => ({ kind, dir: `packages/kit-testkit/checks/${kind}` })),
      platform: null,
      alwaysEdited: [],
    })
  })

  it('an app collects none', () => {
    write('.rocketflare.json', JSON.stringify(APP))
    const tiers = testTiers(root, { env: {} })
    expect(tiers.collected).toEqual([])
    expect(tiers.skipped).toEqual(PACKAGES)
  })

  it('an old ownership record is ignored: it pulls no package in and stops nothing', () => {
    const tiers = testTiers(root, {
      env: {},
      manifest: app({
        'kit-mcp': patch,
        'kit-alpha': eject,
        'kit-delta/src/x.ts': { mode: 'copy-out', to: 'apps/web/src/x.ts', since: '1.0.0' },
      }),
    })
    expect(tiers.collected).toEqual([])
    expect(testTiers(root, { env: {}, manifest: app({ 'kit-alpha': {} }) }).collected).toEqual([])
  })

  it('the variable adds packages for one run: a list, or all', () => {
    const listed = testTiers(root, {
      env: { [KIT_TESTS_ENV]: ' kit-delta, kit-mcp ' },
      manifest: APP,
    })
    expect(listed.forced).toEqual(['kit-delta', 'kit-mcp'])
    expect(listed.collected).toEqual(['kit-delta'])
    expect(listed.fixture).toEqual(['kit-mcp'])
    expect(listed.skipped).toEqual(['kit-alpha', 'kit-cli'])
    expect(listed.variable).toBe(KIT_TESTS_ENV)
    const all = testTiers(root, { env: { [KIT_TESTS_ENV]: 'all' }, manifest: APP })
    expect([...all.collected, ...(all.fixture ?? [])].sort()).toEqual(PACKAGES)
    expect(sealedOverride('', PACKAGES)).toEqual([])
    expect(() => sealedOverride('kit-aj', PACKAGES)).toThrow(/TEST_KIT_PACKAGES: no package kit-aj/)
  })

  it('reads only TEST_KIT_PACKAGES: the pre-release name runs nothing', () => {
    const old = testTiers(root, { env: { TEST_SEALED_PACKAGES: 'kit-alpha' }, manifest: APP })
    expect(old.collected).toEqual([])
    expect(old.variable).toBeNull()
  })

  it("an app's installed plugin package is tiered like a kit package; its own plugin is not", () => {
    write('packages/plugin-orders/release.json', '{}\n')
    write('packages/plugin-orders/tests/config/o.test.ts', '')
    write('packages/plugin-mine/tests/config/m.test.ts', '')
    const installed = testTiers(root, { env: {}, manifest: APP })
    expect(installed.packages).toEqual([...PACKAGES, 'plugin-orders'])
    expect(installed.skipped).toContain('plugin-orders')
    // The app's own plugin is the app's code: its tests are collected always.
    expect(installed.own).toEqual(['plugin-mine'])
    expect(installed.collected).toEqual(['plugin-mine'])
    expect(biomeSkips(installed)).toContain('!packages/plugin-orders')
    expect(biomeSkips(installed)).not.toContain('!packages/plugin-mine')
    const asked = testTiers(root, { env: { [KIT_TESTS_ENV]: 'plugin-orders' }, manifest: APP })
    expect(asked.collected).toEqual(['plugin-mine', 'plugin-orders'])
    expect(packageTestDirs(root, 'config', asked)).toEqual([
      path.join(root, 'packages/plugin-mine/tests/config'),
      path.join(root, 'packages/plugin-orders/tests/config'),
    ])
    // The kit repository collects every sealed folder of both kinds, one glob per prefix.
    const kit = testTiers(root, { env: {}, manifest: KIT })
    expect(kit.collected).toEqual(['kit-alpha', 'kit-delta', 'plugin-mine', 'plugin-orders'])
    expect(kit.fixture).toEqual(['kit-cli', 'kit-mcp'])
  })

  it("a converted plugin the record calls the app's own is the app's, release.json or not", () => {
    // `plugin convert` writes the package a release.json; the surface record (`repo: '.'`) says it
    // was never installed from a release.
    write('packages/plugin-mine/release.json', '{}\n')
    write('packages/plugin-mine/tests/api/m.test.ts', '')
    write(
      '.rocketflare.json',
      JSON.stringify({
        ...APP,
        surfaces: [
          {
            id: 'mine',
            kind: 'plugin',
            package: '@rocketflare/plugin-mine',
            source: { repo: '.', version: '1.0.0' },
          },
        ],
      })
    )
    const tiers = testTiers(root, { env: {} })
    expect(tiers.packages).not.toContain('plugin-mine')
    expect(tiers.own).toEqual(['plugin-mine'])
    expect(tiers.collected).toEqual(['plugin-mine'])
    expect(biomeSkips(tiers)).not.toContain('!packages/plugin-mine')
    // Said as collected, first, never after the packages that are not.
    expect(tiersLine(tiers)).toBe(
      "package tests: the app's own collected (plugin-mine); not collected — the 4 kit packages' " +
        "tests ran in the kit's release; pnpm test --kit <id>[,<id>…]|all runs a package's"
    )
    expect(tiersLine({ ...tiers, forced: ['kit-delta'], skipped: ['kit-alpha'] })).toBe(
      "package tests: kit-delta collected (--kit / TEST_KIT_PACKAGES), and the app's own (plugin-mine), " +
        "over this app; the 1 other packages' are not (pnpm test --kit <id>[,<id>…]|all runs a package's)"
    )
    // Its tests are typechecked with the app's: the web program includes them.
    const web = { config: 'apps/web/tsconfig.json', kinds: ['api', 'ui', 'config'] }
    expect(typecheckIncludes(root, web, tiers)).toEqual([
      '../../packages/plugin-mine/tests/api/**/*',
    ])
    // A row in a retired lock is no witness: the record decides.
    write(
      '.rocketflare.lock.json',
      JSON.stringify({
        format: 1,
        hash: 'sha256',
        plugins: { mine: { version: '1.0.0', manifest: 'x' } },
      })
    )
    expect(testTiers(root, { env: {} }).own).toEqual(['plugin-mine'])
  })

  it('a checkout with no manifest reads as an app that owns nothing', () => {
    expect(testTiers(root, { env: {} }).repository).toBe('app')
    expect(testTiers(root, { env: {} }).collected).toEqual([])
  })
})

describe("an app's edits to a package (kit:verify)", () => {
  const ALPHA = 'packages/kit-alpha/src/alpha.ts'
  const made: string[] = []
  const tree = () => {
    const t = sealedTree()
    made.push(t.root)
    return t
  }
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('never collects an edited package: says it, with the command that runs its tests', () => {
    const t = tree()
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'b'\n")
    const tiers = testTiers(t.root, { env: {} })
    expect(tiers).toMatchObject({
      repository: 'app',
      forced: [],
      edited: ['kit-alpha'],
      collected: [],
      skipped: ['kit-alpha', 'kit-tools'],
      variable: null,
    })
    expect(packageTestDirs(t.root, 'config', tiers)).toEqual([])
    expect(tiersLine(tiers)).toBe(
      "package tests: not collected — the 2 kit packages' tests ran in the kit's release; " +
        "pnpm test --kit <id>[,<id>…]|all runs a package's; kit-alpha edited by the app " +
        '(kit:verify), not collected: `pnpm test --kit kit-alpha` runs its tests over this app'
    )
  })

  it('skips reading the edits when asked, and collects the same (`edits: false`, testDirs)', () => {
    const t = tree()
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'b'\n")
    for (const env of [{}, { [KIT_TESTS_ENV]: 'kit-alpha' }]) {
      const read = testTiers(t.root, { env })
      const skipped = testTiers(t.root, { env, edits: false })
      expect(read.edited).toEqual(['kit-alpha'])
      expect(skipped).toEqual({ ...read, edited: [], alwaysEdited: [] })
    }
  })

  it('reads an edit where the app added a test of its own, holds a file, or removed one', () => {
    const added = tree()
    added.write('packages/kit-alpha/tests/config/slug.test.ts', "import '../../src/alpha'\n")
    expect(testTiers(added.root, { env: {} })).toMatchObject({
      edited: ['kit-alpha'],
      collected: [],
    })
    const removed = tree()
    rmSync(path.join(removed.root, 'packages/kit-alpha/src/internal/gamma.ts'))
    expect(testTiers(removed.root, { env: {} }).edited).toEqual(['kit-alpha'])
    const held = tree()
    held.write(ALPHA, 'export const alpha = 1\n')
    const lock = { format: 1, held: { [ALPHA]: { base: '0.9.0', reason: 'r' } } }
    held.write(LOCK_FILE, `${JSON.stringify(lock, null, 2)}\n`)
    expect(testTiers(held.root, { env: {} }).edited).toEqual(['kit-alpha'])
  })

  it('reads no edit in an app with none, or one whose only edit is Markdown', () => {
    expect(testTiers(tree().root, { env: {} })).toMatchObject({ edited: [], collected: [] })
    const docs = tree()
    docs.write('packages/kit-alpha/README.md', '# kit-alpha, as this app reads it\n')
    expect(testTiers(docs.root, { env: {} })).toMatchObject({ edited: [], collected: [] })
  })

  it('collects an edited package when asked, and says the one not asked for', () => {
    const t = tree()
    t.write(ALPHA, 'export const alpha = 1\n')
    const tiers = testTiers(t.root, { env: { [KIT_TESTS_ENV]: 'kit-alpha,kit-tools' } })
    // kit-tools runs over the fixture app (kit 1.6): asked for, it is the package projects', and
    // kit-alpha, not over it, is collected in the app's.
    expect(tiers.collected).toEqual(['kit-alpha'])
    expect(tiers.fixture).toEqual(['kit-tools'])
    expect(tiers.skipped).toEqual([])
    expect(tiersLine(tiers)).toBe(
      'package tests: kit-alpha, kit-tools collected (--kit / TEST_KIT_PACKAGES), over this app ' +
        "(kit-tools over the test kit's fixture app)"
    )
    const one = testTiers(t.root, { env: { [KIT_TESTS_ENV]: 'kit-tools' } })
    expect(one.collected).toEqual([])
    expect(one.fixture).toEqual(['kit-tools'])
    expect(tiersLine(one)).toBe(
      "package tests: kit-tools collected (--kit / TEST_KIT_PACKAGES), over the test kit's fixture app; " +
        "the 1 other packages' are not (pnpm test --kit <id>[,<id>…]|all runs a package's); " +
        'kit-alpha edited by the app (kit:verify), not collected: `pnpm test --kit kit-alpha` ' +
        'runs its tests over this app'
    )
  })

  it('changes nothing in the kit repository, which collects every package anyway', () => {
    const t = sealedTree({ app: null })
    made.push(t.root)
    t.write(ALPHA, 'export const alpha = 1\n')
    expect(testTiers(t.root, { env: {} })).toMatchObject({
      repository: 'kit',
      edited: [],
      collected: ['kit-alpha'],
      fixture: ['kit-tools'],
    })
  })

  it('reads no edits when asked as another checkout (a manifest stands in for the file)', () => {
    const t = tree()
    t.write(ALPHA, 'export const alpha = 1\n')
    expect(testTiers(t.root, { env: {}, manifest: APP })).toMatchObject({
      edited: [],
      collected: [],
    })
  })

  it('collects nothing it cannot verify (no release manifest), and does not throw', () => {
    const t = tree()
    rmSync(path.join(t.root, 'packages/kit-tools/release.json'))
    expect(testTiers(t.root, { env: {} })).toMatchObject({ edited: [], collected: [] })
  })
})

describe('pnpm test --kit', () => {
  it('takes the flag out of the arguments, in either spelling, and joins repeats', () => {
    expect(takeKitFlag(['api', '--kit', 'kit-delta', 'tests/x.test.ts'])).toEqual({
      argv: ['api', 'tests/x.test.ts'],
      kit: 'kit-delta',
    })
    expect(takeKitFlag(['--kit=kit-delta,kit-alpha'])).toEqual({
      argv: [],
      kit: 'kit-delta,kit-alpha',
    })
    expect(takeKitFlag(['--kit', 'kit-alpha', '--kit=all'])).toEqual({
      argv: [],
      kit: 'kit-alpha,all',
    })
    expect(takeKitFlag(['--failed'])).toEqual({ argv: ['--failed'], kit: null })
  })

  it('refuses a --kit with no package, so a run never collects less than asked', () => {
    expect(takeKitFlag(['--kit'])).toHaveProperty('error')
    expect(takeKitFlag(['--kit', '--failed'])).toHaveProperty('error')
    expect(takeKitFlag(['--kit='])).toHaveProperty('error')
  })

  it('runs a plugin’s tests alone, and refuses a name with none', () => {
    const tiers = { packages: ['kit-alpha', 'plugin-theirs'], own: ['plugin-mine', 'plugin-bare'] }
    write('packages/plugin-mine/tests/config/x.test.ts', '')
    write('packages/plugin-theirs/tests/config/x.test.ts', '')
    const asked = (value: string) => kitRequest(root, value, tiers)
    // The app's own plugin is collected without the variable; an installed one is not.
    expect(asked('plugin-mine')).toEqual({ kit: null, only: ['packages/plugin-mine/tests'] })
    expect(asked('plugin-mine,plugin-theirs')).toEqual({
      kit: 'plugin-theirs',
      only: ['packages/plugin-theirs/tests', 'packages/plugin-mine/tests'],
    })
    expect(asked('kit-alpha,plugin-mine')).toEqual({ kit: 'kit-alpha', only: [] })
    expect(asked('all')).toMatchObject({ only: [] })
    expect(asked('plugin-bare')).toHaveProperty('error')
    expect(asked('plugin-mien')).toHaveProperty('error')
  })

  it('names the command for one package or several', () => {
    expect(kitTestsCommand('kit-delta')).toBe('pnpm test --kit kit-delta')
    expect(kitTestsCommand(['kit-delta', 'kit-alpha'])).toBe('pnpm test --kit kit-delta,kit-alpha')
  })
})

describe('what it prints', () => {
  it('says what was not collected and names the variable; names the requested packages', () => {
    const tiers = (manifest: unknown, env = {}) => testTiers(root, { env, manifest })
    expect(tiersLine(tiers(KIT))).toBe("package tests: every package's (4), the kit repository")
    expect(tiersLine(tiers(app({ 'kit-mcp': patch })))).toBe(
      "package tests: not collected — the 4 kit packages' tests ran in the kit's release; " +
        "pnpm test --kit <id>[,<id>…]|all runs a package's"
    )
    expect(tiersLine(tiers(APP, { [KIT_TESTS_ENV]: 'kit-delta,kit-mcp,kit-alpha' }))).toBe(
      'package tests: kit-alpha, kit-delta, kit-mcp collected (--kit / TEST_KIT_PACKAGES), over this app ' +
        "(kit-mcp over the test kit's fixture app); the 1 other packages' are not (pnpm test --kit <id>[,<id>…]|all runs a package's)"
    )
  })
})

describe('the folders the projects collect', () => {
  it('one kind, the collected packages that have it', () => {
    const tiers = testTiers(root, { env: {}, manifest: KIT })
    expect(packageTestDirs(root, 'api', tiers)).toEqual([
      path.join(root, 'packages/kit-alpha/tests/api'),
    ])
    expect(fixtureTestDirs(root, 'api', tiers)).toEqual([
      path.join(root, 'packages/kit-mcp/tests/api'),
    ])
    const asked = testTiers(root, { env: { [KIT_TESTS_ENV]: 'kit-mcp' }, manifest: APP })
    expect(packageTestDirs(root, 'api', asked)).toEqual([])
    expect(fixtureTestDirs(root, 'api', asked)).toEqual([
      path.join(root, 'packages/kit-mcp/tests/api'),
    ])
    expect(packageTestDirs(root, 'cli', asked)).toEqual([])
    expect(packageTestDirs(root, 'api', testTiers(root, { env: {}, manifest: APP }))).toEqual([])
  })
})

describe('a nested package (kit-examples): its tests one folder per example, then kind', () => {
  beforeEach(() => {
    write('packages/kit-examples/tests/example-b/api/b.test.ts', '')
    write('packages/kit-examples/tests/example-a/api/a.test.ts', '')
    write('packages/kit-examples/tests/example-a/ui/a.test.tsx', '')
  })

  it('collects each example’s folder of the kind, over the fixture app', () => {
    expect(packageKindDirs(root, 'kit-examples', 'api')).toEqual([
      'tests/example-a/api',
      'tests/example-b/api',
    ])
    expect(packageKindDirs(root, 'kit-examples', 'cli')).toEqual([])
    expect(packageKindDirs(root, 'kit-mcp', 'api')).toEqual(['tests/api'])
    const tiers = testTiers(root, { env: {}, manifest: KIT })
    expect(fixtureTestDirs(root, 'api', tiers)).toEqual([
      path.join(root, 'packages/kit-examples/tests/example-a/api'),
      path.join(root, 'packages/kit-examples/tests/example-b/api'),
      path.join(root, 'packages/kit-mcp/tests/api'),
    ])
  })

  it('collects a CLI half’s test beside its command, where the copy lands it', () => {
    write('packages/kit-examples/src/example-a/cli/index.ts', '')
    write('packages/kit-examples/src/example-a/cli/index.test.ts', '')
    write('packages/kit-examples/src/example-a/web/index.ts', '')
    const tiers = testTiers(root, { env: {}, manifest: KIT })
    expect(packageKindDirs(root, 'kit-examples', 'cli')).toEqual([])
    expect(fixtureTestDirs(root, 'cli', tiers)).toEqual([
      path.join(root, 'packages/kit-cli/tests/cli'),
      path.join(root, 'packages/kit-examples/src/example-a/cli'),
    ])
    expect(fixtureTestDirs(root, 'api', tiers)).not.toContain(
      path.join(root, 'packages/kit-examples/src/example-a/web')
    )
  })

  it('names its tests in the fixture program by a glob of their own', () => {
    const program = TYPECHECK_PROGRAMS.find(p => p.config === 'apps/web/tsconfig.kit-app.json')
    if (!program) throw new Error('no fixture program')
    const kit = testTiers(root, { env: {}, manifest: KIT })
    expect(typecheckIncludes(root, program, kit)).toEqual([
      '../../packages/kit-mcp/tests/api/**/*',
      '../../packages/kit-*/tests/cli/**/*',
      '../../packages/kit-examples/tests/*/api/**/*',
      '../../packages/kit-examples/tests/*/ui/**/*',
    ])
  })
})

describe('the written forms', () => {
  const WEB = { config: 'apps/web/tsconfig.json', kinds: ['api', 'ui', 'config'] }
  const CLI = { config: 'apps/cli/tsconfig.json', kinds: ['cli'] }
  const program = (config: string) => {
    const found = TYPECHECK_PROGRAMS.find(p => p.config === config)
    if (!found) throw new Error(`no program ${config}`)
    return found
  }
  const WEB_PROGRAM = program('apps/web/tsconfig.json')
  const FIXTURE_PROGRAM = program('apps/web/tsconfig.kit-app.json')
  const CLI_PROGRAM = program('apps/cli/tsconfig.json')

  it('the kit: one glob per kind and no Biome skip; an app: no package tests, every package skipped', () => {
    const kit = testTiers(root, { env: {}, manifest: KIT })
    expect(typecheckIncludes(root, WEB, kit)).toEqual([
      '../../packages/kit-*/tests/api/**/*',
      '../../packages/kit-*/tests/ui/**/*',
      '../../packages/kit-*/tests/config/**/*',
    ])
    expect(biomeSkips(kit)).toEqual([])
    // Neither the variable nor an old ownership record reaches a file in git.
    const owned = testTiers(root, {
      env: { [KIT_TESTS_ENV]: 'all' },
      manifest: app({ 'kit-alpha': patch }),
    })
    expect(typecheckIncludes(root, WEB, owned)).toEqual([])
    expect(typecheckIncludes(root, CLI, owned)).toEqual([])
    expect(biomeSkips(owned)).toEqual([
      '!packages/kit-alpha',
      '!packages/kit-cli',
      '!packages/kit-delta',
      '!packages/kit-mcp',
    ])
  })

  it('splits the packages over the fixture app from the rest: their own program, never the app’s', () => {
    // kit-mcp and kit-cli run over the fixture app; kit-alpha does not.
    const kit = testTiers(root, { env: {}, manifest: KIT })
    // By name where a prefix is split between the programs, a glob where it is not.
    expect(typecheckIncludes(root, WEB_PROGRAM, kit)).toEqual([
      '../../packages/kit-alpha/tests/api/**/*',
      '../../packages/kit-*/tests/config/**/*',
    ])
    expect(typecheckIncludes(root, FIXTURE_PROGRAM, kit)).toEqual([
      '../../packages/kit-mcp/tests/api/**/*',
      '../../packages/kit-*/tests/cli/**/*',
    ])
    expect(typecheckIncludes(root, CLI_PROGRAM, kit)).toEqual([])
    rmSync(path.join(root, 'packages/kit-alpha/tests'), { recursive: true })
    expect(typecheckIncludes(root, FIXTURE_PROGRAM, kit)).toEqual([
      '../../packages/kit-*/tests/api/**/*',
      '../../packages/kit-*/tests/cli/**/*',
    ])
    // An app: the fixture's program holds no package test, whatever a run asks.
    const owned = testTiers(root, { env: { [KIT_TESTS_ENV]: 'all' }, manifest: APP })
    expect(typecheckIncludes(root, FIXTURE_PROGRAM, owned)).toEqual([])
  })

  it('rewrites only the entries it owns, as Biome prints them, and then agrees', () => {
    write(
      'apps/web/tsconfig.json',
      `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },
  "include": [
    "src/**/*",
    "tests/**/*",
    "worker-configuration.d.ts",
    "../../packages/kit-*/tests/api/**/*",
    "../../packages/kit-*/tests/ui/**/*",
    "../../packages/kit-*/tests/config/**/*"
  ],
  "exclude": ["dist"]
}
`
    )
    write(
      'apps/cli/tsconfig.json',
      '{\n  "include": ["src/**/*", "../../packages/kit-*/tests/cli/**/*"]\n}\n'
    )
    write(
      'biome.json',
      `{
  "files": {
    "includes": ["**/*.ts", "!**/node_modules"]
  },
  "overrides": [{ "includes": ["packages/*/tests/**"] }]
}
`
    )
    const tiers = testTiers(root, { env: {}, manifest: app({ 'kit-mcp': eject }) })
    const edits = writtenFormEdits(root, tiers)
    expect(edits.map(e => e.file)).toEqual([
      'apps/web/tsconfig.json',
      'apps/cli/tsconfig.json',
      'biome.json',
    ])
    for (const e of edits) writeFileSync(path.join(root, e.file), e.text)
    expect(read('apps/web/tsconfig.json')).toBe(`{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },
  "include": ["src/**/*", "tests/**/*", "worker-configuration.d.ts"],
  "exclude": ["dist"]
}
`)
    expect(read('apps/cli/tsconfig.json')).toBe('{\n  "include": ["src/**/*"]\n}\n')
    expect(JSON.parse(read('biome.json'))).toEqual({
      files: {
        includes: [
          '**/*.ts',
          '!**/node_modules',
          '!packages/kit-alpha',
          '!packages/kit-cli',
          '!packages/kit-delta',
          '!packages/kit-mcp',
        ],
      },
      // The overrides' own `includes` are not the skip list.
      overrides: [{ includes: ['packages/*/tests/**'] }],
    })
    expect(writtenFormEdits(root, tiers)).toEqual([])
    // And back to the kit's form: the same file it started as, the evals config skipped (none).
    const kit = testTiers(root, { env: {}, manifest: KIT })
    for (const e of writtenFormEdits(root, kit)) writeFileSync(path.join(root, e.file), e.text)
    expect(JSON.parse(read('apps/web/tsconfig.json')).include.slice(3)).toEqual(
      typecheckIncludes(root, WEB_PROGRAM, kit)
    )
    expect(JSON.parse(read('biome.json')).files.includes).toEqual(['**/*.ts', '!**/node_modules'])
  })

  it('reads through the caller, so the rename writes over its edits in progress', () => {
    const files: Record<string, string> = { 'biome.json': '{ "files": { "includes": [] } }' }
    const edits = writtenFormEdits(root, testTiers(root, { env: {}, manifest: APP }), {
      read: rel => files[rel] ?? null,
    })
    expect(edits.map(e => [e.file, JSON.parse(e.text).files.includes])).toEqual([
      [
        'biome.json',
        ['!packages/kit-alpha', '!packages/kit-cli', '!packages/kit-delta', '!packages/kit-mcp'],
      ],
    ])
  })
})

describe('the always tier (the kit checks every app runs)', () => {
  const CHECKS = 'packages/kit-testkit/checks'
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('lists the same check folders in the kit and in an app, whatever the variable says', () => {
    const kit = testTiers(root, { env: {}, manifest: KIT })
    const appTiers = testTiers(root, { env: { [KIT_TESTS_ENV]: 'kit-alpha' }, manifest: APP })
    const want = ['api', 'config', 'driver'].map(kind => ({ kind, dir: `${CHECKS}/${kind}` }))
    expect(kit.always).toEqual(want)
    expect(appTiers.always).toEqual(want)
  })

  it('collects a kind from the folders that exist, after nothing of the packages', () => {
    write(`${CHECKS}/driver/a.test.ts`, '')
    const tiers = testTiers(root, { env: {}, manifest: APP })
    expect(alwaysDirs(root, 'driver', tiers)).toEqual([path.join(root, CHECKS, 'driver')])
    expect(alwaysDirs(root, 'api', tiers)).toEqual([])
    expect(alwaysDirs(root, 'ui', tiers)).toEqual([])
  })

  it('reads the platform src/kit.ts names: the Cloudflare one adds nothing, another adds the platform checks', () => {
    expect(platformOf(root)).toBeNull()
    write('apps/web/src/kit.ts', 'platform: (env, config) => cloudflarePlatform(env, config),\n')
    expect(platformOf(root)).toBe('cloudflarePlatform')
    expect(testTiers(root, { env: {}, manifest: APP }).platform).toBeNull()
    write(
      'apps/web/src/kit.ts',
      "import { nodePlatform } from '@rocketpod/platform'\n" +
        'platform: (env, config) => platformWithContracts(nodePlatform(env, config), contracts),\n'
    )
    expect(platformOf(root)).toBe('nodePlatform')
    const swapped = testTiers(root, { env: {}, manifest: APP })
    expect(swapped.platform).toBe('nodePlatform')
    expect(swapped.always).toContainEqual({ kind: 'config', dir: `${CHECKS}/platform` })
    write(`${CHECKS}/platform/p.test.ts`, '')
    write(`${CHECKS}/config/c.test.ts`, '')
    expect(alwaysDirs(root, 'config', swapped)).toEqual([
      path.join(root, CHECKS, 'config'),
      path.join(root, CHECKS, 'platform'),
    ])
    // The same rule in the kit: the kit's own src/kit.ts names Cloudflare's.
    expect(testTiers(root, { env: {}, manifest: KIT }).platform).toBe('nodePlatform')
  })

  it("lists the app's edits to a check's code, which stay a warning, never a failure", () => {
    const t = sealedTree()
    made.push(t.root)
    t.write('packages/kit-tools/src/checks/node-apis.mjs', 'export const x = 1\n')
    t.write('packages/kit-alpha/src/alpha.ts', 'export const alpha = 1\n')
    const tiers = testTiers(t.root, { env: {} })
    expect(tiers.alwaysEdited).toEqual(['packages/kit-tools/src/checks/node-apis.mjs'])
    expect(alwaysLines(tiers, { root: t.root, inputs: null })).toEqual([
      'kit checks: always (packages/kit-testkit/checks: api 0, config 0, driver 0); app inputs: no apps/web/src/kit-checks.ts',
      "⚠ kit checks: packages/kit-tools/src/checks/node-apis.mjs edited by the app (kit:verify) — its verdict is the app's",
    ])
  })

  it('says what it collects and the app inputs it read', () => {
    write(`${CHECKS}/driver/a.test.ts`, '')
    write(`${CHECKS}/driver/b.test.ts`, '')
    write(`${CHECKS}/driver/host.ts`, '')
    const kit = testTiers(root, { env: {}, manifest: KIT })
    expect(alwaysLines(kit, { root, inputs: {} })).toEqual([
      "kit checks: always (packages/kit-testkit/checks: api 0, config 0, driver 2), over the kit's app; app inputs apps/web/src/kit-checks.ts (none)",
    ])
    const appTiers = testTiers(root, { env: {}, manifest: APP })
    expect(
      alwaysLines(appTiers, { root, inputs: { unscopedAllowlist: 2, routeWaivers: 1 } })
    ).toEqual([
      'kit checks: always (packages/kit-testkit/checks: api 0, config 0, driver 2); app inputs apps/web/src/kit-checks.ts (unscopedAllowlist 2, routeWaivers 1)',
    ])
    write('apps/web/src/kit.ts', 'platform: nodePlatform(env, config)\n')
    write(`${CHECKS}/platform/p.test.ts`, '')
    expect(
      alwaysLines(testTiers(root, { env: {}, manifest: APP }), { root, inputs: { error: 'x' } })
    ).toEqual([
      'kit checks: always (packages/kit-testkit/checks: api 0, config 0, driver 2, platform 1: src/kit.ts names nodePlatform); app inputs apps/web/src/kit-checks.ts unreadable (x)',
    ])
  })
})

describe('the driver seam: harm where the app runs two drivers', () => {
  const toml = (driver: string | null) =>
    `name = "x"\n[vars]\nAPP_ENV = "production"\n${driver ? `DATABASE_DRIVER = "${driver}"   # neon | postgres\n` : '# DATABASE_DRIVER = "neon"\n'}`

  it('the kit deploys on neon and tests on postgres: two drivers, so the seam fails', () => {
    write('apps/web/wrangler.toml', toml('neon'))
    write('apps/web/wrangler.staging.toml', toml('neon'))
    write('.rocketflare.json', JSON.stringify(KIT))
    expect(driverSeam(root, {})).toEqual({
      drivers: ['neon', 'postgres'],
      deployed: [
        { file: 'apps/web/wrangler.toml', driver: 'neon' },
        { file: 'apps/web/wrangler.staging.toml', driver: 'neon' },
      ],
      suite: 'postgres',
      severity: 'fail',
    })
  })

  it('an app on postgres everywhere runs one driver: the seam warns', () => {
    write('apps/web/wrangler.toml', toml('postgres'))
    write('apps/web/wrangler.staging.toml', toml(null))
    write('.rocketflare.json', JSON.stringify(APP))
    expect(driverSeam(root, {})).toMatchObject({ drivers: ['postgres'], severity: 'warn' })
    // Its suite on a Neon branch is a second driver.
    expect(driverSeam(root, { TEST_DATABASE_BRANCH: 'gate-ab12cd-1' })).toMatchObject({
      drivers: ['neon', 'postgres'],
      severity: 'fail',
    })
    // Staging on neon is a second driver.
    write('apps/web/wrangler.staging.toml', toml('neon'))
    expect(driverSeam(root, {})).toMatchObject({ severity: 'fail' })
  })

  it('the kit on one driver still fails: the kit proves both', () => {
    write('apps/web/wrangler.toml', toml('postgres'))
    write('apps/web/wrangler.staging.toml', toml('postgres'))
    write('.rocketflare.json', JSON.stringify(KIT))
    expect(driverSeam(root, {})).toMatchObject({ drivers: ['postgres'], severity: 'fail' })
  })
})
