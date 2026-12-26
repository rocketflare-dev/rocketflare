// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/**
/**
 * `pnpm kit:verify` (`packages/kit-tools/bin/verify.mjs`, `src/upgrade/verify-lib.mjs`): a copy's
 * sealed packages against the release manifest. Each failure mode gets a case over a small tree
 * shaped like a copy (`fixtures/sealed-tree.ts`): a hand edit, a new file, a deleted file, a
 * package folder removed, CRLF line endings, a dependency version moved, the manifest missing, of
 * a newer format or of another release than `.rocketflare.json` names, a retired lock left in the
 * copy; then the retired ownership keys (ignored), the kit repository's own mode and the command
 * itself. Every file of this checkout is `apps/web/tests/kit-only/kit-tools/verify.test.ts`. The `config` project: no database, no network.
 */
import { spawn } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEGACY_LOCK_FILE as LOCK_FILE } from '../../src/upgrade/legacy-lock.mjs'
import { KIT_MANIFEST, RELEASE_MANIFEST } from '../../src/upgrade/release-manifest.mjs'
import { EXIT, renderReport, type VerifyReport, verifyTree } from '../../src/upgrade/verify-lib.mjs'
import { installPlugin } from './fixtures/plugin-package'
import { LOCKFILE, sealedTree } from './fixtures/sealed-tree'

const BIN = path.resolve(import.meta.dirname, '../../bin/verify.mjs')
const ALPHA = 'packages/kit-alpha/src/alpha.ts'
const differences = (report: VerifyReport) =>
  (report.packages ?? []).flatMap(p => p.differences.map(d => `${d.kind} ${d.path}`))

describe('kit:verify on a copy as born', () => {
  it('is clean with no lock, and says so with what it checked', () => {
    const t = sealedTree()
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.mode).toBe('app')
    expect(report.checked).toEqual({ packages: 2, files: 7 })
    expect(report.notes).toEqual([])
    // Kept for readers of the report's format: nothing is held, and no lock hashes the manifest.
    expect(report.held).toEqual([])
    expect(report.manifest).toBeNull()
    expect(renderReport(report)).toMatch(
      /^kit:verify: clean, every kit package is release 1\.0\.0 \(7 files in 2 packages, listed by git, \d+ ms\)\.$/
    )
  })

  it('gives the same answer without git, by walking the folders', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    const git = verifyTree(t.root, { lister: 'git' })
    const walk = verifyTree(t.root, { lister: 'walk' })
    expect(walk.lister).toBe('walk')
    expect(differences(walk)).toEqual(differences(git))
  })
})

