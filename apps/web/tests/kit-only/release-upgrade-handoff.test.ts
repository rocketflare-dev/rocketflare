/**
 * The hand-off from `pnpm kit:release` to the tag, as `kit:upgrade` will read it: a file under a
 * sealed package that is not committed would be listed in `release.json` and missing from the tag,
 * so every upgrade to that release would refuse it; the release refuses it first. And the tree it
 * commits is checked with the upgrader's own check (`upgrade.mjs --verify-release`) before the tag.
 * Local git only, the `config` project's rules: no database, no network.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildReleaseManifest,
  formatReleaseManifest,
} from '../../../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { renamedByCaseSince, untrackedPackageFiles } from '../../../../scripts/release.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const UPGRADE = path.join(REPO_ROOT, 'packages/kit-tools/bin/upgrade.mjs')
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: ENV,
  })

let dirs: string[] = []
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-release-'))
  dirs.push(dir)
  git(dir, 'init', '-q', '-b', 'main')
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), text)
  }
  return dir
}

const FILES = {
  '.rocketflare.json': '{ "kit": { "name": "rocketflare", "version": "1.0.0" }, "app": null }\n',
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'packages/kit-alpha/package.json': '{ "name": "@rocketflare/kit-alpha", "version": "1.0.0" }\n',
  'packages/kit-alpha/src/a.ts': 'export const a = 1\n',
  'packages/kit-tools/package.json': '{ "name": "@rocketflare/kit-tools", "version": "1.0.0" }\n',
}

describe('the release hand-off', () => {
  it('names the files under a sealed package that are not committed', () => {
    const dir = tree(FILES)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'kit')
    expect(untrackedPackageFiles(dir)).toEqual([])
    writeFileSync(path.join(dir, 'packages/kit-alpha/src/new.ts'), 'export const n = 1\n')
    writeFileSync(path.join(dir, 'docs.md'), 'not a package file\n')
    expect(untrackedPackageFiles(dir)).toEqual(['packages/kit-alpha/src/new.ts'])
  })

  it('names a file renamed by case only since the previous tag: no app on macOS could take it', () => {
    const dir = tree(FILES)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'kit')
    git(dir, 'tag', '1.0.0')
    expect(renamedByCaseSince('1.0.0', dir)).toEqual([])
    git(dir, 'mv', 'packages/kit-alpha/src/a.ts', 'packages/kit-alpha/src/A.ts')
    expect(renamedByCaseSince('1.0.0', dir)).toEqual([
      ['packages/kit-alpha/src/a.ts', 'packages/kit-alpha/src/A.ts'],
    ])
    expect(renamedByCaseSince('no-such-tag', dir)).toEqual([])
  })

  it('--verify-release passes a committed tree that matches its manifest, and fails one that does not', () => {
    const dir = tree(FILES)
    writeFileSync(
      path.join(dir, 'packages/kit-tools/release.json'),
      formatReleaseManifest(buildReleaseManifest(dir))
    )
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'release 1.0.0')
    const ok = spawnSync(process.execPath, [UPGRADE, '--verify-release', dir], { encoding: 'utf8' })
    expect(ok.status, ok.stderr).toBe(0)
    expect(ok.stdout).toContain('release 1.0.0: every sealed package matches its release.json')
    // A file listed in the manifest but never committed: what the release refuses to tag.
    writeFileSync(path.join(dir, 'packages/kit-alpha/src/late.ts'), 'export const l = 1\n')
    writeFileSync(
      path.join(dir, 'packages/kit-tools/release.json'),
      formatReleaseManifest(buildReleaseManifest(dir))
    )
    git(dir, 'commit', '-q', '-am', 'manifest names an uncommitted file')
    const bad = spawnSync(process.execPath, [UPGRADE, '--verify-release', dir], {
      encoding: 'utf8',
    })
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain('missing packages/kit-alpha/src/late.ts')
  })
})
