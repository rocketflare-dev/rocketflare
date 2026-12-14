/**
 * The upgrader's table of the tests kit 1.6 took out of an app's scaffold
 * (`packages/kit-tools/src/upgrade/moved-tests.mjs`) against this tree: a file it names as moved
 * is gone from the scaffold and every home it names is here; and every test the move record
 * (`scripts/lib/test-homes.json`) sends from the app's tests to a kit check has a row, so an
 * app's kept copy is never left without its why. Kit-only: the table describes the kit's release.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MOVED_TESTS } from '../../../../packages/kit-tools/src/upgrade/moved-tests.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const exists = (rel: string) => existsSync(path.join(REPO, rel))
const homes = JSON.parse(readFileSync(path.join(REPO, 'scripts/lib/test-homes.json'), 'utf8')) as {
  from: string
  to: string
}[]

describe('the moved-tests table', () => {
  it('names a home that is in this tree for every file this tree no longer ships', () => {
    const missing = MOVED_TESTS.filter(r => !exists(r.from)).flatMap(r =>
      r.to.filter(to => !exists(to)).map(to => `${r.from} → ${to}`)
    )
    expect(missing).toEqual([])
  })

  it('has a row for every app test the move record sends to a kit check', () => {
    const rows = new Set(MOVED_TESTS.map(r => r.from))
    const unlisted = homes
      .filter(h => /^apps\/web\/tests\/(api|config|driver|ui)\//.test(h.from))
      .filter(h => h.to.startsWith('packages/kit-testkit/checks/') && !exists(h.from))
      .map(h => h.from)
      .filter(from => !rows.has(from))
    expect([...new Set(unlisted)]).toEqual([])
  })
})
