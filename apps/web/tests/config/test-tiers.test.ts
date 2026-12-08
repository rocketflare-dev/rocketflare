import { existsSync } from 'node:fs'
import path from 'node:path'
import { kitPackageIds, testDirs } from '@rocketflare/kit-testkit/setup/isolation'
import {
  packageTestDirs,
  testTiers,
  writtenFormEdits,
} from '@rocketflare/kit-tools/gate/test-tiers'
import { describe, expect, it } from 'vitest'

/**
 * Which kit packages' tests this app runs (the kit's `packages/kit-*` and a plugin's
 * `packages/plugin-*`): every one in the kit repository; in an app, only those it edits or a run names
 * in `TEST_KIT_PACKAGES` (kit-tools' `gate/test-tiers`, one answer). The vitest configs ask it while
 * they run. The tsconfig includes and Biome's skip list are static JSON, so they hold a written
 * form of the repository's kind and its packages, and this is what keeps them in step: a plugin
 * package added by hand fails here until `node packages/kit-tools/bin/test-tiers.mjs --write`
 * rewrites them.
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
    for (const kind of ['api', 'ui', 'config'] as const) {
      const fromPackages = testDirs(WEB_ROOT, kind)
        .map(d => d.abs)
        // Every sealed package's folder, kit (`kit-*`) and plugin (`plugin-*`) alike.
        .filter(abs => /^(?:kit|plugin)-/.test(path.relative(path.join(ROOT, 'packages'), abs)))
        .filter(abs => existsSync(abs))
      expect(fromPackages).toEqual(packageTestDirs(ROOT, kind, tiers))
    }
  })
})
