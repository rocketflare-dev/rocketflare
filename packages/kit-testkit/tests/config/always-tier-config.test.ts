/**
 * The kit checks (the always tier, `packages/kit-testkit/checks/<kind>`) are collected whatever the
 * app's `vitest.config.ts` says: `pnpm test` hands vitest the test kit's config
 * (`src/setup/vitest.config.ts`), which loads the app's and puts each check the app's projects
 * leave out into the project of its kind (`collectAlwaysTier`). A config edited before 1.6 (the
 * `driver` project's literal `tests/driver/**`) still runs the driver checks; a project the checks
 * need that the config lacks fails with the fix.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { collectAlwaysTier, testDirs, testFiles } from '../../src/setup/isolation'

const CHECKS = path.resolve(WEB_ROOT, '../../packages/kit-testkit/checks')
const rel = (kind: string, file: string) =>
  path
    .relative(WEB_ROOT, path.join(CHECKS, kind, file))
    .split(path.sep)
    .join('/')
const driverChecks = testFiles(path.join(CHECKS, 'driver'), /\.(test|spec)\.ts$/)

/** A config shaped as the kit's, every project's include from `testDirs` (as the scaffold's). */
function kitShaped() {
  const files = (kind: 'api' | 'config' | 'driver') =>
    testDirs(WEB_ROOT, kind).flatMap(dir =>
      testFiles(dir.abs, /\.(test|spec)\.ts$/).map(f => `${dir.rel}/${f}`)
    )
  const project = (name: string, include: string[]) => ({ test: { name, include } })
  return {
    test: {
      projects: [
        project('api', files('api')),
        project('api-isolated', files('api')),
        project('api-fixtures', files('api')),
        project('driver', files('driver')),
        project('config', files('config')),
        project('config-isolated', files('config')),
        project('ui', ['tests/ui/**/*.test.tsx']),
      ],
    },
  }
}

describe('the always tier, whatever the app config says', () => {
  it('adds the driver checks to a driver project that names only tests/driver (the 1.5 shape)', () => {
    expect(driverChecks.length).toBeGreaterThan(0)
    const config = kitShaped()
    const driver = config.test.projects.find(p => p.test.name === 'driver')
    if (!driver) throw new Error('no driver project')
    driver.test.include = ['tests/driver/**/*.{test,spec}.ts']
    const { added } = collectAlwaysTier(config, WEB_ROOT)
    expect(added).toEqual({ driver: driverChecks.map(f => rel('driver', f)) })
    expect(driver.test.include).toEqual([
      'tests/driver/**/*.{test,spec}.ts',
      ...driverChecks.map(f => rel('driver', f)),
    ])
  })

  it('adds nothing to a config that already collects them, by file or by glob', () => {
    expect(collectAlwaysTier(kitShaped(), WEB_ROOT).added).toEqual({})
    const config = kitShaped()
    const driver = config.test.projects.find(p => p.test.name === 'driver')
    if (!driver) throw new Error('no driver project')
    driver.test.include = ['../../packages/kit-testkit/checks/driver/**/*.{test,spec}.ts']
    expect(collectAlwaysTier(config, WEB_ROOT).added).toEqual({})
  })

  it('puts a check in the project its marker names (an isolated config check, a fixture-agents api check)', () => {
    const config = kitShaped()
    for (const p of config.test.projects) if (p.test.name !== 'ui') p.test.include = []
    const { added } = collectAlwaysTier(config, WEB_ROOT)
    const isolated = fs
      .readFileSync(path.join(CHECKS, 'api', 'route-conformance.test.ts'), 'utf8')
      .startsWith('// @vitest-fixture-agents')
    expect(isolated).toBe(true)
    expect(added['api-fixtures']).toContain(rel('api', 'route-conformance.test.ts'))
    expect(added['api-isolated']).toContain(rel('api', 'middleware-once.test.ts'))
    expect(added.api).toContain(rel('api', 'rls-coverage.test.ts'))
    expect(Object.keys(added).sort()).toEqual(
      ['api', 'api-fixtures', 'api-isolated', 'config', 'config-isolated', 'driver'].filter(
        name => (added[name]?.length ?? 0) > 0
      )
    )
  })

  it('fails, naming the fix, when the config has no project a check runs in', () => {
    const config = kitShaped()
    config.test.projects = config.test.projects.filter(p => p.test.name !== 'driver')
    expect(() => collectAlwaysTier(config, WEB_ROOT)).toThrow(
      /no `driver` project.*packages\/kit-testkit\/checks\/driver/s
    )
  })
})
