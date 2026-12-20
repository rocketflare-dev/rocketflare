import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

/**
 * `scripts/install.sh` run for real over a local repository: git rewrites the kit's URL to it, and
 * its `detach.sh` and `bootstrap.sh` are stubs, so nothing is fetched or installed.
 */
const INSTALLER = path.resolve(__dirname, '../../../../scripts/install.sh')
const KIT_URL = 'https://github.com/rocketflare-dev/rocketflare.git'
const asRoot = process.getuid?.() === 0

let dir: string
let kit: string

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: kit,
    stdio: 'pipe',
  })

function release(tag: string) {
  writeFileSync(path.join(kit, 'VERSION'), tag)
  git('add', '.')
  git('commit', '-qm', tag)
  git('-c', 'tag.gpgsign=false', 'tag', '-a', '-m', tag, tag)
}

function install() {
  return spawnSync('bash', [INSTALLER, 'app'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.file://${kit}.insteadOf`,
      GIT_CONFIG_VALUE_0: KIT_URL,
    },
  })
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rf-install-'))
  kit = path.join(dir, 'kit')
  const bin = path.join(kit, 'packages/kit-tools/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(path.join(bin, 'detach.sh'), 'exit 0\n')
  writeFileSync(path.join(bin, 'bootstrap.sh'), 'exit 0\n')
  git('init', '-q')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it.skipIf(asRoot)('clones the newest release, by number and never a pre-release or main', () => {
  for (const tag of ['1.0.0', '1.12.0', '1.9.0', '0.52.9', '2.0.0-rc.1', 'v3.0.0']) release(tag)
  writeFileSync(path.join(kit, 'VERSION'), 'unreleased')
  git('commit', '-qam', 'unreleased')

  const run = install()

  expect(run.status, run.stderr).toBe(0)
  expect(readFileSync(path.join(dir, 'app/VERSION'), 'utf8')).toBe('1.12.0')
})

it.skipIf(asRoot)('stops, leaving nothing behind, when no release can be found', () => {
  writeFileSync(path.join(kit, 'VERSION'), 'unreleased')
  git('add', '.')
  git('commit', '-qm', 'unreleased')

  const run = install()

  expect(run.status).not.toBe(0)
  expect(run.stderr).toContain('no release found')
  expect(existsSync(path.join(dir, 'app'))).toBe(false)
})
