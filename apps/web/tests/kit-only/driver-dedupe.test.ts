/**
 * The database drivers in the Worker's bundle (`packages/kit-tools/src/design/driver-dedupe.mjs`):
 * `uiBuildReport`, the one Vite call every app's config has made since 1.0, dedupes them beside the
 * app's own list and fails a build whose Worker holds another copy than the app resolves. Pinned
 * here over a fixture tree; the divergent recipe's `driver-pin` builds a real one.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DRIVER_PACKAGES,
  driverDedupe,
  driverPinProblems,
} from '../../../../packages/kit-tools/src/design/driver-dedupe.mjs'
import { uiBuildReport } from '../../../../packages/kit-tools/src/design/ui-build-report.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const tmp = mkdtempSync(path.join(tmpdir(), 'rf-driver-dedupe-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** A package folder with a version, under `dir`. */
function pkg(dir: string, name: string, version: string) {
  const root = path.join(dir, 'node_modules', ...name.split('/'))
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, version }))
  writeFileSync(path.join(root, 'src', 'index.js'), '')
  return root
}

describe('the drivers in the Worker bundle', () => {
  const repo = path.join(tmp, 'repo')
  const webDir = path.join(repo, 'apps', 'web')
  const appCopy = pkg(webDir, 'postgres', '3.4.7')
  const kitCopy = pkg(path.join(repo, 'packages', 'kit-core'), 'postgres', '4.0.0')
  const neon = pkg(repo, '@neondatabase/serverless', '1.2.0')

  it('passes the copy the app resolves, and a driver resolved from higher up', () => {
    const ids = [path.join(appCopy, 'src', 'index.js'), path.join(neon, 'src', 'index.js')]
    expect(driverPinProblems(ids, webDir)).toEqual([])
  })

  it('fails another copy, naming both versions', () => {
    const ids = [path.join(kitCopy, 'src', 'index.js'), '\0virtual:postgres']
    const problems = driverPinProblems(ids, webDir)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/bundles postgres 4\.0\.0 .*not the 3\.4\.7 .*resolve\.dedupe/)
  })

  it('checks nothing the bundle does not hold', () => {
    expect(driverPinProblems([path.join(webDir, 'src', 'worker.ts')], webDir)).toEqual([])
  })
})

describe('uiBuildReport carries the dedupe', () => {
  it("adds both drivers to resolve.dedupe from its config hook, whatever the app's config says", () => {
    expect(DRIVER_PACKAGES).toEqual(['postgres', '@neondatabase/serverless'])
    const plugin = uiBuildReport({ webDir: path.join(REPO_ROOT, 'apps', 'web') })
    const config = (plugin.config as () => unknown)()
    expect(config).toEqual(driverDedupe())
  })

  it('kit-core takes the drivers as peers, and the app declares both', () => {
    const core = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'packages/kit-core/package.json'), 'utf8')
    )
    const web = JSON.parse(readFileSync(path.join(REPO_ROOT, 'apps/web/package.json'), 'utf8'))
    for (const name of DRIVER_PACKAGES) {
      expect(core.peerDependencies?.[name], name).toBeTruthy()
      expect(core.dependencies?.[name], name).toBeUndefined()
      expect(web.dependencies?.[name], name).toBeTruthy()
    }
  })

  it("the scaffold's vite.config leaves the drivers to it", () => {
    const text = readFileSync(path.join(REPO_ROOT, 'apps/web/vite.config.ts'), 'utf8')
    expect(text).toMatch(/uiBuildReport\(/)
    expect(text).not.toMatch(/dedupe:[^\]]*postgres/)
  })
})
