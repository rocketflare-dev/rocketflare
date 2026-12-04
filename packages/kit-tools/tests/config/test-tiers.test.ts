/**
 * Which kit packages' tests a checkout collects (packages/kit-tools/src/gate/test-tiers.mjs), over
 * fixture checkouts: every package in the kit, the patched and ejected ones in an app, the variable
 * that adds a sealed one for a run, the malformed records it refuses, the line it prints, and the
 * written forms (the tsconfig includes, Biome's skip list) it derives and rewrites.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  biomeSkips,
  ownershipProblems,
  packageTestDirs,
  SEALED_TESTS_ENV,
  sealedOverride,
  testTiers,
  tiersLine,
  typecheckIncludes,
  writtenFormEdits,
} from '../../src/gate/test-tiers.mjs'

const PACKAGES = ['kit-ai', 'kit-cli', 'kit-core', 'kit-mcp']
const KIT = { app: null }
const APP = { app: { slug: 'my-app' } }
const app = (ownership: unknown) => ({ ...APP, ownership })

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
  it('the kit repository collects every package, whatever ownership or the variable says', () => {
    write('.rocketflare.json', JSON.stringify({ ...KIT, ownership: { 'kit-ai': { mode: 'x' } } }))
    const tiers = testTiers(root, { env: { [SEALED_TESTS_ENV]: 'nonsense' } })
    expect(tiers).toEqual({
      repository: 'kit',
      packages: PACKAGES,
      owned: [],
      forced: [],
      collected: PACKAGES,
      sealed: [],
      skipped: [],
    })
  })

  it('an app with no ownership key collects none', () => {
    write('.rocketflare.json', JSON.stringify(APP))
    const tiers = testTiers(root, { env: {} })
    expect(tiers.collected).toEqual([])
    expect(tiers.sealed).toEqual(PACKAGES)
    expect(tiers.skipped).toEqual(PACKAGES)
  })

  it('an app collects its patched and ejected packages; a copied-out file does not count', () => {
    const tiers = testTiers(root, {
      env: {},
      manifest: app({
        'kit-mcp': { mode: 'patch', kind: 'fix', reason: 'r', since: '1.0.0' },
        'kit-ai': { mode: 'eject', reason: 'r' },
        'kit-core/src/x.ts': { mode: 'copy-out', to: 'apps/web/src/x.ts' },
      }),
    })
    expect(tiers.owned).toEqual([
      { id: 'kit-ai', mode: 'eject' },
      { id: 'kit-mcp', mode: 'patch' },
    ])
    expect(tiers.collected).toEqual(['kit-ai', 'kit-mcp'])
    expect(tiers.sealed).toEqual(['kit-cli', 'kit-core'])
  })

  it('the variable adds sealed packages for one run: a list, or all', () => {
    const manifest = app({ 'kit-mcp': { mode: 'patch' } })
    const listed = testTiers(root, { env: { [SEALED_TESTS_ENV]: ' kit-core, kit-mcp ' }, manifest })
    expect(listed.forced).toEqual(['kit-core'])
    expect(listed.collected).toEqual(['kit-core', 'kit-mcp'])
    expect(listed.skipped).toEqual(['kit-ai', 'kit-cli'])
    const all = testTiers(root, { env: { [SEALED_TESTS_ENV]: 'all' }, manifest })
    expect(all.collected).toEqual(PACKAGES)
    expect(all.sealed).toEqual(['kit-ai', 'kit-cli', 'kit-core'])
    expect(sealedOverride('', PACKAGES)).toEqual([])
    expect(() => sealedOverride('kit-aj', PACKAGES)).toThrow(/no package kit-aj/)
  })

  it('a checkout with no manifest reads as an app that owns nothing', () => {
    expect(testTiers(root, { env: {} }).repository).toBe('app')
    expect(testTiers(root, { env: {} }).collected).toEqual([])
  })
})

describe('a malformed ownership record', () => {
  it('names every problem, and testTiers refuses rather than guess', () => {
    const problems = ownershipProblems(
      {
        'kit-ai': { mode: 'fork' },
        'kit-zz': { mode: 'patch' },
        'kit-core/src/x.ts': { mode: 'eject' },
        'kit-mcp': { mode: 'copy-out' },
        'kit-cli': 'patch',
        'Kit-ai': { mode: 'patch' },
        'kit-core/src/y.ts': { mode: 'copy-out' },
        'kit-core/src/z.ts': { mode: 'copy-out', to: 'a', kind: 'bug', reason: 3 },
      },
      PACKAGES
    )
    expect(problems).toEqual([
      expect.stringMatching(/kit-ai"\]\.mode: one of copy-out, patch, eject, got "fork"/),
      expect.stringMatching(/kit-zz"\]: there is no package kit-zz/),
      expect.stringMatching(/kit-core\/src\/x.ts"\]: eject takes a whole package/),
      expect.stringMatching(/kit-mcp"\]: copy-out names one file/),
      expect.stringMatching(/kit-mcp"\]\.to: copy-out records where/),
      expect.stringMatching(/kit-cli"\]: must be an object/),
      expect.stringMatching(/Kit-ai"\]: the key must be a package id/),
      expect.stringMatching(/y.ts"\]\.to: copy-out records where/),
      expect.stringMatching(/z.ts"\]\.kind: fix or change/),
      expect.stringMatching(/z.ts"\]\.reason: must be a string/),
    ])
    expect(ownershipProblems(['kit-ai'], PACKAGES)).toEqual([
      '`ownership` must be an object keyed by package id or package file',
    ])
    expect(ownershipProblems(null, PACKAGES)).toEqual([])
    expect(() => testTiers(root, { env: {}, manifest: app({ 'kit-ai': {} }) })).toThrow(
      /ownership is malformed:\n {2}ownership\["kit-ai"\]\.mode/
    )
  })
})

describe('what it prints', () => {
  it('says what was not collected and names the variable; names the owned packages', () => {
    const tiers = (manifest: unknown, env = {}) => testTiers(root, { env, manifest })
    expect(tiersLine(tiers(KIT))).toBe("package tests: every package's (4), the kit repository")
    expect(tiersLine(tiers(APP))).toBe(
      "package tests: not collected — the 4 sealed packages' tests ran in the kit's release; " +
        "TEST_SEALED_PACKAGES=<id>[,<id>…]|all runs a sealed package's too"
    )
    expect(
      tiersLine(
        tiers(app({ 'kit-mcp': { mode: 'patch' }, 'kit-ai': { mode: 'eject' } }), {
          [SEALED_TESTS_ENV]: 'kit-core',
        })
      )
    ).toBe(
      'package tests: kit-ai (ejected), kit-mcp (patched), kit-core (TEST_SEALED_PACKAGES) ' +
        "collected, over this app; the 1 other sealed packages' are not " +
        "(TEST_SEALED_PACKAGES=<id>[,<id>…]|all runs a sealed package's too)"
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
    const owned = testTiers(root, { env: {}, manifest: app({ 'kit-mcp': { mode: 'patch' } }) })
    expect(packageTestDirs(root, 'api', owned)).toEqual([
      path.join(root, 'packages/kit-mcp/tests/api'),
    ])
    expect(packageTestDirs(root, 'cli', owned)).toEqual([])
  })
})

describe('the written forms', () => {
  const WEB = { config: 'apps/web/tsconfig.json', kinds: ['api', 'ui', 'config'] }
  const CLI = { config: 'apps/cli/tsconfig.json', kinds: ['cli'] }

  it('the kit: one glob per kind and no Biome skip; an app: its owned packages only', () => {
    const kit = testTiers(root, { env: {}, manifest: KIT })
    expect(typecheckIncludes(root, WEB, kit)).toEqual([
      '../../packages/kit-*/tests/api/**/*',
      '../../packages/kit-*/tests/ui/**/*',
      '../../packages/kit-*/tests/config/**/*',
    ])
    expect(biomeSkips(kit)).toEqual([])
    // The variable never reaches a file in git.
    const owned = testTiers(root, {
      env: { [SEALED_TESTS_ENV]: 'all' },
      manifest: app({ 'kit-ai': { mode: 'patch' } }),
    })
    expect(typecheckIncludes(root, WEB, owned)).toEqual([
      '../../packages/kit-ai/tests/api/**/*',
      '../../packages/kit-ai/tests/config/**/*',
    ])
    expect(typecheckIncludes(root, CLI, owned)).toEqual([])
    expect(biomeSkips(owned)).toEqual([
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
    const tiers = testTiers(root, { env: {}, manifest: app({ 'kit-mcp': { mode: 'eject' } }) })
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
  "include": [
    "src/**/*",
    "tests/**/*",
    "worker-configuration.d.ts",
    "../../packages/kit-mcp/tests/api/**/*"
  ],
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

  it('Biome, given the app’s form, skips the sealed packages and lints an owned one', () => {
    const repo = path.resolve(import.meta.dirname, '../../../..')
    copyFileSync(path.join(repo, 'biome.json'), path.join(root, 'biome.json'))
    spawnSync('git', ['init', '-q'], { cwd: root })
    const tiers = testTiers(root, { env: {}, manifest: app({ 'kit-mcp': { mode: 'eject' } }) })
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
    expect([...files].sort()).toEqual(['apps/web/src/a.ts', 'packages/kit-mcp/src/c.ts'])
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
