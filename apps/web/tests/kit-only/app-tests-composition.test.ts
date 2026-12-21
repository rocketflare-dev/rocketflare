/**
 * The kit's own makeup, pinned here because the app's tests no longer pin it. Those tests assert
 * over what the app composes, read from its units (`@rocketflare/kit-testkit/fixtures/composition`),
 * so a copy that removed chat or knowledge passes them. In the kit they still assert as much as
 * before only because the kit composes every unit: that, and each default they used to name, is
 * held here.
 *
 * - The kit's app composes every kit unit, so every route suite runs in its route conformance test
 *   (`api/route-conformance`), the roles suite seeds documents (`api/roles-conformance*`) and the
 *   database suite runs its retrieval case (`driver/driver.test.ts`).
 * - Every route suite names the kit unit that owns its routes.
 * - The platform-read tables are exactly `chunks` and `documents`, both the knowledge unit's
 *   (`api/rls-coverage` holds the live policies to the composed units' declarations).
 * - The kit's tools are pinned by name in `tool-egress.test.ts` and `ai-units-removal.test.ts`
 *   (`config/tool-egress` reads them from the units); the kit's prompts in
 *   `ai-units-removal.test.ts` (kit-examples' `example-sales/api/prompt-visibility` reads a core one
 *   from the list).
 *
 * Kit-only: a copy's makeup is its own.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'

const TESTKIT = path.resolve(import.meta.dirname, '../../../../packages/kit-testkit')
const KIT_UNITS = Object.values(KIT_UNIT_IDS)

/** Each route suite's module, from the test kit's `exports` (the host is not a suite). */
function routeSuiteModules(): string[] {
  const manifest = JSON.parse(readFileSync(path.join(TESTKIT, 'package.json'), 'utf8')) as {
    exports: Record<string, string>
  }
  return Object.entries(manifest.exports)
    .filter(([key]) => key.startsWith('./conformance/routes/') && !key.endsWith('/host'))
    .map(([, file]) => path.join(TESTKIT, file))
}

describe("the kit's makeup, as the app's tests read it", () => {
  it('composes every kit unit', () => {
    const composed = kit.units.map(u => u.id)
    for (const id of KIT_UNITS) expect(composed, id).toContain(id)
  })

  it('every route suite names the kit unit that owns its routes', async () => {
    const files = routeSuiteModules()
    expect(files.length).toBeGreaterThanOrEqual(26)
    const units = new Map<string, string | null>()
    for (const file of files) {
      const exported = Object.values(await import(file)) as {
        contract?: string
        unit?: string | null
      }[]
      const suite = exported.find(e => e.contract?.startsWith('route:'))
      expect(suite, path.basename(file)).toBeDefined()
      units.set(String(suite?.contract), suite?.unit ?? null)
    }
    for (const [contract, unit] of units) expect(KIT_UNITS, contract).toContain(unit)
    // The optional units' suites, by name: removing chat or knowledge takes exactly these.
    const of = (unit: string) => [...units].filter(([, u]) => u === unit).map(([c]) => c)
    expect(of(KIT_UNIT_IDS.chat)).toEqual(['route:chat'])
    expect(of(KIT_UNIT_IDS.knowledge).sort()).toEqual(['route:documents', 'route:knowledge'])
  })

  it('declares exactly chunks and documents platform-read, both the knowledge unit’s', () => {
    const declared = kit.units.flatMap(u => (u.platformReadTables ?? []).map(t => [u.id, t]))
    expect(declared.sort()).toEqual([
      [KIT_UNIT_IDS.knowledge, 'chunks'],
      [KIT_UNIT_IDS.knowledge, 'documents'],
    ])
  })
})
