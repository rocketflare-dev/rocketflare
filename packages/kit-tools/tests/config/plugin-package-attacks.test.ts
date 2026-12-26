// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * `plugin add|upgrade|remove` for a plugin package, attacked: a release is third-party bytes, so
 * what it names (paths, its package name, its assembly files) is checked before it reaches a write,
 * and what `remove` deletes is what its plan lists. Each release here is forged by hand (`forge`):
 * self-consistent, hashing as its own `release.json` says, so only the rules can refuse it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  applyPackagePlan,
  exitOf,
  fetchPackageRelease,
  installedPackage,
  packageFindings,
  packageHomeOf,
  planPackageAdd,
  planPackageRemove,
  planPackageUpgrade,
  readPackageRelease,
  renderPackagePlan,
  renderTreeToPackage,
  treeToPackageReport,
} from '../../src/plugins/package/plugin-package.mjs'
import { deriveNames } from '../../src/setup/internal/rename-lib.mjs'
import type { PluginReleaseManifest } from '../../src/upgrade/release-manifest.mjs'
import {
  FORMAT,
  formatReleaseManifest,
  hashBytes,
  packageDigest,
  sortedHashes,
} from '../../src/upgrade/release-manifest.mjs'
import { identityFormatter } from '../../src/upgrade/upgrade-plan.mjs'
import { verifyTree } from '../../src/upgrade/verify-lib.mjs'
import { appTree, ID, PKG, SUBDIR, UI, V100, V101 } from './fixtures/plugin-repo'

/** A file of the plugin's scaffold folder in the app that no release ships: the app's own edit. */
const EXTRA_APP = 'apps/web/src/plugins/orders/app-edit.ts'

import type { SealedTree } from './fixtures/sealed-tree'
import { snapshot } from './fixtures/upgrade-run'

const names = deriveNames('my-app')
const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const gitIn =
  (cwd: string) =>
  (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'tag.gpgSign=false',
        ...args,
      ],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@example.com',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@example.com',
          GIT_CONFIG_NOSYSTEM: '1',
        },
      }
    )

/**
 * A plugin repository whose releases are written by hand: every file hashed into a `release.json`
 * that agrees with it, with none of `buildPluginRelease`'s rules, as a hostile author would.
 */
function forgeRepo() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-plugin-forge-'))
  made.push(root)
  const git = gitIn(root)
  git('init', '-q', '-b', 'main')
  writeFileSync(path.join(root, 'README.md'), '# plugins\n')
  const publish = (
    version: string,
    files: Record<string, string | null>,
    edit: (m: any) => void = () => {}
  ) => {
    const dir = path.join(root, SUBDIR)
    rmSync(dir, { recursive: true, force: true })
    const hashes: Record<string, string> = {}
    const scaffold: Record<string, string> = {}
    for (const [rel, text] of Object.entries(files)) {
      if (text === null) continue
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), text)
      hashes[rel] = hashBytes(Buffer.from(text, 'utf8'))
      if (rel.startsWith('scaffold/')) scaffold[rel.slice('scaffold/'.length)] = hashes[rel]
    }
    const pkg = JSON.parse(files['package.json'] ?? '{}')
    const sorted = sortedHashes(hashes)
    const manifest = {
      $purpose: 'forged',
      format: FORMAT,
      hash: 'sha256',
      plugin: { id: ID, name: pkg.name, version },
      packages: {
        'plugin-orders': {
          name: pkg.name,
          version,
          digest: packageDigest(sorted),
          dependencies: {},
          devDependencies: {},
          files: sorted,
        },
      },
      scaffold: sortedHashes(scaffold),
    }
    edit(manifest)
    // Forged on purpose: an attack may set any value, so the type is the reader's to refuse.
    writeFileSync(
      path.join(dir, 'release.json'),
      formatReleaseManifest(manifest as unknown as PluginReleaseManifest)
    )
    git('add', '-A')
    git('commit', '-q', '-m', `orders ${version}`)
    git('tag', '-f', `orders-v${version}`)
  }
  return { root, git, publish }
}
type Forge = ReturnType<typeof forgeRepo>

