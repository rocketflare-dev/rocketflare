/**
 * Fixture server plugins for one api test file WITHOUT `vi.mock('@/plugins/server')`, so the file
 * can share the `api` project's module registry.
 *
 * `withServerPlugins(fixtures)` splices the fixtures into the REAL `serverPlugins` array in place
 * before the file's tests (`beforeAll`) and puts the array back after them (`afterAll`). With
 * `{ replace: true }` the installed plugins are taken out for the file, which is what a mock that
 * returned only the fixtures did. It works only for code that reads `serverPlugins` at CALL time:
 * the tool builder (`buildAgentTools`), the MCP listing, the tenant hooks and the event
 * subscribers (both over `kit.units`, which joins the barrel on every read). A consumer that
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

/**
 * The barrels are the app's (`plugins/server.ts`, `app.ts`), handed to the test kit by the app's
 * `tests/test-app.ts`; a fixture is any server plugin object.
 */
export function withServerPlugins<P extends object>(
  fixtures: readonly P[],
  options: { replace?: boolean } = {}
): void {
  let plugins: unknown[] = []
  // `replace` swaps the whole unit set, so the app's own domains step aside too.
  let domains: unknown[] = []
  let installed: unknown[] = []
  let appDomains: unknown[] = []
  beforeAll(async () => {
    const app = await loadTestApp()
    plugins = app.plugins
    domains = app.domains
    await app.buildApp()
    knowledgeEntityTypes(testHost.units)
    installed = [...plugins]
    appDomains = [...domains]
    if (options.replace) {
      plugins.splice(0, plugins.length, ...fixtures)
      domains.splice(0, domains.length)
    } else plugins.push(...fixtures)
  })
  afterAll(() => {
    plugins.splice(0, plugins.length, ...installed)
    domains.splice(0, domains.length, ...appDomains)
  })
}
