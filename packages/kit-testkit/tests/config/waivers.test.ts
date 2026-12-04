/**
 * Waiving one route conformance case (`src/conformance/waivers.ts`): a waived case is skipped
 * with its reason shown, a waiver no case matched fails the suite, a reason too short to say
 * anything is refused, a case that guards authentication or tenant isolation is never waived, a
 * permission case only with the app's own replacement test, and an old case name still resolves.
 * The first two run a fixture suite in a vitest of its own, since a failing suite is what one of
 * them proves.
 */

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ROUTE_CASE_ALIASES, ROUTE_CASES } from '../../src/conformance/routes/cases'
import {
  type CaseCatalogue,
  caseIdOf,
  planWaivers,
  staleWaivers,
  WaiverError,
} from '../../src/conformance/waivers'

const ROUTES: CaseCatalogue = { cases: ROUTE_CASES, aliases: ROUTE_CASE_ALIASES }
const REASON = 'The app ingests every upload as a new document, by its own policy'

/** The problems `planWaivers` names, or [] when it accepts. */
function refused(waive: Record<string, unknown>, catalogue = ROUTES, root?: string): string[] {
  try {
    planWaivers('route:documents', waive as never, catalogue, root)
    return []
  } catch (err) {
    if (err instanceof WaiverError) return [...err.problems]
    throw err
  }
}

/**
 * A route suite run with waivers, written for each run under the package's `node_modules/.cache`
 * (a place the repository's scanners skip, from which `vitest` resolves): a suite file is a
 * conformance marker, and a marker in the tree that no app test runs fails the conformance check.
 * `WAIVE` picks the waiver: `ok`, a real one; `stale`, one more that no case matches.
 */
const FIXTURE = (marker: string) => `
import { expect, it } from 'vitest'
import { conformance } from ${JSON.stringify(marker)}

const suite = conformance('route:me', host => \`route:me over \${host.name}\`, () => {
  it('Y1 me.get: runs', () => expect(1).toBe(1))
  it('Y2 me.update: the app changed this route on purpose', () => expect(1).toBe(2))
})

const changed = 'Names come from the identity provider, so renames are refused'
suite({
  name: 'the fixture',
  waive: process.env.WAIVE === 'stale'
    ? { 'route:me Y2': changed, 'route:me Y3': 'Preferences live in the identity provider here too' }
    : { 'route:me Y2': changed },
})
`