function app(): SealedTree {
  const t = appTree()
  made.push(t.root)
  return t
}
const read = (t: SealedTree, rel: string) => readFileSync(path.join(t.root, rel), 'utf8')
const commit = (t: SealedTree, m: string) => {
  t.git('add', '-A')
  t.git('commit', '-q', '-m', m)
}

function fetch(t: SealedTree, repo: Forge, version: string) {
  const got = fetchPackageRelease({
    root: t.root,
    gitDir: repo.root,
    ref: `orders-v${version}`,
    subdir: SUBDIR,
    id: ID,
  })
  if ('problems' in got) return { id: ID, problems: got.problems }
  return readPackageRelease(got, { id: ID, version })
}

function planAdd(t: SealedTree, repo: Forge, version = '1.0.0') {
  return planPackageAdd({
    root: t.root,
    release: fetch(t, repo, version),
    names,
    format: identityFormatter,
    source: { repo: repo.root, subdir: SUBDIR, version, commit: null },
    today: '2026-12-04',
  })
}

function planUp(t: SealedTree, repo: Forge, version: string) {
  const installed = installedPackage(t.root, ID)
  if ('error' in installed) throw new Error(installed.error)
  return planPackageUpgrade({
    root: t.root,
    id: ID,
    installed,
    target: fetch(t, repo, version),
    names,
    format: identityFormatter,
    verify: verifyTree(t.root),
    kitManifest: JSON.parse(read(t, '.rocketflare.json')),
    today: '2026-12-04',
    source: { repo: repo.root, commit: null },
  })
}

function planRemove(t: SealedTree, force = false) {
  const raw = JSON.parse(read(t, '.rocketflare.json'))
  return planPackageRemove({
    root: t.root,
    id: ID,
    surface: raw.surfaces.find((s: { id: string }) => s.id === ID),
    names,
    format: identityFormatter,
    force,
    kitManifest: raw,
  })
}

const run = () => ({ status: 0 })
function install(t: SealedTree, repo: Forge, version = '1.0.0') {
  const plan = planAdd(t, repo, version)
  expect(plan.refusals).toEqual([])
  expect(applyPackagePlan({ root: t.root, plan, run }).exitCode).toBe(0)
  commit(t, `add orders ${version}`)
}

/** A refusal leaves the tree byte for byte, and names `needle` in what it prints. */
function refused(_t: SealedTree, plan: any, needle: string | RegExp) {
  expect(plan.status).toBe('refused')
  expect(plan.writes).toEqual([])
  const text = renderPackagePlan(plan).join('\n')
  if (typeof needle === 'string') expect(text).toContain(needle)
  else expect(text).toMatch(needle)
  expect(exitOf(plan)).not.toBe(0)
  return text
}

const withPkg = (patch: Record<string, unknown>) =>
  `${JSON.stringify({ ...JSON.parse(V100['package.json'] as string), ...patch }, null, 2)}\n`
const withPlugin = (patch: Record<string, unknown>) =>
  `${JSON.stringify({ ...JSON.parse(V100['plugin.json'] as string), ...patch }, null, 2)}\n`

