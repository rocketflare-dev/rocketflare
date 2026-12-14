/**
 * The app's inputs to the kit checks, as the test kit reads them (`src/fixtures/kit-checks.ts`),
 * and the platform suites a swapped platform runs (`src/conformance/platform-app.ts`): a key no
 * check reads fails, an entry without a reason fails, an entry that excused nothing is named, and
 * a suite the app says nothing of is missing while one it calls `null` is not offered.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLATFORM_SUITES, platformSuitesOf } from '../../src/conformance/platform-app'
import {
  exemptionHint,
  kitChecksProblems,
  kitChoice,
  unusedEntries,
} from '../../src/fixtures/kit-checks'

describe("the app's kit-checks.ts", () => {
  it('an empty file is fine', () => {
    expect(kitChecksProblems({})).toEqual([])
  })

  it('a key no check reads, an entry without a reason or a non-object fails, naming each', () => {
    expect(kitChecksProblems({ unscopedAlowlist: { a: 'x' } }, ['unscopedAllowlist'])).toEqual([
      'unscopedAlowlist: no kit check of this release reads it (unscopedAllowlist)',
    ])
    expect(
      kitChecksProblems({ unscopedAllowlist: { 'src/a.ts': '', 'src/b.ts': 'why' } }, [
        'unscopedAllowlist',
      ])
    ).toEqual(['unscopedAllowlist › src/a.ts: no reason'])
    expect(kitChecksProblems({ unscopedAllowlist: ['src/a.ts'] }, ['unscopedAllowlist'])).toEqual([
      'unscopedAllowlist: not an object of entries, each naming what it excuses → why',
    ])
    expect(kitChecksProblems(null)).toEqual([expect.stringMatching(/not an object/)])
    // With no key read, every key is unknown.
    expect(kitChecksProblems({ anything: {} }, [])).toEqual([
      'anything: no kit check of this release reads it (none reads an input yet)',
    ])
  })

  it('takes an entry object carrying a reason (a route waiver), and fails one without', () => {
    const known = ['routeWaivers']
    const waiver = { reason: 'why', replacedBy: 'tests/api/own.test.ts' }
    expect(kitChecksProblems({ routeWaivers: { 'route:x A1': waiver } }, known)).toEqual([])
    expect(
      kitChecksProblems({ routeWaivers: { 'route:x A1': { replacedBy: 'x' } } }, known)
    ).toEqual(['routeWaivers › route:x A1: no reason'])
  })

  it('names the entries that excused nothing', () => {
    expect(unusedEntries({ a: 'x', b: 'y', c: 'z' }, ['b'])).toEqual(['a', 'c'])
  })
})

describe('an opinion check (a kit choice)', () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })
  const checkout = (app: object | null) => {
    const root = mkdtempSync(path.join(tmpdir(), 'kit-choice-'))
    made.push(root)
    writeFileSync(path.join(root, '.rocketflare.json'), JSON.stringify({ app }))
    return root
  }

  it('fails in the kit repository, and warns in an app with a line per problem', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    expect(kitChoice('x', ['a', 'b'], 'fix it', checkout(null))).toEqual(['a', 'b'])
    expect(write).not.toHaveBeenCalled()
    expect(kitChoice('x', ['a', 'b'], 'fix it', checkout({ slug: 'acme' }))).toEqual([])
    expect(write.mock.calls.map(c => c[0])).toEqual([
      '⚠ [kit-check] x: a\n',
      '⚠ [kit-check] x: b\n',
      '  fix it\n',
    ])
  })

  it('a missing exemption names the exact kit-checks.ts key', () => {
    expect(exemptionHint('unscopedAllowlist', 'src/a.ts')).toContain(
      "apps/web/src/kit-checks.ts under `unscopedAllowlist`: { 'src/a.ts':"
    )
  })
})

describe('the platform suites over an app’s own platform', () => {
  it('runs the ones handed in, skips the ones said absent, misses the rest', () => {
    const jobs = { name: 'x' } as never
    const { run, none, missing } = platformSuitesOf({ jobs, storage: [jobs, jobs], mailer: null })
    expect(run).toEqual([
      { suite: 'jobs', implementations: [jobs] },
      { suite: 'storage', implementations: [jobs, jobs] },
    ])
    expect(none).toEqual(['mailer'])
    expect(missing).toEqual(PLATFORM_SUITES.filter(s => !['jobs', 'storage', 'mailer'].includes(s)))
    expect(PLATFORM_SUITES).toHaveLength(10)
  })
})