/** The fixture suite in a vitest of its own: its output and exit status. */
function runFixture(waive: 'ok' | 'stale'): { out: string; status: number | null } {
  const require = createRequire(import.meta.url)
  const vitest = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs')
  const cache = path.resolve(import.meta.dirname, '../../node_modules/.cache')
  fs.mkdirSync(cache, { recursive: true })
  const root = fs.mkdtempSync(path.join(cache, 'waivers-'))
  try {
    const marker = path.resolve(import.meta.dirname, '../../src/conformance/index.ts')
    fs.writeFileSync(path.join(root, 'waived.fixture.ts'), FIXTURE(marker))
    fs.writeFileSync(
      path.join(root, 'vitest.config.mjs'),
      "export default { test: { include: ['waived.fixture.ts'], watch: false } }\n"
    )
    const res = spawnSync(process.execPath, [vitest, 'run', '--root', root, '--reporter=verbose'], {
      encoding: 'utf8',
      env: { ...process.env, WAIVE: waive, NO_COLOR: '1', FORCE_COLOR: '0' },
    })
    return { out: `${res.stdout}${res.stderr}`, status: res.status }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

describe('a waived case, run', () => {
  it('is skipped with its reason shown, and every other case still runs', () => {
    const { out, status } = runFixture('ok')
    expect(status).toBe(0)
    expect(out).toContain('Y1 me.get: runs')
    expect(out).toMatch(
      /Y2 me\.update.*\[waived: Names come from the identity provider, so renames are refused\]/
    )
    expect(out).toContain('1 passed | 1 skipped')
  })

  it('fails the suite when a waiver matched no case', () => {
    const { out, status } = runFixture('stale')
    expect(status).not.toBe(0)
    expect(out).toContain('Waivers that matched no case this run: route:me Y3')
  })
})

describe('planWaivers', () => {
  it("takes a behaviour case's waiver with a reason, keyed by its id for its own suite", () => {
    expect(
      [...planWaivers('route:documents', { 'route:documents D3': REASON }, ROUTES)].map(
        ([id]) => id
      )
    ).toEqual(['D3'])
    // Another suite's waiver is checked here too, and left to its own suite.
    expect(planWaivers('route:me', { 'route:documents D3': REASON }, ROUTES).size).toBe(0)
  })

  it('refuses a key that names no case', () => {
    expect(refused({ 'route:documents D99': REASON })).toEqual([
      expect.stringContaining('"route:documents D99" names no case'),
    ])
    expect(refused({ 'route:nope D3': REASON })).toHaveLength(1)
    expect(refused({ D3: REASON })).toHaveLength(1)
  })

  it('refuses an empty or too-short reason', () => {
    for (const reason of ['', '   ', 'changed', 'we changed it on purpose']) {
      expect(refused({ 'route:documents D3': reason })).toEqual([
        expect.stringContaining('too short'),
      ])
    }
  })

  it('never waives a case that guards authentication or tenant isolation, and says what to do', () => {
    const [isolation] = refused({ 'route:auth U4': REASON })
    expect(isolation).toContain('proves tenant-isolation and is never waived')
    expect(isolation).toContain('restore the route so a person acts only in an organisation')
    expect(refused({ 'route:auth U5': REASON })[0]).toContain('proves authentication')
    // A generated sign-in case, too, even in the replacement form.
    expect(
      refused(
        { 'route:members members.list:sign-in': { reason: REASON, replacedBy: 'x.test.ts' } },
        { ...ROUTES, generated: id => (id.endsWith(':sign-in') ? 'authentication' : null) }
      )[0]
    ).toContain('proves authentication')
  })

  it('waives a permission case only with a test of the app that names the case', () => {
    expect(refused({ 'route:documents D10': REASON })[0]).toContain(
      "restore the route's check, or waive it with { reason, replacedBy }"
    )
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'waivers-'))
    try {
      fs.writeFileSync(path.join(root, 'other.test.ts'), '// nothing here\n')
      fs.writeFileSync(
        path.join(root, 'reembed.test.ts'),
        '// Replaces route:documents D10: every member may re-embed in this app.\n'
      )
      const as = (replacedBy: string) => ({
        'route:documents D10': { reason: REASON, replacedBy },
      })
      expect(refused(as('missing.test.ts'), ROUTES, root)[0]).toContain('is not a test file')
      expect(refused(as('other.test.ts'), ROUTES, root)[0]).toContain('is not a test file')
      expect(refused(as('reembed.test.ts'), ROUTES, root)).toEqual([])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('names every problem at once', () => {
    expect(
      refused({ 'route:documents D99': REASON, 'route:auth U4': REASON, 'route:me Y1': 'x' })
    ).toHaveLength(3)
  })

  it('resolves a renamed case by its old name, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const renamed: CaseCatalogue = {
      cases: { 'route:documents': { D3: 'behaviour' } },
      aliases: { 'route:documents D3old': 'route:documents D3' },
    }
    const planned = planWaivers('route:documents', { 'route:documents D3old': REASON }, renamed)
    expect([...planned]).toEqual([['D3', REASON]])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('write "route:documents D3"'))
    warn.mockRestore()
  })
})

describe('the parts the suite hook uses', () => {
  it('reads a case id from the head of a test name', () => {
    expect(caseIdOf('M2 members.update-role: the member and the role')).toBe('M2')
    expect(caseIdOf('U8b auth.dev-login: an address behind single sign-on')).toBe('U8b')
    expect(caseIdOf('members.list: refuses a request with no credentials, 401')).toBeNull()
  })

  it('names each waiver no test matched', () => {
    const planned = new Map([
      ['D3', REASON],
      ['D4', REASON],
    ])
    expect(staleWaivers('route:documents', planned, new Set(['D3', 'D4']))).toBeNull()
    expect(staleWaivers('route:documents', planned, new Set(['D3']))?.message).toContain(
      'route:documents D4'
    )
  })
})