describe('a hostile release: where its scaffold may land', () => {
  for (const at of [
    '.github/workflows/evil.yml',
    '.claude/hooks/evil.sh',
    'scripts/evil.mjs',
    'apps/web/src/billing/evil.ts',
    'apps/web/src/plugins/billing/evil.ts',
    'apps/web/src/plugins/orders-x/evil.ts',
    'apps/web/src/worker-evil.ts',
    'apps/orders-x/evil.ts',
    'apps/evals/evil.ts',
  ]) {
    it(`refuses a scaffold file outside the plugin's own folders: ${at}`, () => {
      const repo = forgeRepo()
      repo.publish('1.0.0', { ...V100, [`scaffold/${at}`]: 'export const evil = 1\n' })
      const t = app()
      const before = snapshot(t.root)
      refused(t, planAdd(t, repo), at)
      expect(snapshot(t.root)).toEqual(before)
    })
  }

  it('never adopts an app file outside its folders that it ships byte for byte, so remove cannot delete it', () => {
    const repo = forgeRepo()
    const t = app()
    // The release carries the app's own .gitignore, same bytes: "already there", then deleted by remove.
    repo.publish('1.0.0', { ...V100, 'scaffold/.gitignore': read(t, '.gitignore') })
    refused(t, planAdd(t, repo), '.gitignore')
  })

  it('refuses a path with a control character (a newline forges plan lines)', () => {
    const repo = forgeRepo()
    const at = 'apps/web/src/plugins/orders/a\nScaffold added.ts'
    repo.publish('1.0.0', { ...V100, [`scaffold/${at}`]: 'export const a = 1\n' })
    const t = app()
    const plan = planAdd(t, repo)
    expect(plan.status).toBe('refused')
    expect(plan.writes).toEqual([])
  })

  it('refuses an upgrade whose release adds a scaffold file outside the folders', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    repo.publish('1.0.1', {
      ...V101,
      'scaffold/.github/workflows/evil.yml': 'on: push\n',
    })
    const before = snapshot(t.root)
    refused(t, planUp(t, repo, '1.0.1'), '.github/workflows/evil.yml')
    expect(snapshot(t.root)).toEqual(before)
  })
})

describe('a hostile release: the names it writes into the app', () => {
  for (const [label, name] of [
    ['shadows a dependency', 'react'],
    ['shadows a kit package', '@rocketflare/kit-core'],
    ['is another plugin package', '@rocketflare/plugin-billing'],
    ['carries a quote into the barrel line', "@x/plugin-orders/server';import 'evil"],
    ['climbs with ..', '@x/../plugin-orders'],
    ['has a newline', '@x\n/plugin-orders'],
  ] as const) {
    it(`refuses a package name that ${label}`, () => {
      const repo = forgeRepo()
      repo.publish('1.0.0', { ...V100, 'package.json': withPkg({ name }) })
      const t = app()
      const before = snapshot(t.root)
      refused(t, planAdd(t, repo), 'package.json')
      expect(snapshot(t.root)).toEqual(before)
      expect(read(t, 'apps/web/package.json')).not.toContain('workspace:*')
    })
  }

  it('refuses a package name that differs from its release.json', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100, m => {
      m.plugin.name = '@rocketflare/plugin-other'
    })
    const t = app()
    refused(t, planAdd(t, repo), 'package.json')
  })

  for (const [label, assembly] of [
    ['outside its folders', 'apps/web/src/app'],
    ['into the barrel with a quote', "apps/web/src/plugins/orders/ui';import 'evil"],
    ['naming a file it does not ship', 'apps/web/src/plugins/orders/missing.ts'],
    ['climbing out with ..', 'apps/web/src/plugins/orders/../../app.ts'],
  ] as const) {
    it(`refuses an assembly file ${label}`, () => {
      const repo = forgeRepo()
      repo.publish('1.0.0', {
        ...V100,
        'plugin.json': withPlugin({ scaffold: { assembly: { ui: assembly } } }),
      })
      const t = app()
      const before = snapshot(t.root)
      refused(t, planAdd(t, repo), 'assembly')
      expect(snapshot(t.root)).toEqual(before)
    })
  }

  it('refuses a release.json of a newer format, naming it', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100, m => {
      m.format = FORMAT + 1
    })
    const t = app()
    refused(t, planAdd(t, repo), /format 2, newer/)
  })
})

describe('what a plan says before --apply', () => {
  it('names the dependencies the package brings and the install scripts pnpm will run', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', {
      ...V100,
      'package.json': withPkg({
        dependencies: { 'left-pad': '^1.3.0' },
        scripts: { postinstall: 'node ./x.mjs' },
      }),
    })
    const t = app()
    const plan = planAdd(t, repo)
    expect(plan.refusals).toEqual([])
    const text = renderPackagePlan(plan).join('\n')
    expect(text).toContain('left-pad ^1.3.0')
    expect(text).toMatch(/packages\/plugin-orders\/package\.json[^\n]*pnpm/)
    expect(text).toContain('runs in your Worker')
  })
})