describe('an edited package file', () => {
  it('is reported, not a failure: the file, its package, the merge on upgrade and the test command', () => {
    const t = sealedTree()
    const text = readFileSync(path.join(t.root, ALPHA), 'utf8')
    t.write(ALPHA, text.replace("'a'", "'A'"))
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    expect(report.exitCode).toBe(EXIT.clean)
    expect(differences(report)).toEqual([`edited ${ALPHA}`])
    const text2 = renderReport(report)
    expect(text2).toContain('kit:verify: 1 difference in 1 package from release 1.0.0')
    expect(text2).toContain(`kit-alpha\n  edited    ${ALPHA}`)
    expect(text2).toContain('`pnpm kit:upgrade` merges each edited file')
    expect(text2).toContain('`pnpm test --kit kit-alpha` runs those of each package it edits')
    expect(text2).toContain('docs/CONCEPTS.md §13')
    expect(text2).not.toContain('sealed')
  })

  it('with conflict markers, never says that nothing fails', () => {
    const t = sealedTree()
    const text = readFileSync(path.join(t.root, ALPHA), 'utf8')
    t.write(ALPHA, `<<<<<<< this app\nx\n=======\ny\n>>>>>>> release 1.0.1\n${text}`)
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.differences)
    const out = renderReport(report)
    expect(out).toContain('still holds the conflict markers')
    expect(out).not.toContain('nothing fails on them')
    expect(out).toContain('Besides the conflict markers above, which fail the run')
  })

  it('names no package whose tests the gate runs when the only edit is Markdown', () => {
    const t = sealedTree()
    t.write('packages/kit-alpha/README.md', '# kit-alpha, as this app reads it\n')
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['edited packages/kit-alpha/README.md'])
    expect(renderReport(report)).not.toContain('runs the tests of each package')
  })

  it('exits 1 on the same edit under --strict', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    const report = verifyTree(t.root, { strict: true })
    expect(report).toMatchObject({
      status: 'differences',
      strict: true,
      exitCode: EXIT.differences,
    })
  })

  it('reads no lock: a held record in a retired lock is an edit like any other', () => {
    const t = sealedTree()
    t.write(ALPHA, 'edited\n')
    const lock = {
      format: 1,
      held: { [ALPHA]: { base: '0.9.0', reason: 'the app’s rule stands' } },
    }
    t.write(LOCK_FILE, `${JSON.stringify(lock, null, 2)}\n`)
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual([`edited ${ALPHA}`])
    expect(report.held).toEqual([])
    expect(renderReport(report)).not.toContain('held')
  })

  it('reports an untracked file added to a package, and a deleted one', () => {
    const t = sealedTree()
    t.write('packages/kit-alpha/src/extra.ts', 'export {}\n')
    rmSync(path.join(t.root, 'packages/kit-alpha/README.md'))
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    expect(differences(report)).toEqual([
      'removed packages/kit-alpha/README.md',
      'added packages/kit-alpha/src/extra.ts',
    ])
    const text = renderReport(report)
    expect(text).toContain('removed   packages/kit-alpha/README.md')
    expect(text).toContain('added     packages/kit-alpha/src/extra.ts')
  })

  it('reports a file git ignores inside a package (it could shadow a module), not build output', () => {
    // `alpha.ts` beside a shipped `alpha.tsx` would be resolved first; an ignore rule hides it from
    // `git status`, not from the checks.
    const t = sealedTree()
    t.write('.gitignore', 'node_modules/\n**/dist/\n*.log\npackages/kit-alpha/src/shadow/\n')
    t.git('add', '.gitignore')
    t.git('commit', '-qm', 'ignore')
    t.write('packages/kit-alpha/src/shadow/alpha.ts', 'export const alpha = 1\n')
    t.write('packages/kit-alpha/dist/index.js', 'built\n')
    t.write('packages/kit-alpha/node_modules/x/index.js', 'dep\n')
    t.write('packages/kit-alpha/debug.log', 'log\n')
    expect(differences(verifyTree(t.root))).toEqual([
      'added packages/kit-alpha/src/shadow/alpha.ts',
    ])
  })

  it('reports a package folder removed entirely as one difference', () => {
    const t = sealedTree()
    rmSync(path.join(t.root, 'packages/kit-alpha'), { recursive: true })
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual(['package-missing packages/kit-alpha'])
    expect(renderReport(report)).toContain('removed   packages/kit-alpha')
  })

  it('forgets the kit’s own plugin package once the app removed its plugin, and only then', () => {
    const files = {
      'packages/plugin-demo/package.json': '{ "name": "@rocketflare/plugin-demo" }\n',
      'packages/plugin-demo/plugin.json': '{ "id": "demo" }\n',
    }
    const t = sealedTree({ files })
    expect(verifyTree(t.root).status).toBe('clean')
    rmSync(path.join(t.root, 'packages/plugin-demo'), { recursive: true })
    // No surface names `demo`: the app removed the example, so there is nothing to check.
    const gone = verifyTree(t.root)
    expect(differences(gone)).toEqual([])
    expect(gone.notes.join('\n')).toContain('plugin-demo is not checked')
    // While a surface still names it, the package is missing.
    const manifest = JSON.parse(readFileSync(path.join(t.root, '.rocketflare.json'), 'utf8'))
    manifest.surfaces = [{ id: 'demo', kind: 'plugin' }]
    t.write('.rocketflare.json', `${JSON.stringify(manifest, null, 2)}\n`)
    expect(differences(verifyTree(t.root))).toEqual(['package-missing packages/plugin-demo'])
  })

  it('reports a packages/kit-* folder the release does not have', () => {
    const t = sealedTree()
    t.write('packages/kit-mine/index.ts', 'export {}\n')
    expect(differences(verifyTree(t.root))).toEqual(['unknown-package packages/kit-mine'])
  })

  it('refuses a checkout whose line endings git rewrote, with the advice to check out again', () => {
    const t = sealedTree()
    const text = readFileSync(path.join(t.root, ALPHA), 'utf8')
    t.write(ALPHA, text.replaceAll('\n', '\r\n'))
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.cannotVerify)
    expect(differences(report)).toEqual([`line-endings ${ALPHA}`])
    expect(renderReport(report)).toContain('git config core.autocrlf false')
  })
})

