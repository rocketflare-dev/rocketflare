/**
 * Testing a CLI command in-process, as kit-cli tests its own: a context that is logged in, whose
 * `fetch` answers from a table of routes and records every call, and whose output and log are kept
 * in memory. A domain's or a plugin's CLI test imports this instead of copying the kit's helpers.
 *
 *     const t = await commandTestContext({
 *       routes: { '/api/example-sales/leads': () => jsonResponse(body) },
 *     })
 *     await runLeadsList(t.ctx)
 *     expect(t.out.content()).toContain('Ada Lovelace')
 *     expect(t.calls[0].url.searchParams.get('page')).toBeNull()
 *
 * Nothing touches the disk or the network: the key and server come from the context's own
 * environment, and a path no route names answers 404 in the error envelope. A command that reads a
 * closed set from `ctx.contracts` (an agent key, a feature name) is handed the app's contracts
 * (`contracts`); one that parses only its own domain's schemas needs none.
 */
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type CliNames, envNames } from '@rocketflare/kit-cli/cli-names'
import { createConfigStore } from '@rocketflare/kit-cli/config'
import type { CommandContext } from '@rocketflare/kit-cli/context'
import { createMemoryLogger } from '@rocketflare/kit-cli/logger'
import { createMemoryOutput } from '@rocketflare/kit-cli/output'
import type { FetchLike } from '@rocketflare/kit-cli/plugins/api'
import { buildKitContracts, type KitContracts } from '@rocketflare/kit-contracts/registry/contracts'

export type { FetchLike } from '@rocketflare/kit-cli/plugins/api'

/** One route's answer, from the request's URL and init. */
export type Route = (url: URL, init: RequestInit) => Response | Promise<Response>

/** A JSON response, as the server sends one. */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** A fetch answering by pathname, recording every call; an unknown path answers 404. */
export function mockFetch(routes: Record<string, Route>) {
  const calls: { url: URL; init: RequestInit }[] = []
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input)
    calls.push({ url, init })
    const route = routes[url.pathname]
    if (!route) return jsonResponse({ error: 'Not found', statusCode: 404, code: 'not_found' }, 404)
    return route(url, init)
  }
  return { fetch, calls }
}

/** The names a test context runs under when the test gives none. */
export const TEST_CLI_NAMES: CliNames = {
  bin: 'app',
  envPrefix: 'APP',
  configDir: '.app',
  apiKeyPrefix: 'app_',
  version: '0.0.0-test',
}

export interface CommandTestOptions {
  /**
   * The app's contracts (`@rocketflare/shared/contracts`), as the entry hands them. Without them,
   * the kit's own (no unit's), for a command that reads no closed set.
   */
  contracts?: KitContracts
  /** What the server answers, by pathname. */
  routes?: Record<string, Route>
  /** `--json` */
  json?: boolean
  /** Logged in with a key (the default), or not: then `requireClient` throws `NotLoggedInError`. */
  loggedIn?: boolean
  serverUrl?: string
  names?: CliNames
}

/** A context for running one command in-process, with what it fetched, printed and logged. */
export async function commandTestContext(options: CommandTestOptions) {
  const names = options.names ?? TEST_CLI_NAMES
  const json = options.json ?? false
  const ENV = envNames(names)
  const serverUrl = options.serverUrl ?? 'http://server.test'
  const env = {
    [ENV.url]: serverUrl,
    ...(options.loggedIn === false ? {} : { [ENV.apiKey]: `${names.apiKeyPrefix}test_key_0000` }),
  }
  // A directory that is never created: the config resolves from `env` alone.
  const store = createConfigStore({ names, env, dir: join(tmpdir(), `cli-test-${randomUUID()}`) })
  const { fetch, calls } = mockFetch(options.routes ?? {})
  const log = createMemoryLogger()
  const out = createMemoryOutput(json)
  const ctx: CommandContext = {
    store,
    config: await store.resolve(),
    json,
    log,
    out,
    fetch,
    open: async () => {},
    names,
    binName: names.bin,
    // The kit's own members only: what a package compiled without the app's units sees.
    contracts: options.contracts ?? (buildKitContracts([]) as unknown as KitContracts),
  }
  return { ctx, out, log, calls }
}