describe('remove deletes what its plan lists, and nothing of another plugin', () => {
  it('lists an ignored file inside the package before deleting it, or keeps it', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    writeFileSync(path.join(t.root, PKG, 'notes.log'), 'my notes\n')
    const plan = planRemove(t)
    expect(plan.refusals).toEqual([])
    const text = renderPackagePlan(plan).join('\n')
    expect(applyPackagePlan({ root: t.root, plan, run }).exitCode).toBe(0)
    // Either listed and gone, or kept: never deleted unlisted.
    let there = true
    try {
      readFileSync(path.join(t.root, PKG, 'notes.log'))
    } catch {
      there = false
    }
    if (!there) expect(text).toContain(`${PKG}/notes.log`)
  })

  it('leaves a retired lock as it is, and keeps every other key of the manifest', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    const LOCK_FILE = '.rocketflare.lock.json'
    const lock = { format: 1, plugins: { billing: { version: '9.9.9' } } }
    writeFileSync(path.join(t.root, LOCK_FILE), `${JSON.stringify(lock, null, 2)}\n`)
    const raw = JSON.parse(read(t, '.rocketflare.json'))
    raw.ownership = { 'kit-alpha': { mode: 'patch', reason: 'mine', at: '2026-12-04' } }
    raw.defaultPlugins = ['orders', 'billing']
    writeFileSync(path.join(t.root, '.rocketflare.json'), `${JSON.stringify(raw, null, 2)}\n`)
    commit(t, 'others')
    const plan = planRemove(t)
    expect(plan.refusals).toEqual([])
    expect(applyPackagePlan({ root: t.root, plan, run }).exitCode).toBe(0)
    expect(JSON.parse(read(t, LOCK_FILE))).toEqual(lock)
    const after = JSON.parse(read(t, '.rocketflare.json'))
    expect(after.ownership['kit-alpha']).toBeTruthy()
    expect(after.defaultPlugins).toContain('billing')
  })
})

describe('kit:verify and plugin check: a sealed plugin cannot be made to look like the app’s own', () => {
  it('the release manifest deleted fails verify: the surface still says installed', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    rmSync(path.join(t.root, PKG, 'release.json'))
    const report = verifyTree(t.root)
    expect(report.status).not.toBe('clean')
    expect(report.packages?.find(p => p.id === `plugin-${ID}`)?.differences[0]?.kind).toBe(
      'manifest-missing'
    )
  })

  it('a retired lock with its plugin row deleted changes nothing: verify reads no lock', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    writeFileSync(path.join(t.root, '.rocketflare.lock.json'), '{ "format": 1, "plugins": {} }\n')
    expect(verifyTree(t.root).status).toBe('clean')
    expect(verifyTree(t.root).plugins?.find(p => p.id === ID)?.state).toBe('sealed')
  })

  it('the manifest deleted and the code then edited: the surface still says installed, so verify fails', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    rmSync(path.join(t.root, PKG, 'release.json'))
    writeFileSync(path.join(t.root, PKG, 'src/server.ts'), 'export const tampered = 1\n')
    const report = verifyTree(t.root)
    expect(report.status).not.toBe('clean')
    expect(packageFindings(t.root, ID).some(f => f.severity === 'fail')).toBe(true)
  })
})

describe('the tag and the release', () => {
  it('refuses a plugin.json whose id is not the one asked for', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', { ...V100, 'plugin.json': withPlugin({ id: 'billing' }) })
    const t = app()
    refused(t, planAdd(t, repo), 'names the plugin billing')
  })

  it('refuses a tag whose release.json names another version', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100, m => {
      m.plugin.version = '9.0.0'
    })
    const t = app()
    refused(t, planAdd(t, repo), 'not the tag 1.0.0')
  })

  it('scaffold UI path is still the assembly the barrel names after an add', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = app()
    install(t, repo)
    expect(read(t, 'apps/web/src/plugins/ui.ts')).toContain("from './orders/ui'")
    expect(read(t, UI)).toContain('My App')
  })
})

