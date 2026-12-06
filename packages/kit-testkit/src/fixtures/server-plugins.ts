/**
 * Fixture server plugins for one api test file WITHOUT `vi.mock('@/plugins/server')`, so the file
 * can share the `api` project's module registry.
 *
 * `withServerPlugins(fixtures)` splices the fixtures into the app's REAL unit lists in place
 * (`kit.units`, through the app's `tests/test-app.ts`) before the file's tests (`beforeAll`) and
 * puts them back after them (`afterAll`). With `{ replace: true }` the installed plugins and the
 * app's domains are taken out for the file, which is what a mock that returned only the fixtures
 * did. It works only for code that reads the units at CALL time: the tool builder
 * (`buildAgentTools`), the MCP listing, the tenant hooks and the event subscribers. A consumer that
 * builds once from the list — the app itself (its route mounts and prefixes, built at its first
 * request) — or memoises its first read (the agent registry) has already read the installed
 * plugins and never sees a fixture, so a file testing one of those still mocks the barrel (and is
 * `// @vitest-isolate`).
 *
 * The readers that build or memoise once (the app, `knowledgeEntityTypes(units)`) are warmed from
 * the installed plugins first, so a fixture can never be the set they hold for every later file in
 * the worker. A test that needs a fixture in one of them cannot use this.
 */

import { knowledgeEntityTypes } from '@rocketflare/kit-ai/knowledge/facts/internal/registry'
import { afterAll, beforeAll } from 'vitest'
import { testHost } from './entry-points'
import { loadTestApp } from './test-app'

/** The lists are the app's, spliced by its `tests/test-app.ts`; a fixture is any server plugin. */
export function withServerPlugins<P extends object>(
  fixtures: readonly P[],
  options: { replace?: boolean } = {}
): void {
  let undo: (() => void) | null = null
  beforeAll(async () => {
    const app = await loadTestApp()
    await app.buildApp()
    knowledgeEntityTypes(testHost.units)
    undo = app.installPlugins(fixtures, options)
  })
  afterAll(() => {
    undo?.()
    undo = null
  })
}
