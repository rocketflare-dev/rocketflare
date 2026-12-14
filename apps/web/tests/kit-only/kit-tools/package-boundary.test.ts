/**
 * The package boundary plugin (`packageBoundaryPlugin`) is installed by both of this checkout's
 * app configs, `vite.config.ts` and `vitest.config.ts`.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/package-boundary.test.ts`,
 * which keeps the rule and the plugin over fixture trees): this one reads the checkout's
 * `apps/web`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const WEB = path.resolve(__dirname, '../../../../../apps/web')

describe('at resolution: the Vite plugin the app config installs', () => {
  it('is installed by both of the app’s configs', () => {
    for (const config of ['vite.config.ts', 'vitest.config.ts']) {
      expect(readFileSync(path.join(WEB, config), 'utf8'), config).toMatch(
        /packageBoundaryPlugin\(/
      )
    }
  })
})