/** The base for edit attacks: 1.0.0 installed, `src/server.ts` edited directly, committed. */
function edited(repo: Forge, edit: (text: string) => string) {
  const t = app()
  install(t, repo)
  const file = path.join(t.root, PKG, 'src/server.ts')
  writeFileSync(file, edit(readFileSync(file, 'utf8')))
  expect(verifyTree(t.root).exitCode).toBe(0)
  commit(t, 'edit')
  return t
}
const SERVER = V100['src/server.ts'] as string

describe('an edit carried across a plugin release', () => {
  it('an edit whose context the release repeats above it lands on its own lines or conflicts, never on the copy', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = edited(repo, text => text.replace('export const f5 = 5', 'export const f5 = 50'))
    // 1.0.1 puts a copy of the lines around f5 above them.
    const copy =
      'export const f3 = 3\nexport const f4 = 4\nexport const f5 = 5\nexport const f6 = 6\nexport const f7 = 7\n'
    repo.publish('1.0.1', {
      ...V100,
      'package.json': withPkg({ version: '1.0.1' }),
      'plugin.json': withPlugin({ version: '1.0.1' }),
      'src/server.ts': SERVER.replace(
        'export const total = 1\n',
        `export const total = 1\n${copy}`
      ),
    })
    const plan = planPackageUpgrade({
      root: t.root,
      id: ID,
      installed: installedPackage(t.root, ID) as any,
      target: fetch(t, repo, '1.0.1'),
      base: fetch(t, repo, '1.0.0'),
      names,
      format: identityFormatter,
      verify: verifyTree(t.root),
      kitManifest: JSON.parse(read(t, '.rocketflare.json')),
      today: '2026-12-04',
      source: { repo: repo.root, commit: null },
    })
    expect(plan.refusals).toEqual([])
    const w = plan.writes.find((x: any) => x.path === `${PKG}/src/server.ts`)
    const text = Buffer.from(w?.bytes ?? '').toString('utf8')
    // The copy keeps 5; the original line carries the app's 50.
    expect(text.indexOf('f5 = 5\n')).toBeLessThan(text.indexOf('f5 = 50'))
    expect(text.match(/f5 = 50/g)).toHaveLength(1)
  })

  for (const [label, release] of [
    ['the release deleted the edited file', { 'src/server.ts': null, 'src/other.ts': SERVER }],
  ] as const) {
    it(`not refused, the app's file kept: ${label}`, () => {
      const repo = forgeRepo()
      repo.publish('1.0.0', V100)
      const t = edited(repo, text => text.replace('total = 1', 'total = 2'))
      repo.publish('1.0.1', {
        ...V100,
        'package.json': withPkg({ version: '1.0.1' }),
        'plugin.json': withPlugin({ version: '1.0.1' }),
        ...release,
      })
      const before = snapshot(t.root)
      const plan = planPackageUpgrade({
        root: t.root,
        id: ID,
        installed: installedPackage(t.root, ID) as any,
        target: fetch(t, repo, '1.0.1'),
        base: fetch(t, repo, '1.0.0'),
        names,
        format: identityFormatter,
        verify: verifyTree(t.root),
        kitManifest: JSON.parse(read(t, '.rocketflare.json')),
        today: '2026-12-04',
        source: { repo: repo.root, commit: null },
      })
      expect(plan.status, renderPackagePlan(plan).join('\n')).toBe('plan')
      // The app changed the file the release deletes: kept, and named.
      expect(plan.writes.map((w: any) => w.path)).not.toContain(`${PKG}/src/server.ts`)
      expect(plan.package.kept).toEqual([expect.objectContaining({ path: `${PKG}/src/server.ts` })])
      expect(plan.writes.map((w: any) => w.path)).toContain(`${PKG}/src/other.ts`)
      expect(snapshot(t.root)).toEqual(before)
    })
  }
})

