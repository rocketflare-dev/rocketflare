/**
 * The plugin UI kit (`@/plugins/api/ui`, `@/plugins/api/ui-wiring`) must not reach the Home PAGE
 * through any import, type-only included. Anything that typechecks a plugin page compiles this
 * graph — `apps/evals` does, through an analytics page — and Home is the page an app grows first:
 * as soon as it imported a component reading `import.meta.env`, `apps/evals` (no Vite client
 * types) failed TS2339 (#178). The core quick links are data in `pages/home-links.ts` for this
 * reason, as the settings tabs are in `pages/settings/tabs.ts`.
 *
 * And the wiring half must not reach a unit list AT RUNTIME: every unit's UI entry imports it, so a
 * runtime path from it back to the lists closes a cycle through the entry — imported first (a
 * plugin's own test, a domain's page), the entry's barrel line reads `undefined`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { importTarget, kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../..')
/** Repo-relative: the shell's UI barrel, and kit-sdk's wiring wherever kit-sdk is. */
const UI_BARREL = 'apps/web/src/plugins/api/ui.ts'
const UI_WIRING = kitFile('kit-sdk/ui-wiring')
const ENTRIES = [UI_BARREL, UI_WIRING]
const BANNED = ['apps/web/src/ui/pages/Home.tsx']

const SPECIFIER_RE = /(?:^|\s)(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]/g
/** The same, skipping whole `import type` / `export type` declarations (erased before anything runs). */
const RUNTIME_SPECIFIER_RE = /(?:^|\s)(?:import|export)\s(?!type\s)[^'"]*?from\s+['"]([^'"]+)['"]/g
/** The unit lists and the assembly that reads them. */
const UNIT_LISTS = [
  'apps/web/src/units/ui.ts',
  'apps/web/src/app-ui.ts',
  'apps/web/src/plugins/ui.ts',
  'apps/web/src/ui/kit.ts',
]

/**
 * Every source file reachable from `entry` (repo-relative) by static import or re-export, with the
 * path to it: the app's aliases, relative paths and the kit's packages by name, wherever they are.
 */
function reachable(entry: string, specifiers = SPECIFIER_RE): Map<string, string[]> {
  const seen = new Map<string, string[]>([[entry, [entry]]])
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.shift() as string
    const source = readFileSync(path.join(REPO, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const match of source.matchAll(specifiers)) {
      const target = importTarget(file, match[1])
      if (!target || seen.has(target) || !/\.tsx?$/.test(target)) continue
      seen.set(target, [...(seen.get(file) ?? []), target])
      queue.push(target)
    }
  }
  return seen
}

describe('the plugin UI kit import graph', () => {
  it.each(ENTRIES)('%s never reaches the Home page', entry => {
    const graph = reachable(entry)
    expect(graph.size).toBeGreaterThan(5)
    const hits = BANNED.map(b => graph.get(b)).filter(Boolean)
    expect(hits).toEqual([])
  })
})

describe('the UI wiring at runtime', () => {
  it('reaches no unit list, so a unit’s UI entry can be imported first', () => {
    const graph = reachable(UI_WIRING, RUNTIME_SPECIFIER_RE)
    expect(graph.size).toBeGreaterThan(5)
    const hits = UNIT_LISTS.map(b => graph.get(b)).filter(Boolean)
    expect(hits).toEqual([])
  })
})
