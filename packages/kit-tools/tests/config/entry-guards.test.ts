/**
 * Every kit-tools command that is also imported guards its `main` with `isEntry`
 * (`src/repository/repo-paths.mjs`), which compares real paths. Started through a symlinked path (macOS's
 * `/tmp` is `/private/tmp`; a checkout reached through a link) the path node was given and the
 * module's own URL differ; a guard comparing them as text ran nothing and exited 0, so a check
 * started that way silently passed. Here each command is started through a symlink to the
 * checkout, and must do its work: print its usage, or its report, and exit as it says.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { isEntry } from '../../src/repository/repo-paths.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const dir = mkdtempSync(path.join(tmpdir(), 'entry-guard-'))
const LINK = path.join(dir, 'checkout')
symlinkSync(REPO, LINK, 'dir')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Run `rel` (a path in the checkout) through the symlink; `tsx` for a TypeScript entry. */
function runLinked(rel: string, args: string[]) {
  const file = path.join(LINK, rel)
  const argv = rel.endsWith('.ts') ? ['--import', 'tsx', file, ...args] : [file, ...args]
  const r = spawnSync(process.execPath, argv, { cwd: REPO, encoding: 'utf8', timeout: 15_000 })
  return { status: r.status, output: `${r.stdout}${r.stderr}` }
}

describe('isEntry', () => {
  const self = path.join(REPO, 'packages/kit-tools/src/repository/repo-paths.mjs')
  const url = pathToFileURL(self).href

  it('is true for the module’s own file, spelled through a symlink or relative', () => {
    expect(isEntry(url, self)).toBe(true)
    expect(isEntry(url, path.join(LINK, 'packages/kit-tools/src/repository/repo-paths.mjs'))).toBe(
      true
    )
    expect(isEntry(url, path.relative(process.cwd(), self))).toBe(true)
  })

  it('is false for another file, a missing one, and no argv', () => {
    expect(isEntry(url, path.join(REPO, 'package.json'))).toBe(false)
    expect(isEntry(url, path.join(dir, 'nothing.mjs'))).toBe(false)
    expect(isEntry(url, undefined)).toBe(false)
  })
})

describe('each command started through a symlinked path does its work', () => {
  it.each([
    ['packages/kit-tools/bin/bundle.mjs', [], 2, /usage: .*bundle\.mjs/],
    ['packages/kit-tools/bin/deployer.mjs', [], 2, /usage: .*deployer\.mjs/],
    ['packages/kit-tools/bin/release-check.mjs', [], 2, /usage: .*release-check\.mjs/],
    ['packages/kit-tools/bin/design-lint.mjs', ['--help'], 0, /usage: pnpm design:lint/],
    ['packages/kit-tools/bin/startup.mjs', ['--help'], 0, /usage: pnpm startup/],
    ['packages/kit-tools/src/provision/patch-toml.ts', [], 2, /usage: .*patch-toml\.ts/],
  ] as const)('%s', (rel, args, status, said) => {
    const r = runLinked(rel, [...args])
    expect(r.output).toMatch(said)
    expect(r.status).toBe(status)
  })

  it('packages/kit-tools/bin/check-ui-bundle.mjs reports on the bundle, built or not', () => {
    const r = runLinked('packages/kit-tools/bin/check-ui-bundle.mjs', [])
    expect(r.output).toMatch(/ui bundle/)
  })

  it('packages/kit-tools/bin/check-worker-bundle.mjs reports on the Worker, built or not', () => {
    const r = runLinked('packages/kit-tools/bin/check-worker-bundle.mjs', [])
    expect(r.output).toMatch(/worker bundle/)
  })
})