describe('the manifest and the lock', () => {
  it('cannot verify without a manifest: exit 2, saying why', () => {
    const t = sealedTree()
    rmSync(path.join(t.root, RELEASE_MANIFEST))
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.cannotVerify)
    expect(renderReport(report)).toContain(`${RELEASE_MANIFEST} is missing`)
  })

  it('cannot verify against a manifest of a newer format', () => {
    const t = sealedTree()
    const file = path.join(t.root, RELEASE_MANIFEST)
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), format: 2 }))
    expect(verifyTree(t.root).exitCode).toBe(EXIT.cannotVerify)
  })

  it('cannot verify a manifest of another release than .rocketflare.json names, either way', () => {
    const t = sealedTree()
    const file = path.join(t.root, RELEASE_MANIFEST)
    const original = readFileSync(file, 'utf8')
    const manifest = JSON.parse(original)
    manifest.kit.version = '1.1.0'
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    const report = verifyTree(t.root)
    expect(report).toMatchObject({ status: 'cannot-verify', exitCode: EXIT.cannotVerify })
    const text = renderReport(report)
    expect(text).toContain(
      `${RELEASE_MANIFEST} is release 1.1.0, and ${KIT_MANIFEST} says this app is on 1.0.0`
    )
    expect(text).toContain(`git checkout -- ${RELEASE_MANIFEST} ${KIT_MANIFEST}`)
    writeFileSync(file, original)
    expect(verifyTree(t.root).status).toBe('clean')
    const kit = JSON.parse(readFileSync(path.join(t.root, KIT_MANIFEST), 'utf8'))
    kit.kit.version = '0.9.0'
    t.write(KIT_MANIFEST, `${JSON.stringify(kit, null, 2)}\n`)
    expect(verifyTree(t.root).exitCode).toBe(EXIT.cannotVerify)
  })

  it('holds the kit repository to no recorded version: its gate holds the manifest to the tree', () => {
    const t = sealedTree({ app: null })
    const kit = JSON.parse(readFileSync(path.join(t.root, KIT_MANIFEST), 'utf8'))
    kit.kit.version = '0.9.0'
    t.write(KIT_MANIFEST, `${JSON.stringify(kit, null, 2)}\n`)
    expect(verifyTree(t.root).status).toBe('clean')
  })

  it('notes a retired lock left in a copy, and checks the packages as without one', () => {
    const t = sealedTree()
    t.write(LOCK_FILE, '{ "format": 1 }\n')
    const report = verifyTree(t.root)
    expect(report.status).toBe('clean')
    expect(report.notes).toEqual([`${LOCK_FILE} is retired: \`kit:upgrade\` deletes it`])
    expect(renderReport(report)).toContain(`note: ${LOCK_FILE} is retired`)
  })
})

describe('dependencies (check 2)', () => {
  const moved = LOCKFILE.replace('version: 4.13.16', 'version: 4.14.0')

  it('reports a version pnpm-lock.yaml resolves differently from the release', () => {
    const t = sealedTree()
    t.write('pnpm-lock.yaml', moved)
    const report = verifyTree(t.root, { strict: true })
    // Drift is a line in the report, never a difference, even under --strict.
    expect(report.status).toBe('clean')
    expect(report.exitCode).toBe(EXIT.clean)
    expect(report.dependencies).toEqual([
      {
        package: 'kit-alpha',
        name: 'hono',
        expected: '4.13.16',
        actual: '4.14.0',
        kind: 'version',
        group: 'dependencies',
      },
    ])
    expect(renderReport(report)).toContain('kit-alpha: hono 4.14.0, the release has 4.13.16')
    expect(renderReport(report)).toContain('drift only: not a failure')
  })

  it('accepts it when pnpm-workspace.yaml overrides it', () => {
    const pnpm = sealedTree()
    pnpm.write('pnpm-lock.yaml', moved)
    pnpm.write(
      'pnpm-workspace.yaml',
      "packages:\n  - 'packages/*'\noverrides:\n  'kit-alpha>hono': 4.14.0\n"
    )
    expect(verifyTree(pnpm.root).status).toBe('clean')
    expect(verifyTree(pnpm.root).dependencies).toEqual([])
  })
})

describe('dependencies of a plugin package', () => {
  const withPlugin = LOCKFILE.replace(
    '\npackages:\n',
    '  packages/plugin-orders:\n    dependencies:\n      d3:\n        specifier: ^7.9.0\n        version: 7.9.2\n\npackages:\n'
  )

  it('are not compared when its release recorded none: no line per dependency "(none)"', () => {
    const t = sealedTree({ app: null })
    installPlugin(t.root)
    t.write('pnpm-lock.yaml', withPlugin)
    const report = verifyTree(t.root)
    expect(report.dependencies).toEqual([])
    expect(renderReport(report)).not.toContain('the release has (none)')
  })

  it('are compared when its release records them', () => {
    const t = sealedTree({ app: null })
    installPlugin(t.root)
    const rel = 'packages/plugin-orders/release.json'
    const m = JSON.parse(readFileSync(path.join(t.root, rel), 'utf8'))
    m.packages['plugin-orders'].dependencies = { d3: '7.8.0' }
    t.write(rel, `${JSON.stringify(m, null, 2)}\n`)
    t.write('pnpm-lock.yaml', withPlugin)
    expect(verifyTree(t.root).dependencies).toEqual([
      expect.objectContaining({ package: 'plugin-orders', name: 'd3', expected: '7.8.0' }),
    ])
  })
})

