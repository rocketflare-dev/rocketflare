/**
 * Which kit packages' tests a checkout collects (packages/kit-tools/src/gate/test-tiers.mjs), over
 * fixture checkouts: every package in the kit, in an app the ones `kit:verify` lists an edit to, the
 * variable (and its old name) that adds one for a run, the line it prints, and the written forms
 * (the tsconfig includes, Biome's skip list) it derives and rewrites.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  biomeSkips,
  KIT_TESTS_ENV,
  packageTestDirs,
  sealedOverride,
  testTiers,
  tiersLine,
  typecheckIncludes,
  writtenFormEdits,
} from '../../src/gate/test-tiers.mjs'
import { LOCK_FILE } from '../../src/upgrade/release-manifest.mjs'
import { sealedTree } from './fixtures/sealed-tree'

const PACKAGES = ['kit-ai', 'kit-cli', 'kit-core', 'kit-mcp']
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
  write('packages/kit-ai/tests/api/a.test.ts', '')
  write('packages/kit-ai/tests/config/b.test.ts', '')
  write('packages/kit-mcp/tests/api/c.test.ts', '')
  write('packages/kit-cli/tests/cli/d.test.ts', '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('which packages', () => {
  it('the kit repository collects every package, whatever the variable says', () => {
    write('.rocketflare.json', JSON.stringify({ ...KIT, ownership: { 'kit-ai': { mode: 'x' } } }))
    const tiers = testTiers(root, { env: { [KIT_TESTS_ENV]: 'nonsense' } })
    expect(tiers).toEqual({
      repository: 'kit',
      packages: PACKAGES,
      own: [],
      forced: [],
      edited: [],
      collected: PACKAGES,
      skipped: [],
      variable: null,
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
        'kit-ai': eject,
        'kit-core/src/x.ts': { mode: 'copy-out', to: 'apps/web/src/x.ts', since: '1.0.0' },
      }),
    })
    expect(tiers.collected).toEqual([])
    expect(testTiers(root, { env: {}, manifest: app({ 'kit-ai': {} }) }).collected).toEqual([])
  })

  it('the variable adds packages for one run: a list, or all', () => {
    const listed = testTiers(root, {
      env: { [KIT_TESTS_ENV]: ' kit-core, kit-mcp ' },
      manifest: APP,
    })
    expect(listed.forced).toEqual(['kit-core', 'kit-mcp'])
    expect(listed.collected).toEqual(['kit-core', 'kit-mcp'])
    expect(listed.skipped).toEqual(['kit-ai', 'kit-cli'])
    expect(listed.variable).toBe(KIT_TESTS_ENV)
    const all = testTiers(root, { env: { [KIT_TESTS_ENV]: 'all' }, manifest: APP })
    expect(all.collected).toEqual(PACKAGES)
    expect(sealedOverride('', PACKAGES)).toEqual([])
    expect(() => sealedOverride('kit-aj', PACKAGES)).toThrow(/TEST_KIT_PACKAGES: no package kit-aj/)
  })

  it('reads only TEST_KIT_PACKAGES: the pre-release name runs nothing', () => {
    const old = testTiers(root, { env: { TEST_SEALED_PACKAGES: 'kit-ai' }, manifest: APP })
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
    expect(kit.collected).toEqual([...PACKAGES, 'plugin-mine', 'plugin-orders'])
  })

  it("a converted plugin the record calls the app's own is the app's, release.json or not", () => {
    // `plugin convert` writes the package a release.json; the surface record (`repo: '.'`) and no
    // lock row say it was never installed from a release.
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
        "tests ran in the kit's release; TEST_KIT_PACKAGES=<id>[,<id>…]|all runs a package's"
    )
    expect(tiersLine({ ...tiers, forced: ['kit-core'], skipped: ['kit-ai'] })).toBe(
      "package tests: kit-core collected (TEST_KIT_PACKAGES), and the app's own (plugin-mine), " +
        "over this app; the 1 other packages' are not (TEST_KIT_PACKAGES=<id>[,<id>…]|all runs a package's)"
    )
    // Its tests are typechecked with the app's: the web program includes them.
    const web = { config: 'apps/web/tsconfig.json', kinds: ['api', 'ui', 'config'] }
    expect(typecheckIncludes(root, web, tiers)).toEqual([
      '../../packages/plugin-mine/tests/api/**/*',
    ])
    // A row in the lock makes it installed again, whatever the record says.
    write(
      '.rocketflare.lock.json',
      JSON.stringify({
        format: 1,
        hash: 'sha256',
        plugins: { mine: { version: '1.0.0', manifest: 'x' } },
      })
    )
    expect(testTiers(root, { env: {} }).own).toEqual([])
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

  it('collects the tests of a package whose code the app edited, and says why', () => {
    const t = tree()
    t.write(ALPHA, "export const alpha = 'A'\nexport const beta = 'b'\n")
    const tiers = testTiers(t.root, { env: {} })
    expect(tiers).toMatchObject({
      repository: 'app',
      forced: [],
      edited: ['kit-alpha'],
      collected: ['kit-alpha'],
      skipped: ['kit-tools'],
      variable: null,
    })
    expect(packageTestDirs(t.root, 'config', tiers)).toEqual([
      path.join(t.root, 'packages/kit-alpha/tests/config'),
    ])
    expect(tiersLine(tiers)).toBe(
      'package tests: kit-alpha collected (the app edits it: kit:verify), over this app; ' +
        "the 1 other packages' are not (TEST_KIT_PACKAGES=<id>[,<id>…]|all runs a package's)"
    )
  })

  it('collects a package where the app added a test of its own, or holds a file, or removed one', () => {
    const added = tree()
    added.write('packages/kit-alpha/tests/config/slug.test.ts', "import '../../src/alpha'\n")
    expect(testTiers(added.root, { env: {} }).collected).toEqual(['kit-alpha'])
    const removed = tree()
    rmSync(path.join(removed.root, 'packages/kit-alpha/src/internal/gamma.ts'))
    expect(testTiers(removed.root, { env: {} }).collected).toEqual(['kit-alpha'])
    const held = tree()
    held.write(ALPHA, 'export const alpha = 1\n')
    const lock = JSON.parse(readFileSync(path.join(held.root, LOCK_FILE), 'utf8'))
    lock.held = { [ALPHA]: { base: '0.9.0', reason: 'r' } }
    held.write(LOCK_FILE, `${JSON.stringify(lock, null, 2)}\n`)
    expect(testTiers(held.root, { env: {} }).collected).toEqual(['kit-alpha'])
  })

  it('collects nothing for an app with no edits, or one whose only edit is Markdown', () => {
    expect(testTiers(tree().root, { env: {} })).toMatchObject({ edited: [], collected: [] })
    const docs = tree()
    docs.write('packages/kit-alpha/README.md', '# kit-alpha, as this app reads it\n')
    expect(testTiers(docs.root, { env: {} })).toMatchObject({ edited: [], collected: [] })
  })

  it('collects an edited package once when the variable names it too', () => {
    const t = tree()
    t.write(ALPHA, 'export const alpha = 1\n')
    const tiers = testTiers(t.root, { env: { [KIT_TESTS_ENV]: 'kit-alpha,kit-tools' } })
    expect(tiers.collected).toEqual(['kit-alpha', 'kit-tools'])
    expect(tiers.skipped).toEqual([])
    expect(tiersLine(tiers)).toBe(
      'package tests: kit-alpha, kit-tools collected (TEST_KIT_PACKAGES), over this app'
    )
    const one = testTiers(t.root, { env: { [KIT_TESTS_ENV]: 'kit-tools' } })
    expect(one.collected).toEqual(['kit-alpha', 'kit-tools'])
    expect(tiersLine(one)).toBe(
      'package tests: kit-tools collected (TEST_KIT_PACKAGES); kit-alpha collected (the app ' +
        'edits it: kit:verify), over this app'
    )
  })

  it('changes nothing in the kit repository, which collects every package anyway', () => {
    const t = sealedTree({ app: null })
    made.push(t.root)
    t.write(ALPHA, 'export const alpha = 1\n')
    expect(testTiers(t.root, { env: {} })).toMatchObject({
      repository: 'kit',
      edited: [],
      collected: ['kit-alpha', 'kit-tools'],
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

describe('what it prints', () => {
  it('says what was not collected and names the variable; names the requested packages', () => {
    const tiers = (manifest: unknown, env = {}) => testTiers(root, { env, manifest })
    expect(tiersLine(tiers(KIT))).toBe("package tests: every package's (4), the kit repository")
    expect(tiersLine(tiers(app({ 'kit-mcp': patch })))).toBe(
      "package tests: not collected — the 4 kit packages' tests ran in the kit's release; " +
        "TEST_KIT_PACKAGES=<id>[,<id>…]|all runs a package's"
    )
    expect(tiersLine(tiers(APP, { [KIT_TESTS_ENV]: 'kit-core,kit-mcp,kit-ai' }))).toBe(
      'package tests: kit-ai, kit-core, kit-mcp collected (TEST_KIT_PACKAGES), over this app; ' +
        "the 1 other packages' are not (TEST_KIT_PACKAGES=<id>[,<id>…]|all runs a package's)"
    )
  })
})

describe('the folders the projects collect', () => {
  it('one kind, the collected packages that have it', () => {
    const tiers = testTiers(root, { env: {}, manifest: KIT })
    expect(packageTestDirs(root, 'api', tiers)).toEqual([
      path.join(root, 'packages/kit-ai/tests/api'),
      path.join(root, 'packages/kit-mcp/tests/api'),
    ])
    const asked = testTiers(root, { env: { [KIT_TESTS_ENV]: 'kit-mcp' }, manifest: APP })
    expect(packageTestDirs(root, 'api', asked)).toEqual([
      path.join(root, 'packages/kit-mcp/tests/api'),
    ])
    expect(packageTestDirs(root, 'cli', asked)).toEqual([])
    expect(packageTestDirs(root, 'api', testTiers(root, { env: {}, manifest: APP }))).toEqual([])
  })
})

describe('the written forms', () => {
  const WEB = { config: 'apps/web/tsconfig.json', kinds: ['api', 'ui', 'config'] }
  const CLI = { config: 'apps/cli/tsconfig.json', kinds: ['cli'] }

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
      manifest: app({ 'kit-ai': patch }),
    })
    expect(typecheckIncludes(root, WEB, owned)).toEqual([])
    expect(typecheckIncludes(root, CLI, owned)).toEqual([])
    expect(biomeSkips(owned)).toEqual([
      '!packages/kit-ai',
      '!packages/kit-cli',
      '!packages/kit-core',
      '!packages/kit-mcp',
    ])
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
          '!packages/kit-ai',
          '!packages/kit-cli',
          '!packages/kit-core',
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
    expect(JSON.parse(read('apps/web/tsconfig.json')).include.slice(-3)).toEqual(
      typecheckIncludes(root, WEB, kit)
    )
    expect(JSON.parse(read('biome.json')).files.includes).toEqual(['**/*.ts', '!**/node_modules'])
  })

  it('Biome, given the app’s form, skips every package, an edited or ejected one too', () => {
    const repo = path.resolve(import.meta.dirname, '../../../..')
    copyFileSync(path.join(repo, 'biome.json'), path.join(root, 'biome.json'))
    spawnSync('git', ['init', '-q'], { cwd: root })
    const tiers = testTiers(root, { env: {}, manifest: app({ 'kit-mcp': eject }) })
    for (const e of writtenFormEdits(root, tiers)) writeFileSync(path.join(root, e.file), e.text)
    const unused = 'let unused = 1\nexport {}\n'
    write('apps/web/src/a.ts', unused)
    write('packages/kit-ai/src/b.ts', unused)
    write('packages/kit-mcp/src/c.ts', unused)
    const run = spawnSync(
      path.join(repo, 'node_modules/.bin/biome'),
      ['check', '--reporter=json', '.'],
      {
        cwd: root,
        encoding: 'utf8',
      }
    )
    const report = JSON.parse(run.stdout) as { diagnostics: Array<{ location: { path: unknown } }> }
    const files = new Set(
      report.diagnostics.map(d => {
        const p = d.location.path as string | { file: string }
        return typeof p === 'string' ? p : p.file
      })
    )
    expect([...files].sort()).toEqual(['apps/web/src/a.ts'])
  })

  it('reads through the caller, so the rename writes over its edits in progress', () => {
    const files: Record<string, string> = { 'biome.json': '{ "files": { "includes": [] } }' }
    const edits = writtenFormEdits(root, testTiers(root, { env: {}, manifest: APP }), {
      read: rel => files[rel] ?? null,
    })
    expect(edits.map(e => [e.file, JSON.parse(e.text).files.includes])).toEqual([
      [
        'biome.json',
        ['!packages/kit-ai', '!packages/kit-cli', '!packages/kit-core', '!packages/kit-mcp'],
      ],
    ])
  })
})
