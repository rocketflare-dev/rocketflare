/**
 * Each kit-tools command that is also imported (its `main` guarded by `isEntry`,
 * `packages/kit-tools/src/repository/repo-paths.mjs`), started through a symlink to the checkout,
 * must do its work: print its usage, or its report, and exit as it says. A guard comparing the
 * path node was given with the module's own URL as text ran nothing and exited 0.
 *
 * Kit-only: split from kit-tools' package test (`packages/kit-tools/tests/config/entry-guards.test.ts`,
 * which keeps `isEntry` itself): this half runs the commands over this checkout.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../../..')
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
