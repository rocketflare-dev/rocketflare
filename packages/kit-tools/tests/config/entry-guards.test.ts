/**
 * Every kit-tools command that is also imported guards its `main` with `isEntry`
 * (`src/repository/repo-paths.mjs`), which compares real paths. Started through a symlinked path (macOS's
 * `/tmp` is `/private/tmp`; a checkout reached through a link) the path node was given and the
 * module's own URL differ; a guard comparing them as text ran nothing and exited 0, so a check
 * started that way silently passed. Here `isEntry` itself, over this package reached through a
 * symlink. Each command started through a symlink to the checkout, doing its work, is kit-only:
 * `apps/web/tests/kit-only/kit-tools/entry-guards.test.ts`.
 */
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { isEntry } from '../../src/repository/repo-paths.mjs'

/** kit-tools itself. */
const PACKAGE_ROOT = path.resolve(__dirname, '../..')
const dir = mkdtempSync(path.join(tmpdir(), 'entry-guard-'))
const LINK = path.join(dir, 'kit-tools')
symlinkSync(PACKAGE_ROOT, LINK, 'dir')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('isEntry', () => {
  const self = path.join(PACKAGE_ROOT, 'src/repository/repo-paths.mjs')
  const url = pathToFileURL(self).href

  it('is true for the module’s own file, spelled through a symlink or relative', () => {
    expect(isEntry(url, self)).toBe(true)
    expect(isEntry(url, path.join(LINK, 'src/repository/repo-paths.mjs'))).toBe(true)
    expect(isEntry(url, path.relative(process.cwd(), self))).toBe(true)
  })

  it('is false for another file, a missing one, and no argv', () => {
    expect(isEntry(url, path.join(PACKAGE_ROOT, 'package.json'))).toBe(false)
    expect(isEntry(url, path.join(dir, 'nothing.mjs'))).toBe(false)
    expect(isEntry(url, undefined)).toBe(false)
  })
})
