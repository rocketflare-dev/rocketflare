/**
 * The route conformance case table (`src/conformance/routes/cases.ts`) is the suites' own: every
 * case a suite runs is in it under its contract, and nothing else is; no case is marked a weaker
 * guard than its test shows (a 401 is authentication at least, a 403 or a disabled feature a
 * permission at least); every alias leads to a case. `ROUTE-CASES.md`, the table an app reads its
 * case keys from, is written from it: `ROUTE_CASES_WRITE=1 pnpm test config
 * packages/kit-testkit/tests/config/route-cases.test.ts` rewrites it, and this test fails when it
 * is stale.
 */

import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  type CaseGuard,
  generatedRouteCase,
  ROUTE_CASE_ALIASES,
  ROUTE_CASES,
} from '../../src/conformance/routes/cases'

const DIR = path.resolve(import.meta.dirname, '../../src/conformance/routes')
const DOC = path.resolve(import.meta.dirname, '../../ROUTE-CASES.md')

interface ScannedCase {
  readonly id: string
  readonly titles: string[]
  readonly body: string
}

/** Each suite file's contract and its cases, read from the source: the head of each `it(` name. */
function scan(): Map<string, Map<string, ScannedCase>> {
  const out = new Map<string, Map<string, ScannedCase>>()
  for (const file of fs
    .readdirSync(DIR)
    .filter(f => f.endsWith('.ts'))
    .sort()) {
    const source = fs.readFileSync(path.join(DIR, file), 'utf8')
    const contract = /conformance\(\s*'(route:[^']+)'/.exec(source)?.[1]
    if (!contract) continue
    const starts = [...source.matchAll(/^\s*it\(\s*['`]([A-Z]+\d+[a-z]?) ([^'`]*)['`]/gm)]
    const cases = new Map<string, ScannedCase>()
    starts.forEach((m, k) => {
      const [, id = '', title = ''] = m
      const body = source.slice(m.index, starts[k + 1]?.index ?? source.length)
      const seen = cases.get(id)
      if (seen) seen.titles.push(title)
      cases.set(id, {
        id,
        titles: [...(seen?.titles ?? []), title],
        body: (seen?.body ?? '') + body,
      })
    })
    out.set(contract, cases)
  }
  return out
}

const STRICTNESS: Record<CaseGuard, number> = {
  behaviour: 0,
  permission: 1,
  authentication: 2,
  'tenant-isolation': 3,
}

/** The weakest guard a case's test shows. */
function floorOf(body: string): CaseGuard {
  if (/\b401\b/.test(body)) return 'authentication'
  if (/\b403\b|feature_disabled/.test(body)) return 'permission'
  return 'behaviour'
}

const WAIVABLE: Record<CaseGuard, string> = {
  behaviour: 'with a reason',
  permission: 'with a reason and the app’s replacement test',
  authentication: 'never',
  'tenant-isolation': 'never',
}

/** `ROUTE-CASES.md`, from the table and the suites' test names. */
function render(scanned: Map<string, Map<string, ScannedCase>>): string {
  const lines = [
    '# Route conformance cases',
    '',
    '<!-- Written by packages/kit-testkit/tests/config/route-cases.test.ts (ROUTE_CASES_WRITE=1): do not edit. -->',
    '',
    'Every case of the route conformance suites (`@rocketflare/kit-testkit/conformance/routes/…`),',
    'by the key an app writes in `RouteHost.waive` to waive it: `<contract> <case id>`. What a',
    'case guards decides whether it may be waived (`src/conformance/waivers.ts`): a behaviour case',
    'with a reason; a permission case only with `{ reason, replacedBy }`, naming the app’s own test',
    'that proves the route’s new rule; an authentication or tenant-isolation case never.',
    '',
    'Every `signed-in` and `session` route also has a generated case,',
    '`<contract> <route id>:sign-in` (no credentials is 401) and, for a `session` route,',
    '`<contract> <route id>:session-only` (an API key is 401): authentication, never waived.',
    '',
    'A case id is a public name: a renamed case keeps its old key working for one release',
    '(`ROUTE_CASE_ALIASES` in `src/conformance/routes/cases.ts`).',
    '',
  ]
  for (const contract of Object.keys(ROUTE_CASES).sort()) {
    lines.push(`## ${contract}`, '', '| Key | Guards | Waivable | The test |', '|---|---|---|---|')
    for (const [id, guard] of Object.entries(ROUTE_CASES[contract] ?? {})) {
      const titles = scanned.get(contract)?.get(id)?.titles ?? []
      const title = titles
        .join('; ')
        .replaceAll(`\${route.id}`, '<route id>')
        .replaceAll('|', '\\|')
      lines.push(`| \`${contract} ${id}\` | ${guard} | ${WAIVABLE[guard]} | ${title} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

describe('the route case table', () => {
  const scanned = scan()

  it('lists exactly the cases every suite runs, under its contract', () => {
    expect([...scanned.keys()].sort()).toEqual(Object.keys(ROUTE_CASES).sort())
    for (const [contract, cases] of scanned) {
      expect([contract, [...cases.keys()].sort()]).toEqual([
        contract,
        Object.keys(ROUTE_CASES[contract] ?? {}).sort(),
      ])
    }
  })

  it('marks no case weaker than its test shows', () => {
    const weaker: string[] = []
    for (const [contract, cases] of scanned) {
      for (const c of cases.values()) {
        const guard = ROUTE_CASES[contract]?.[c.id] ?? 'behaviour'
        if (STRICTNESS[guard] < STRICTNESS[floorOf(c.body)]) {
          weaker.push(`${contract} ${c.id}: ${guard}, its test shows ${floorOf(c.body)}`)
        }
      }
    }
    expect(weaker).toEqual([])
  })

  it('leads every alias to a case, from a name no case has now', () => {
    for (const [from, to] of Object.entries(ROUTE_CASE_ALIASES)) {
      const [contract = '', id = ''] = to.split(' ')
      expect(ROUTE_CASES[contract]?.[id], to).toBeDefined()
      const [oldContract = '', oldId = ''] = from.split(' ')
      expect(ROUTE_CASES[oldContract]?.[oldId], from).toBeUndefined()
    }
  })

  it('classes a generated sign-in case as authentication, and nothing else', () => {
    expect(generatedRouteCase('members.list:sign-in')).toBe('authentication')
    expect(generatedRouteCase('auth.session:session-only')).toBe('authentication')
    expect(generatedRouteCase('M2')).toBeNull()
  })

  it('ROUTE-CASES.md is the table, written from it', () => {
    const expected = render(scanned)
    if (process.env.ROUTE_CASES_WRITE === '1') fs.writeFileSync(DOC, expected)
    expect(fs.existsSync(DOC) ? fs.readFileSync(DOC, 'utf8') : '').toBe(expected)
  })
})
