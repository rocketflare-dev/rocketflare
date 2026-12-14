import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  alwaysDirs,
  packageTestDirs,
  testTiers,
  writtenFormEdits,
} from '@rocketflare/kit-tools/gate/test-tiers'
import { describe, expect, it } from 'vitest'
import { kitPackageIds, testDirs } from '../../src/setup/isolation'

/**
 * Which kit packages' tests this app runs, and the kit checks it runs always (the kit's `packages/kit-*` and a plugin's
 * `packages/plugin-*`): every one in the kit repository; in an app, only those a run asks for
 * (`pnpm test --kit`, or `TEST_KIT_PACKAGES`; kit-tools' `gate/test-tiers`, one answer). The vitest configs ask it while
 * they run. The tsconfig includes and Biome's skip list are static JSON, so they hold a written
 * form of the repository's kind and its packages, and this is what keeps them in step: a plugin
 * package added by hand fails here until `node packages/kit-tools/bin/test-tiers.mjs --write`
 * rewrites them. A kit check (the always tier): it fails in every app.
 */
const ROOT = path.resolve(import.meta.dirname, '../../../..')
const WEB_ROOT = path.join(ROOT, 'apps/web')

describe('the package tests this app collects', () => {
  it('the tsconfig includes and Biome’s skip list agree with the packages installed', () => {
    const drift = writtenFormEdits(ROOT, testTiers(ROOT, { env: {} })).map(
      e => `${e.file}: has [${e.now.join(', ')}], wants [${e.want.join(', ')}]`
    )
    expect(drift, 'run `node packages/kit-tools/bin/test-tiers.mjs --write`').toEqual([])
  })

  it('the web projects collect exactly the packages it names', () => {
    const tiers = testTiers(ROOT)
    expect(kitPackageIds(WEB_ROOT)).toEqual(tiers.collected)
    for (const kind of ['api', 'ui', 'config', 'driver'] as const) {
      const dirs = testDirs(WEB_ROOT, kind).map(d => d.abs)
      const fromPackages = dirs
        // Every sealed package's tests folder, kit (`kit-*`) and plugin (`plugin-*`) alike.
        .filter(abs =>
          /^(?:kit|plugin)-[^/]+\/tests\//.test(
            path.relative(path.join(ROOT, 'packages'), abs).split(path.sep).join('/')
          )
        )
        .filter(abs => existsSync(abs))
      expect(fromPackages).toEqual(packageTestDirs(ROOT, kind, tiers))
      // And the kit checks of the kind, last, whatever the tiers collect (the always tier).
      const always = alwaysDirs(ROOT, kind, tiers)
      expect(dirs.slice(dirs.length - always.length)).toEqual(always)
    }
    expect(alwaysDirs(ROOT, 'driver', tiers)).toEqual([
      path.join(ROOT, 'packages/kit-testkit/checks/driver'),
    ])
  })
})