describe('dependencies: what an app must keep', () => {
  const devMoved = LOCKFILE.replace('version: 5.0.5\n      zod', 'version: 5.1.0\n      zod')

  it("ignores a package's devDependencies (its tests do not run here), and checks its peers", () => {
    const t = sealedTree()
    t.write('pnpm-lock.yaml', devMoved)
    expect(verifyTree(t.root).dependencies).toEqual([])
    t.write('pnpm-lock.yaml', LOCKFILE.replace('4.6.7(typescript@6.0.3)', '4.7.0'))
    expect(verifyTree(t.root).dependencies).toMatchObject([
      { package: 'kit-alpha', name: 'zod', expected: '4.6.7', actual: '4.7.0', kind: 'version' },
    ])
  })
})

describe('the retired ownership keys', () => {
  it('ignores an old ownership or overrides record: an edit is reported like any other', () => {
    const t = sealedTree()
    const m = JSON.parse(readFileSync(path.join(t.root, '.rocketflare.json'), 'utf8'))
    m.ownership = { 'kit-alpha': { mode: 'eject', reason: 'r', since: '1.0.0' } }
    m.overrides = { hono: '4.14.0' }
    t.write('.rocketflare.json', `${JSON.stringify(m, null, 2)}\n`)
    expect(verifyTree(t.root).status).toBe('clean')
    t.write(ALPHA, 'mine now\n')
    const report = verifyTree(t.root)
    expect(report.exitCode).toBe(EXIT.clean)
    expect(differences(report)).toEqual([`edited ${ALPHA}`])
    expect(renderReport(report)).not.toContain('ejected')
  })
})

describe('in the kit repository', () => {
  it('holds the tree to the committed manifest, and points at the maintainer tooling', () => {
    const t = sealedTree({ app: null })
    expect(verifyTree(t.root).status).toBe('clean')
    t.write(ALPHA, 'edited\n')
    const report = verifyTree(t.root)
    expect(report.mode).toBe('kit')
    expect(report.status).toBe('differences')
    const text = renderReport(report)
    expect(text).toContain('This is the kit repository: release.json must describe this tree.')
  })

  it('reports a plugin package folder the release does not have, without a record of its own', () => {
    // What `pnpm plugin convert` writes in a kit checkout used as a plugin host.
    const t = sealedTree({ app: null })
    t.write('packages/plugin-orders/package.json', '{ "name": "@acme/plugin-orders" }\n')
    const report = verifyTree(t.root)
    expect(report.status).toBe('differences')
    expect(differences(report)).toEqual(['unknown-package packages/plugin-orders'])
    expect(report.plugins).toEqual([
      { id: 'orders', package: 'plugin-orders', version: null, state: 'unknown' },
    ])
  })

  it('checks an installed plugin release against its own manifest, and reports its edit', () => {
    // What kit.yml's plugins job leaves: `plugin add` writes the package and its release.json,
    // and the kit repository has no lock to record it in.
    const t = sealedTree({ app: null })
    installPlugin(t.root)
    const report = verifyTree(t.root)
    expect(differences(report)).toEqual([])
    expect(report.plugins).toMatchObject([{ id: 'orders', package: 'plugin-orders' }])
    t.write('packages/plugin-orders/package.json', '{ "name": "@acme/plugin-orders" }\n')
    expect(differences(verifyTree(t.root))).toEqual(['edited packages/plugin-orders/package.json'])
  })
})

describe('the command', () => {
  // Asynchronous, with no kill timer of its own: the project's limit (scaled by the latency
  // factor) bounds a hung command, where a synchronous spawn would block the worker past it.
  const run = (...args: string[]) =>
    new Promise<{ status: number | null; stdout: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [BIN, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      child.stdout.setEncoding('utf8').on('data', chunk => {
        stdout += chunk
      })
      child.stderr.resume()
      child.on('error', reject)
      child.on('close', status => resolve({ status, stdout }))
    })

  it('exits 0 on differences, 1 under --strict and 2 when it cannot verify; --json', async () => {
    const t = sealedTree()
    expect((await run('--root', t.root)).status).toBe(0)
    t.write(ALPHA, 'edited\n')
    const json = await run('--root', t.root, '--json')
    expect(json.status).toBe(0)
    const report = JSON.parse(json.stdout)
    expect(report).toMatchObject({ format: 2, status: 'differences', exitCode: 0 })
    expect(report.packages[0].differences).toEqual([{ path: ALPHA, kind: 'edited' }])
    const text = await run('--root', t.root)
    expect(text.status).toBe(0)
    expect(text.stdout).toContain(`edited    ${ALPHA}`)
    expect((await run('--root', t.root, '--strict')).status).toBe(1)
    rmSync(path.join(t.root, RELEASE_MANIFEST))
    expect((await run('--root', t.root)).status).toBe(2)
    expect((await run('--nope')).status).toBe(2)
  })
})
