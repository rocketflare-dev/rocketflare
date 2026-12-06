/**
 * `packages/kit-tools/src/upgrade/release-manifest.mjs`: the hash rule, which files count, the
 * package digest, the dependency catalog read from `pnpm-lock.yaml`, the scaffold rule and the two
 * formats (`release.json`, `.rocketflare.lock.json`), each over a small tree shaped like a copy
 * (`fixtures/sealed-tree.ts`). The `config` project: no database, no network.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bornLock,
  buildLock,
  buildReleaseManifest,
  byteOrder,
  FORMAT,
  formatLock,
  formatReleaseManifest,
  GENERATED_FILES,
  hashBytes,
  hashPath,
  isScaffoldPath,
  LOCK_FILE,
  listSealedFiles,
  lockfileEntries,
  lockfileImporters,
  packageDigest,
  RELEASE_MANIFEST,
  readLock,
  readReleaseManifest,
  SCAFFOLD_EXCLUDED,
  scaffoldFiles,
  scaffoldHash,
  sealedPackageOf,
  shippedPackages,
} from '../../src/upgrade/release-manifest.mjs'
import { installPlugin } from './fixtures/plugin-package'
import { sealedTree } from './fixtures/sealed-tree'

describe('the hash rule', () => {
  it('is sha256 of the bytes, 64 hex digits, what `shasum -a 256` prints', () => {
    const t = sealedTree({ git: false })
    const file = path.join(t.root, 'packages/kit-alpha/src/alpha.ts')
    const bytes = readFileSync(file)
    expect(hashPath(file)).toBe(hashBytes(bytes))
    expect(hashBytes(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  it('hashes a symbolic link as its target path, which is what git stores', () => {
    const t = sealedTree({ git: false })
    symlinkSync('README.md', path.join(t.root, 'packages/kit-alpha/LINK.md'))
    expect(hashPath(path.join(t.root, 'packages/kit-alpha/LINK.md'))).toBe(
      hashBytes(Buffer.from('README.md'))
    )
  })

  it("gives a package's digest as sha256 of its `sha256sum` listing in byte order", () => {
    const files = { 'b.ts': 'b'.repeat(64), 'B.ts': 'c'.repeat(64), 'a/x.ts': 'a'.repeat(64) }
    const listing = `${'c'.repeat(64)}  B.ts\n${'a'.repeat(64)}  a/x.ts\n${'b'.repeat(64)}  b.ts\n`
    expect(packageDigest(files)).toBe(hashBytes(Buffer.from(listing)))
    expect(['b', 'B', 'a/x'].sort(byteOrder)).toEqual(['B', 'a/x', 'b'])
  })

  it('matches sha256sum over git ls-files inside the package, run by hand', () => {
    const t = sealedTree()
    const manifest = buildReleaseManifest(t.root)
    const byHand = execFileSync(
      'sh',
      ['-c', 'git ls-files | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256'],
      { cwd: path.join(t.root, 'packages/kit-alpha'), encoding: 'utf8' }
    )
    expect(byHand.split(' ')[0]).toBe(manifest.packages['kit-alpha']?.digest)
  })
})

describe('which files count', () => {
  it('places a path in a sealed package, and only `packages/kit-*`', () => {
    expect(sealedPackageOf('packages/kit-ai/src/x.ts')).toEqual({ id: 'kit-ai', file: 'src/x.ts' })
    expect(sealedPackageOf('packages/shared/src/app.ts')).toBeNull()
    expect(sealedPackageOf('packages/kit-ai')).toBeNull()
    expect(sealedPackageOf('apps/web/src/app.ts')).toBeNull()
  })

  it('every file of every sealed package, tests and docs included, but not the manifest', () => {
    const t = sealedTree()
    const listing = listSealedFiles(t.root)
    expect(listing.lister).toBe('git')
    expect(listing.packages['kit-alpha']).toEqual([
      'README.md',
      'package.json',
      'src/alpha.ts',
      'src/internal/gamma.ts',
      'tests/config/alpha.test.ts',
    ])
    expect(listing.packages['kit-tools']).toEqual(['bin/verify.mjs', 'package.json'])
    expect(Object.keys(listing.packages)).toEqual(['kit-alpha', 'kit-tools'])
  })

  it('lists the same files with git and with a walk, untracked ones included, ignored ones not', () => {
    const t = sealedTree()
    t.write('packages/kit-alpha/src/new.ts', 'export {}\n')
    t.write('packages/kit-alpha/node_modules/x/index.js', '')
    t.write('packages/kit-alpha/dist/out.js', '')
    const git = listSealedFiles(t.root, { lister: 'git' })
    const walk = listSealedFiles(t.root, { lister: 'walk' })
    expect(git.packages).toEqual(walk.packages)
    expect(git.packages['kit-alpha']).toContain('src/new.ts')
    expect(git.packages['kit-alpha']?.some(f => f.includes('node_modules'))).toBe(false)
  })

  it('leaves out a file deleted from disk but still in the index', () => {
    const t = sealedTree()
    rmSync(path.join(t.root, 'packages/kit-alpha/README.md'))
    expect(listSealedFiles(t.root).packages['kit-alpha']).not.toContain('README.md')
  })

  it('walks a tree that is not a git checkout', () => {
    const t = sealedTree({ git: false })
    expect(listSealedFiles(t.root).lister).toBe('walk')
  })
})

describe('which packages count', () => {
  it('leaves out a plugin release installed here: it carries its own manifest', () => {
    const t = sealedTree({ git: false })
    const before = Object.keys(buildReleaseManifest(t.root).packages)
    installPlugin(t.root, { lock: false })
    expect(Object.keys(buildReleaseManifest(t.root).packages)).toEqual(before)
    // The kit's own plugin package, with no release manifest of its own, is the kit's.
    t.write(
      'packages/plugin-demo/package.json',
      '{ "name": "@rocketflare/plugin-demo", "version": "0.1.0" }\n'
    )
    expect(Object.keys(buildReleaseManifest(t.root).packages)).toContain('plugin-demo')
  })
})

describe('the dependency catalog', () => {
  it("reads each sealed package's resolved third-party versions, peer suffix and links dropped", () => {
    const t = sealedTree({ git: false })
    const importers = lockfileImporters(t.root)
    expect(importers?.['packages/kit-alpha']).toEqual({
      hono: '4.13.16',
      zod: '4.6.7',
      vitest: '5.0.5',
    })
    expect(lockfileEntries(t.root)?.['packages/kit-alpha']?.zod).toEqual({
      version: '4.6.7',
      section: 'devDependencies',
    })
  })

  it('splits what a package runs on (dependencies and peers) from what only its tests need', () => {
    const t = sealedTree({ git: false })
    const manifest = buildReleaseManifest(t.root)
    // zod is a peer, installed as a devDependency in the workspace: the app runs the package on it.
    expect(manifest.packages['kit-alpha']?.dependencies).toEqual({ hono: '4.13.16', zod: '4.6.7' })
    expect(manifest.packages['kit-alpha']?.devDependencies).toEqual({ vitest: '5.0.5' })
    expect(manifest.packages['kit-tools']?.dependencies).toEqual({ postgres: '4.0.1' })
    expect(manifest.packages['kit-tools']?.devDependencies).toEqual({})
  })

  it('is null with no lockfile', () => {
    const t = sealedTree({ git: false })
    rmSync(path.join(t.root, 'pnpm-lock.yaml'))
    expect(lockfileImporters(t.root)).toBeNull()
  })
})

describe('the release manifest', () => {
  it('holds the format, the hash, the kit, and per package its name, version, digest, deps and files', () => {
    const t = sealedTree()
    const read = readReleaseManifest(t.root)
    if ('error' in read) throw new Error(read.message)
    const { manifest } = read
    expect(manifest.format).toBe(FORMAT)
    expect(manifest.hash).toBe('sha256')
    expect(manifest.kit).toEqual({ name: 'rocketflare', version: '1.0.0' })
    const alpha = manifest.packages['kit-alpha']
    expect(alpha?.name).toBe('@rocketflare/kit-alpha')
    expect(alpha?.version).toBe('1.0.0')
    expect(alpha?.digest).toBe(packageDigest(alpha?.files ?? {}))
    expect(alpha?.files['src/alpha.ts']).toBe(
      hashBytes(readFileSync(path.join(t.root, 'packages/kit-alpha/src/alpha.ts')))
    )
    expect(Object.keys(manifest.packages['kit-tools']?.files ?? {})).not.toContain('release.json')
  })

  it('is the same bytes on every run, whatever order the files were made in', () => {
    const a = sealedTree()
    const b = sealedTree()
    // The same content, written in another order and with a stray file made and removed.
    b.write('packages/kit-alpha/src/zzz.ts', 'x')
    rmSync(path.join(b.root, 'packages/kit-alpha/src/zzz.ts'))
    const first = formatReleaseManifest(buildReleaseManifest(a.root))
    expect(formatReleaseManifest(buildReleaseManifest(a.root))).toBe(first)
    expect(formatReleaseManifest(buildReleaseManifest(b.root))).toBe(first)
    expect(formatReleaseManifest(buildReleaseManifest(a.root, { lister: 'walk' }))).toBe(first)
    expect(readFileSync(path.join(a.root, RELEASE_MANIFEST), 'utf8')).toBe(first)
  })

  it('refuses a missing, unreadable or newer manifest, and accepts keys it does not know', () => {
    const t = sealedTree({ git: false })
    const file = path.join(t.root, RELEASE_MANIFEST)
    const text = readFileSync(file, 'utf8')
    const parsed = JSON.parse(text)
    writeFileSync(file, JSON.stringify({ ...parsed, later: { x: 1 } }))
    expect('manifest' in readReleaseManifest(t.root)).toBe(true)
    writeFileSync(file, JSON.stringify({ ...parsed, format: FORMAT + 1 }))
    expect(readReleaseManifest(t.root)).toMatchObject({ error: 'format' })
    writeFileSync(file, '{ nope')
    expect(readReleaseManifest(t.root)).toMatchObject({ error: 'unreadable' })
    rmSync(file)
    expect(readReleaseManifest(t.root)).toMatchObject({ error: 'missing' })
  })
})

describe('the lock file', () => {
  it('records the manifest hash, every package as shipped and every scaffold file as born', () => {
    const t = sealedTree()
    const read = readLock(t.root)
    if ('error' in read) throw new Error(read.message)
    const { lock } = read
    expect(lock.format).toBe(FORMAT)
    expect(lock.manifest).toBe(hashBytes(readFileSync(path.join(t.root, RELEASE_MANIFEST))))
    const manifest = buildReleaseManifest(t.root)
    expect(lock.packages).toEqual(shippedPackages(manifest))
    expect(Object.keys(lock.scaffold)).toEqual([
      '.gitignore',
      'apps/web/src/app.ts',
      'docs/CONCEPTS.md',
      'packages/shared/src/app.ts',
      'pnpm-workspace.yaml',
    ])
  })

  it('leaves out of the scaffold the copy’s own records and the migrations', () => {
    const t = sealedTree()
    const files = scaffoldFiles(t.root)
    for (const excluded of SCAFFOLD_EXCLUDED.files) expect(files).not.toContain(excluded)
    expect(files.some(f => f.startsWith('apps/web/migrations/'))).toBe(false)
    expect(files.some(f => f.startsWith('packages/kit-'))).toBe(false)
    expect(files).toContain('packages/shared/src/app.ts')
  })

  it('writes the same bytes twice, and keeps a key a later kit-tools wrote', () => {
    const t = sealedTree()
    expect(formatLock(bornLock(t.root))).toBe(readFileSync(path.join(t.root, LOCK_FILE), 'utf8'))
    const read = readReleaseManifest(t.root)
    if ('error' in read) throw new Error(read.message)
    const lock = buildLock({
      manifest: read.manifest,
      manifestText: read.text,
      // A patched digest a 1.0 pre-release wrote: dropped, no tool reads it now.
      packages: { 'kit-alpha': { shipped: 'a', patched: 'b' } },
      scaffold: { 'z.ts': '1', 'a.ts': '2' },
      extra: { future: { kept: true }, manifest: 'dropped' },
    })
    expect(lock.future).toEqual({ kept: true })
    expect(lock.manifest).toBe(hashBytes(Buffer.from(read.text)))
    expect(Object.keys(lock.scaffold)).toEqual(['a.ts', 'z.ts'])
    expect(lock.packages['kit-alpha']).toEqual({ shipped: 'a' })
  })
})

describe('the scaffold rule an upgrade decides by', () => {
  it('leaves out generated files and the changelog: a command or the app writes them', () => {
    for (const rel of [...GENERATED_FILES, 'CHANGELOG.md', 'pnpm-lock.yaml', LOCK_FILE]) {
      expect(isScaffoldPath(rel), rel).toBe(false)
    }
    expect(isScaffoldPath('apps/web/migrations/0001_x.sql')).toBe(false)
    expect(isScaffoldPath('packages/kit-core/src/a.ts')).toBe(false)
    expect(isScaffoldPath('apps/web/src/app.ts')).toBe(true)
  })

  it('reads the root package.json version as 0.0.0: the app numbering its releases is no change', () => {
    const at = (v: string) => Buffer.from(`{\n  "name": "acme",\n  "version": "${v}"\n}\n`)
    expect(scaffoldHash('package.json', at('0.1.0'))).toBe(
      scaffoldHash('package.json', at('2.3.4'))
    )
    expect(scaffoldHash('package.json', at('0.1.0'))).not.toBe(hashBytes(at('0.1.0')))
    // Only the root's: a workspace package's version is its own bytes.
    expect(scaffoldHash('apps/web/package.json', at('0.1.0'))).toBe(hashBytes(at('0.1.0')))
    expect(scaffoldHash('apps/web/package.json', at('0.1.0'))).not.toBe(
      scaffoldHash('apps/web/package.json', at('2.3.4'))
    )
  })
})