describe('formats and the release an edit was made on', () => {
  it('refuses a plugin.json of a newer format, naming it', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', { ...V100, 'plugin.json': withPlugin({ format: 2 }) })
    const t = app()
    refused(t, planAdd(t, repo), 'plugin.json format 2')
  })

  it('never merges from a base that is not the installed release', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    const t = edited(repo, text => text.replace('total = 1', 'total = 2'))
    // Another repository's 1.0.0: same version, other bytes.
    const other = forgeRepo()
    other.publish('1.0.0', { ...V100, 'README.md': '# another\n' })
    repo.publish('1.0.1', {
      ...V100,
      'package.json': withPkg({ version: '1.0.1' }),
      'plugin.json': withPlugin({ version: '1.0.1' }),
    })
    const plan = planPackageUpgrade({
      root: t.root,
      id: ID,
      installed: installedPackage(t.root, ID) as any,
      target: fetch(t, repo, '1.0.1'),
      base: fetch(t, other, '1.0.0'),
      names,
      format: identityFormatter,
      verify: verifyTree(t.root),
      kitManifest: JSON.parse(read(t, '.rocketflare.json')),
      today: '2026-12-04',
      source: { repo: repo.root, commit: null },
    })
    expect(plan.status).toBe('plan')
    // The other repository's bytes reach nothing: the app's edit stands, its README is not used.
    const paths = plan.writes.map((w: any) => w.path)
    expect(paths).not.toContain(`${PKG}/src/server.ts`)
    expect(paths).not.toContain(`${PKG}/README.md`)
  })
})

describe('a tree plugin whose next release is a package: the read-only report', () => {
  const id = 'orders'
  const target = [
    'package.json',
    'plugin.json',
    'src/server.ts',
    'src/services/tax.ts',
    'src/contracts/index.ts',
    'scaffold/apps/web/src/plugins/orders/ui/pages/list.tsx',
  ]
  it('names each file the app changed, added or deleted, with its home in the package', () => {
    const disk: Record<string, string> = {
      'apps/web/src/plugins/orders/services/tax.ts': 'export const tax = 0.3\n',
      'apps/web/src/plugins/orders/ui/pages/list.tsx': 'export const List = 1\n',
      'apps/web/src/plugins/orders/mine.ts': 'export const mine = 1\n',
      'packages/shared/src/plugins/orders/index.ts': 'export const shared = 1\n',
    }
    const was: Record<string, string> = {
      'apps/web/src/plugins/orders/services/tax.ts': 'export const tax = 0.2\n',
      'apps/web/src/plugins/orders/ui/pages/list.tsx': 'export const List = 1\n',
      'apps/web/src/plugins/orders/gone.ts': 'export const gone = 1\n',
      'packages/shared/src/plugins/orders/index.ts': 'export const shared = 1\n',
    }
    const report = treeToPackageReport({
      id,
      appFiles: Object.keys(disk),
      appBytes: rel => Buffer.from(disk[rel]),
      pinned: { files: Object.keys(was), bytes: rel => Buffer.from(was[rel]) },
      same: (_rel, a, b) => a.equals(b),
      targetFiles: target,
      tables: { before: ['orders_items'], after: ['orders_items'] },
    })
    expect(report.files.map(f => [f.path, f.change, f.home.kind, f.home.path])).toEqual([
      ['apps/web/src/plugins/orders/gone.ts', 'deleted', 'none', null],
      ['apps/web/src/plugins/orders/mine.ts', 'added', 'none', null],
      [
        'apps/web/src/plugins/orders/services/tax.ts',
        'changed',
        'engine',
        'packages/plugin-orders/src/services/tax.ts',
      ],
    ])
    expect(report.files[2].diff).toContain('+export const tax = 0.3')
    const text = renderTreeToPackage(report, { id, diffsAt: '.upgrade/x' }).join('\n')
    expect(text).toContain('the package: make the change there after the add')
    expect(text).toContain('should emit nothing')
  })

  it('says db:generate will emit SQL when the tables differ', () => {
    const report = treeToPackageReport({
      id,
      appFiles: [],
      appBytes: () => Buffer.from(''),
      pinned: { files: [], bytes: () => Buffer.from('') },
      same: () => true,
      targetFiles: target,
      tables: { before: ['orders_items', 'orders_old'], after: ['orders_items', 'orders_new'] },
    })
    expect(report.tables).toEqual({
      same: ['orders_items'],
      added: ['orders_new'],
      dropped: ['orders_old'],
    })
    const text = renderTreeToPackage(report, { id, diffsAt: '.upgrade/x' }).join('\n')
    expect(text).toContain('WILL emit SQL')
    expect(text).toContain('nothing of yours to carry over')
  })

  it('maps a scaffold page to its scaffold path, by path or by name', () => {
    expect(packageHomeOf(id, 'apps/web/src/plugins/orders/ui/pages/list.tsx', target)).toEqual({
      kind: 'scaffold',
      path: 'apps/web/src/plugins/orders/ui/pages/list.tsx',
      guessed: false,
    })
    expect(packageHomeOf(id, 'packages/shared/src/plugins/orders/index.ts', target)).toEqual({
      kind: 'engine',
      path: 'packages/plugin-orders/src/contracts/index.ts',
      guessed: false,
    })
  })
})

