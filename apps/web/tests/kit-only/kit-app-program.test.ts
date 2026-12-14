/**
 * The test kit's fixture app is typechecked in a program of its own, under its own type registry,
 * so no choice an app makes can fail it (`scripts/codemod/kit-app-fixture.mjs`; kit-tools'
 * `gate/test-tiers`, `TYPECHECK_PROGRAMS`).
 *
 * Once it was a part of the web app's program: its kit example agents were typed against the app's
 * registered units, so a copy that removed the examples, or registered units, roles or prompts of
 * its own, failed its typecheck in a file it never wrote. The proof here is the programs' file
 * lists, which is what decides it: the fixture's program (`apps/web/tsconfig.kit-app.json`) reads
 * no file of the app (its `src`, its tests, its generated binding types, its contracts package),
 * and the app's programs read no file of the fixture. `pnpm kit:divergent` and kit.yml's
 * `examples-removed` job prove the same on a real copy.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
const WEB = path.join(REPO, 'apps/web')
const FIXTURE = 'packages/kit-testkit/kit-app/'

/** The repository files a program reads, repo-relative; dependencies left out. */
function programFiles(cwd: string, config: string): string[] {
  const tsc = path.join(WEB, 'node_modules/.bin/tsc')
  const out = execFileSync(tsc, ['--listFilesOnly', '-p', config], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return out
    .split('\n')
    .map(f => f.trim())
    .filter(f => f && !f.includes('/node_modules/'))
    .map(f => path.relative(REPO, f).split(path.sep).join('/'))
}

describe('the fixture app’s program', () => {
  it('reads the kit packages only: no file of the app reaches its types', () => {
    const files = programFiles(WEB, 'tsconfig.kit-app.json')
    expect(files.some(f => f.startsWith(FIXTURE))).toBe(true)
    expect(files.filter(f => !f.startsWith('packages/kit-'))).toEqual([])
  })

  it('is the only one that reads the fixture', () => {
    const web = programFiles(WEB, 'tsconfig.json')
    const cli = programFiles(path.join(REPO, 'apps/cli'), 'tsconfig.json')
    expect([...web, ...cli].filter(f => f.startsWith(FIXTURE))).toEqual([])
  })
})
