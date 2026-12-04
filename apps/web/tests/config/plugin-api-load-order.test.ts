/**
 * `@/plugins/api` must finish loading before any plugin module evaluates against it, and neither
 * server-side plugin entry may load the server barrel.
 *
 * **No entry reaches the barrel.** Every tree plugin imports `@/plugins/api` and many import
 * `@/plugins/api/peers`. Were either to reach `plugins/server.ts` at load, a test whose first
 * import is the plugin's own entry would load the barrel while that entry is still evaluating: the
 * barrel holds `undefined` for it, `UnitListError` follows at the first read of the unit list, and
 * under a shared module registry every later test file in the worker fails the same way (the 1.0
 * test kit loads the app only after a file's imports). Both read the assembled app at call time
 * instead (`units/app-units.ts`), and the test harness assembles it before such a file's tests.
 *
 * **The order of the re-exports.** The plugin API and the server barrel were in a cycle by design,
 * and a handful of kit modules read it at module scope. Enter the app through one plugin's module
 * (which is what a plugin's own test file does) and the chain is: plugin A → `@/plugins/api` →
 * … → `plugins/server.ts` → plugin B → `@/plugins/api` again, which is still loading. B then
 * evaluates against whatever parts of the API had finished, so a `createRouter()` at its module
 * scope throws `createRouter is not a function`. The bug only shows with two plugins installed.
 *
 * Which parts have finished depends on the ORDER of `plugins/api/index.ts`'s re-exports: every
 * module listed before the first one that reaches the barrel is complete when B runs. So the
 * rule is that only the modules in `MAY_REACH_BARREL` reach the barrel statically, and each sits
 * after `http.ts` (`createRouter`) and `ai.ts` (`defineTool`), the two values a plugin uses at
 * module scope. A new edge is cut by moving the value to a leaf module (`services/ai/fusion.ts`)
 * or by importing at call time (`searchKnowledge` loads `retrieval.ts` lazily).
 *
 * The scan follows runtime imports and re-exports only; `import type` / `export type` are erased
 * before anything evaluates.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { importTarget, kitFile, kitFiles } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'

/** Repo-relative throughout; kit-sdk's files by package and subpath, wherever kit-sdk is. */
const REPO = path.resolve(__dirname, '../../../..')
const API_INDEX = 'apps/web/src/plugins/api/index.ts'
const API_PEERS = 'apps/web/src/plugins/api/peers.ts'
const BARREL = 'apps/web/src/plugins/server.ts'

/** Plugin API modules allowed to reach the barrel at load, each after the values below. */
const MAY_REACH_BARREL = [kitFile('kit-sdk/identity')]
/** Modules whose values a plugin uses at module scope; they must load before any barrel edge. */
const MUST_PRECEDE = [kitFile('kit-sdk/ai'), kitFile('kit-sdk/http')]

const SPECIFIER = /^(?:import|export)\s+(?!type\b)(?:[^'"]*?\bfrom\s+)?['"]([^'"]+)['"]/gm

const depsCache = new Map<string, string[]>()
function runtimeDeps(file: string): string[] {
  const cached = depsCache.get(file)
  if (cached) return cached
  const deps: string[] = []
  for (const match of readFileSync(path.join(REPO, file), 'utf8').matchAll(SPECIFIER)) {
    const resolved = importTarget(file, match[1] ?? '')
    if (resolved && /\.tsx?$/.test(resolved)) deps.push(resolved)
  }
  depsCache.set(file, deps)
  return deps
}

/** The shortest runtime import chain from `start` to the barrel, or null. */
function chainToBarrel(start: string): string[] | null {
  const parent = new Map<string, string | null>([[start, null]])
  const queue = [start]
  while (queue.length) {
    const file = queue.shift() as string
    for (const dep of runtimeDeps(file)) {
      if (parent.has(dep)) continue
      parent.set(dep, file)
      if (dep === BARREL) {
        const chain: string[] = []
        for (let at: string | null = dep; at; at = parent.get(at) ?? null) {
          chain.unshift(at)
        }
        return chain
      }
      queue.push(dep)
    }
  }
  return null
}

/** The plugin API's modules: kit-sdk's, and the app's own beside the index. */
const SDK_FILES = new Set(kitFiles('kit-sdk'))
const API_DIR = `${path.posix.dirname(API_INDEX)}/`
const apiModules = runtimeDeps(API_INDEX).filter(f => SDK_FILES.has(f) || f.startsWith(API_DIR))

describe('@/plugins/api load order', () => {
  it('loads no server barrel from either server-side plugin entry', () => {
    const chains = [API_INDEX, API_PEERS]
      .map(entry => chainToBarrel(entry))
      .filter((chain): chain is string[] => chain !== null)
      .map(chain => chain.join(' -> '))
    expect(
      chains,
      'read the assembled app at call time (`units/app-units.ts`), never the unit list or barrel'
    ).toEqual([])
  })

  it('reaches the server barrel only through the allowed modules', () => {
    const offenders = apiModules
      .filter(f => !MAY_REACH_BARREL.includes(f))
      .map(f => chainToBarrel(f))
      .filter((chain): chain is string[] => chain !== null)
      .map(chain => chain.join(' -> '))
    expect(
      offenders,
      'move the value to a leaf module or import it at call time (see this file)'
    ).toEqual([])
  })

  it('loads createRouter and defineTool before any module that reaches the barrel', () => {
    const order = apiModules
    const firstBarrel = order.findIndex(f => MAY_REACH_BARREL.includes(f))
    expect(firstBarrel).toBeGreaterThan(-1)
    for (const mod of MUST_PRECEDE) {
      expect(
        order.indexOf(mod),
        `${mod} must be re-exported before ${order[firstBarrel]}`
      ).toBeLessThan(firstBarrel)
    }
  })
})