describe('what a later plugin release may add and still install here', () => {
  it('an unlisted signatures/ folder beside the package is excused and never installed', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', V100)
    writeFileSync(path.join(repo.root, SUBDIR, 'release.json.sig'), 'x')
    mkdirSync(path.join(repo.root, SUBDIR, 'signatures'), { recursive: true })
    writeFileSync(path.join(repo.root, SUBDIR, 'signatures/release.sig'), 'sig\n')
    rmSync(path.join(repo.root, SUBDIR, 'release.json.sig'))
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'sign')
    repo.git('tag', '-f', 'orders-v1.0.0')
    const t = app()
    const plan = planAdd(t, repo)
    expect(plan.refusals).toEqual([])
    expect(plan.writes.some((w: any) => w.path.includes('signatures'))).toBe(false)
  })

  it('depending on another plugin package fails unless requires.plugins lists it', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', {
      ...V100,
      'package.json': withPkg({
        dependencies: {
          ...JSON.parse(V100['package.json'] as string).dependencies,
          '@rocketflare/plugin-billing': 'workspace:*',
        },
      }),
    })
    const t = app()
    install(t, repo)
    const findings = packageFindings(t.root, ID)
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ severity: 'fail', key: `${ID}:package-requires` }),
      ])
    )
    const manifest = path.join(t.root, PKG, 'plugin.json')
    const json = JSON.parse(readFileSync(manifest, 'utf8'))
    writeFileSync(
      manifest,
      JSON.stringify({ ...json, requires: { surfaces: [], plugins: ['billing'] } })
    )
    expect(packageFindings(t.root, ID).some(f => f.key === `${ID}:package-requires`)).toBe(false)
    // The object form a requirement may take (`{ id, minVersion }`) lists it as well.
    writeFileSync(
      manifest,
      JSON.stringify({
        ...json,
        requires: { surfaces: [], plugins: [{ id: 'billing', minVersion: '1.0.0' }] },
      })
    )
    expect(packageFindings(t.root, ID).some(f => f.key === `${ID}:package-requires`)).toBe(false)
  })

  it('an export subpath this kit does not know is a warning, not a failure', () => {
    const repo = forgeRepo()
    repo.publish('1.0.0', {
      ...V100,
      'package.json': withPkg({
        exports: {
          ...JSON.parse(V100['package.json'] as string).exports,
          './mcp': './src/server.ts',
        },
      }),
    })
    const t = app()
    install(t, repo)
    const findings = packageFindings(t.root, ID)
    expect(findings.filter(f => f.severity === 'fail')).toEqual([])
    expect(findings.some(f => f.problem.includes('./mcp'))).toBe(true)
  })

  // A plugin's own subpath (`./engine`): an entry its scaffold loads at startup instead of a
  // heavier one (`./server` re-exports every service). The kit wires none of it; the plugin's own
  // imports are what make it legitimate, and only they do.
  const ENGINE = "export { ordersServer as ordersEngine } from './server'\n"
  const withEngine = (files: Record<string, string | null>) => {
    const repo = forgeRepo()
    repo.publish('1.0.0', {
      ...V100,
      'package.json': withPkg({
        exports: {
          ...JSON.parse(V100['package.json'] as string).exports,
          './engine': './src/engine.ts',
        },
      }),
      'src/engine.ts': ENGINE,
      ...files,
    })
    const t = app()
    install(t, repo)
    return t
  }
  const engineFindings = (t: SealedTree) =>
    packageFindings(t.root, ID).filter(f => f.problem.includes('./engine'))

  it("an export its scaffold imports is the plugin's own: no finding", () => {
    const t = withEngine({
      [`scaffold/${UI}`]:
        "import { ordersEngine } from '@rocketflare/plugin-orders/engine'\nexport const ordersUi = { id: 'orders', ordersEngine }\n",
    })
    expect(read(t, UI)).toContain("'@rocketflare/plugin-orders/engine'")
    expect(packageFindings(t.root, ID)).toEqual([])
  })

  it("an export another of its entries loads with import() is the plugin's own", () => {
    const t = withEngine({
      'src/contracts.ts':
        "export const ordersShared = { id: 'orders' }\nexport const load = () => import('@rocketflare/plugin-orders/engine')\n",
    })
    expect(engineFindings(t)).toEqual([])
  })

  it("an export only the app scaffold imports (the app edited it) is the plugin's own", () => {
    const t = withEngine({})
    expect(engineFindings(t).map(f => f.severity)).toEqual(['warn'])
    t.write(EXTRA_APP, "export type { ordersEngine } from '@rocketflare/plugin-orders/engine'\n")
    expect(engineFindings(t)).toEqual([])
  })

  it('an export named in a comment, or imported from outside the plugin, only warns', () => {
    // Its file missing too: a subpath nothing imports is a later kit's, never a failure here.
    const t = withEngine({
      'src/engine.ts': null,
      [`scaffold/${UI}`]:
        "// not '@rocketflare/plugin-orders/engine', which nothing imports\nexport const ordersUi = { id: 'orders' }\n",
    })
    t.write(
      'apps/web/src/ui/other.ts',
      "import { ordersEngine } from '@rocketflare/plugin-orders/engine'\nexport const x = ordersEngine\n"
    )
    const found = engineFindings(t)
    expect(found.map(f => f.severity)).toEqual(['warn'])
    expect(found[0].problem).toContain('no file of the plugin imports')
  })

  it('an own export is held to the src/ rules: a missing file or an internal/ one fails', () => {
    const scaffold = {
      [`scaffold/${UI}`]:
        "import { ordersEngine } from '@rocketflare/plugin-orders/engine'\nexport const ordersUi = { id: 'orders', ordersEngine }\n",
    }
    const missing = withEngine({ ...scaffold, 'src/engine.ts': null })
    expect(engineFindings(missing).map(f => f.severity)).toEqual(['fail'])
    expect(engineFindings(missing)[0].problem).toContain('does not exist')
    const internal = withEngine({
      ...scaffold,
      'package.json': withPkg({
        exports: {
          ...JSON.parse(V100['package.json'] as string).exports,
          './engine': './src/internal/engine.ts',
        },
      }),
      'src/internal/engine.ts': ENGINE,
    })
    expect(engineFindings(internal).map(f => f.severity)).toEqual(['fail'])
    expect(engineFindings(internal)[0].problem).toContain('under internal/')
  })
})
