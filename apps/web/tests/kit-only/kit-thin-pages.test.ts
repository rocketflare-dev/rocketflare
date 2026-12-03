/**
 * The thin-pages measure (`pnpm kit:thin-pages`, docs/plans/hybrid-kit-1-0.md §8.2): each rule on
 * a fixture, then this checkout against its committed baseline in both directions (no new reason a
 * page is fat, no thinned one left recorded).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createResolver } from '../../../../scripts/lib/kit-boundaries.mjs'
import {
  AWAITING_DECISION,
  analysePages,
  BASELINE_FILE,
  compareBaseline,
  formatBaseline,
  type Importer,
  PAGES_ROOT,
  pageReasons,
  parseBaseline,
  ROUTE_TABLE,
} from '../../../../scripts/lib/kit-thin-pages.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const FILE = `${PAGES_ROOT}X.tsx`
/** The app alias as a fixture path; a kit package by the boundary check's own resolver. */
const realResolve = createResolver(REPO_ROOT)
const resolve = (from: string, spec: string) => {
  if (spec.startsWith('@/')) return { file: `apps/web/src/${spec.slice(2)}.ts` }
  const target = realResolve(from, spec)
  return 'file' in target ? { file: target.file } : null
}
const reasonsOf = (text: string, importers: Importer[] = []) =>
  pageReasons({ file: FILE, text, resolve, importers }).map(r => r.reason)

