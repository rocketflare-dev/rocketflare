/**
 * The database conformance suites ship to every copy: no `kitOnly` glob in the kit's lists reaches
 * them. Moved from kit-testkit's `tests/config/conformance-suites-skip-nothing.test.ts` (kit 1.6): it
 * reads the kit's lists (`packages/kit-tools/kit.json`), a fact of the kit's tree.
 */
import path from 'node:path'
import { readKitLists } from '@rocketflare/kit-tools/repository/internal/kit-lists'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
/** The driver checks (`checks/driver/`), the host they open the database with and the suites they run. */
const SUITES = [
  path.join(REPO, 'packages/kit-testkit/src/conformance/index.ts'),
  path.join(REPO, 'packages/kit-testkit/src/conformance/database.ts'),
  path.join(REPO, 'packages/kit-testkit/src/conformance/database-host.ts'),
  path.join(REPO, 'packages/kit-testkit/checks/driver/driver.test.ts'),
]

describe('the database conformance suites', () => {
  it('ship to every copy: no kitOnly glob reaches them', () => {
    // The kit's lists (`packages/kit-tools/kit.json`, or an older tree's `.rocketflare.json`): an
    // empty list would pass this vacuously, so it fails instead.
    const { kitOnly = [] } = readKitLists(REPO) as { kitOnly?: string[] }
    expect(kitOnly.length, 'kitOnly: no list read').toBeGreaterThan(0)
    for (const glob of kitOnly) {
      const prefix = glob.replace(/\*.*$/, '')
      for (const file of SUITES.map(f => path.relative(REPO, f).split(path.sep).join('/')))
        expect(file.startsWith(prefix), `${glob}: ${file}`).toBe(false)
    }
  })
})