describe('the rules', () => {
  it('passes a page that only composes hooks and components', () => {
    const page = `
      import { useMembers } from '@/ui/hooks/useMembers'
      import { PageHeader } from '@/ui/components/shared'
      import type { QueryClient } from '@tanstack/react-query'
      export default function People() {
        const { data } = useMembers()
        const [open, setOpen] = useState(false)
        const { can } = usePermissions()
        return can('update', 'Member') ? <PageHeader title="People" /> : null
      }`
    expect(reasonsOf(page)).toEqual([])
  })

  it('flags the API client, fetch and the stream transports as api', () => {
    expect(reasonsOf(`import { api } from '@rocketflare/kit-ui/api/api-client'`)).toEqual(['api'])
    expect(reasonsOf(`import { x } from '@rocketflare/kit-ui/streams/aguiStream'`)).toEqual(['api'])
    expect(reasonsOf(`export default function P() { fetch('/api/x'); return null }`)).toEqual([
      'api',
    ])
    expect(reasonsOf(`const s = new EventSource('/x')`)).toEqual(['api'])
  })

  it("does not count reading the API client's error type or raising a toast as api", () => {
    expect(
      reasonsOf(`import { ApiError, showToast } from '@rocketflare/kit-ui/api/api-client'`)
    ).toEqual([])
    expect(reasonsOf(`import { ApiError, api } from '@rocketflare/kit-ui/api/api-client'`)).toEqual(
      ['api']
    )
    expect(reasonsOf(`import * as client from '@rocketflare/kit-ui/api/api-client'`)).toEqual([
      'api',
    ])
    expect(
      reasonsOf(`import { isAiNotConfigured } from '@rocketflare/kit-ui/streams/aguiStream'`)
    ).toEqual([])
    expect(
      reasonsOf(`import { runChatTurn } from '@rocketflare/kit-ui/streams/aguiStream'`)
    ).toEqual(['api'])
  })

  it('flags a value import of the query library, keys or client as query; a type import is not', () => {
    expect(reasonsOf(`import { useQuery } from '@tanstack/react-query'`)).toEqual(['query'])
    expect(reasonsOf(`import { queryKeys } from '@rocketflare/kit-ui/api/query-keys'`)).toEqual([
      'query',
    ])
    expect(reasonsOf(`import type { UseQueryResult } from '@tanstack/react-query'`)).toEqual([])
    expect(reasonsOf(`import { type UseQueryResult } from '@tanstack/react-query'`)).toEqual([])
  })

  it('flags a role comparison and a combined access rule as access, not one can()', () => {
    expect(reasonsOf(`const owner = tenant?.role === 'owner'`)).toEqual(['access'])
    expect(reasonsOf(`const ok = can('update', 'Member') && isGlobalAdmin`)).toEqual(['access'])
    expect(reasonsOf(`const ok = can('update', 'Member') && !can('delete', 'Member')`)).toEqual([
      'access',
    ])
    expect(reasonsOf(`const ok = can('update', 'Member') && open`)).toEqual([])
    // A chat message's role is not a tenant role.
    expect(reasonsOf(`const mine = m.role === 'assistant'`)).toEqual([])
  })

  it('flags a reducer, two effects or seven state cells as state', () => {
    expect(reasonsOf(`function P() { const [s, d] = useReducer(r, 0) }`)).toEqual(['state'])
    expect(reasonsOf(`function P() { useEffect(() => {}); useLayoutEffect(() => {}) }`)).toEqual([
      'state',
    ])
    expect(reasonsOf(`function P() { useEffect(() => {}) }`)).toEqual([])
    const cells = (n: number) => `function P() { ${'useState(0);'.repeat(n)} }`
    expect(reasonsOf(cells(6))).toEqual([])
    expect(reasonsOf(cells(7))).toEqual(['state'])
  })

  it('flags a top-level hook and 25 lines of top-level helpers', () => {
    expect(reasonsOf(`function useThing() { return 1 }`)).toEqual(['hook'])
    expect(reasonsOf(`export const useThing = () => 1`)).toEqual(['hook'])
    const helper = (lines: number) =>
      `function rule(x) {\n${'  x++\n'.repeat(lines - 2)}}\nexport default function P() {}`
    expect(reasonsOf(helper(24))).toEqual([])
    expect(reasonsOf(helper(25))).toEqual(['logic'])
  })

  it('flags an exported component reused by two files, or by one outside the pages', () => {
    const page = `export function Badge() { return null }\nexport const PATH = '/x'`
    const importer = (file: string, ...names: string[]): Importer => ({
      file,
      names: new Set(names),
    })
    expect(reasonsOf(page, [importer(`${PAGES_ROOT}A.tsx`, 'Badge')])).toEqual([])
    expect(
      reasonsOf(page, [importer(ROUTE_TABLE, 'Badge'), importer(`${PAGES_ROOT}A.tsx`, 'Badge')])
    ).toEqual([])
    expect(
      reasonsOf(page, [
        importer(`${PAGES_ROOT}A.tsx`, 'Badge'),
        importer(`${PAGES_ROOT}B.tsx`, 'Badge'),
      ])
    ).toEqual(['widget'])
    expect(reasonsOf(page, [importer('apps/web/src/ui/hooks/useX.ts', 'Badge')])).toEqual([
      'widget',
    ])
    // Reusing only data is not reusing a widget.
    expect(
      reasonsOf(page, [
        importer(`${PAGES_ROOT}A.tsx`, 'PATH'),
        importer(`${PAGES_ROOT}B.tsx`, 'PATH'),
      ])
    ).toEqual([])
  })
})

describe('the ratchet', () => {
  it('matches the committed baseline: no new reason, and every thinned one removed', () => {
    const pages = analysePages(REPO_ROOT)
    expect(pages.length).toBeGreaterThan(50)
    const recorded = parseBaseline(readFileSync(path.join(REPO_ROOT, BASELINE_FILE), 'utf8'))
    expect(
      compareBaseline(pages, recorded),
      'added: move the work into ui/hooks, ui/lib or ui/components; fixed: run `pnpm kit:thin-pages --update`'
    ).toEqual({ added: [], fixed: [] })
  })

  it('names the decision a page waits on, and only for a page still fat', () => {
    const pages = analysePages(REPO_ROOT)
    const fat = new Set(pages.filter(p => p.reasons.length > 0).map(p => p.file))
    for (const file of Object.keys(AWAITING_DECISION)) expect(fat, file).toContain(file)
    const text = formatBaseline(pages)
    for (const [file, note] of Object.entries(AWAITING_DECISION))
      expect(text).toContain(`# Awaiting a decision: ${note}\n${file} [`)
    expect(readFileSync(path.join(REPO_ROOT, BASELINE_FILE), 'utf8')).toBe(text)
  })
})
