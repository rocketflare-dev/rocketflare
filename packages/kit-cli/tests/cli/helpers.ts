/** Shared test helpers: temp config dirs, a fetch mock, and an in-memory command context. */
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { contracts as appContracts } from '@rocketflare/shared/contracts'
import type { FetchLike } from '../../src/api'
import type { CliNames } from '../../src/cli-names'
import { type ConfigStore, createConfigStore } from '../../src/config'
import type { CommandContext } from '../../src/context'
import { createMemoryLogger } from '../../src/logger'
import { createMemoryOutput } from '../../src/output'

/** The names the CLI runs under, as its entry (`cli.ts`) passes them. */
export const TEST_NAMES: CliNames = {
  bin: 'rocketflare',
  envPrefix: 'ROCKETFLARE',
  configDir: '.rocketflare',
  apiKeyPrefix: 'rocketflare_',
  version: '0.0.0-test',
}

/**
 * The names the app's own entry (`apps/cli/src/cli.ts`) runs under, for the tests that run it as a
 * process: the app's slug in `.rocketflare.json` (the kit's name in the kit repository), in the
 * four forms the rename writes into the entry. This package is the same in every app, so it reads
 * the app's names rather than carrying them.
 */
export const APP_NAMES: CliNames = (() => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dirname, '../../../../.rocketflare.json'), 'utf8')
  ) as { kit?: { name?: string }; app?: { slug?: string } | null }
  const slug = manifest.app?.slug ?? manifest.kit?.name ?? 'rocketflare'
  const snake = slug.replaceAll('-', '_')
  return {
    bin: slug,
    envPrefix: snake.toUpperCase(),
    configDir: `.${slug}`,
    apiKeyPrefix: `${snake}_`,
    version: '0.0.0-test',
  }
})()

/** A key in the app's own prefix, for the tests that run the app's entry. */
export const APP_KEY = `${APP_NAMES.apiKeyPrefix}test_0123456789abcdefghijklmnopqrstuvwxyz`

export async function tempStore(env: Record<string, string | undefined> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'rocketflare-cli-test-'))
  const store = createConfigStore({ names: TEST_NAMES, dir: join(dir, '.rocketflare'), env })
  return { dir, store, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

export type Route = (url: URL, init: RequestInit) => Response | Promise<Response>

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** A fetch that dispatches on pathname and records every call. */
export function mockFetch(routes: Record<string, Route>) {
  const calls: { url: URL; init: RequestInit }[] = []
  const fetchImpl: FetchLike = async (input, init = {}) => {
    const url = new URL(input)
    calls.push({ url, init })
    const route = routes[url.pathname]
    if (!route) return jsonResponse({ error: 'Not found', statusCode: 404, code: 'not_found' }, 404)
    return route(url, init)
  }
  return { fetch: fetchImpl, calls }
}

export interface TestContextOptions {
  store: ConfigStore
  fetch?: FetchLike
  json?: boolean
  server?: string
  open?: (url: string) => Promise<unknown>
  /** The contracts the context carries: the app's, as the entry hands them, unless a test says. */
  contracts?: KitContracts
}

export async function testContext(options: TestContextOptions) {
  const log = createMemoryLogger()
  const out = createMemoryOutput(options.json ?? false)
  const config = await options.store.resolve({ serverUrl: options.server })
  const ctx: CommandContext = {
    store: options.store,
    config,
    json: options.json ?? false,
    log,
    out,
    fetch: options.fetch ?? (() => Promise.reject(new Error('fetch not mocked'))),
    open: options.open ?? (async () => {}),
    names: TEST_NAMES,
    binName: TEST_NAMES.bin,
    contracts: options.contracts ?? appContracts,
  }
  return { ctx, log, out }
}

export const TEST_KEY = 'rocketflare_test_0123456789abcdefghijklmnopqrstuvwxyz'
export const TENANT_ID = '11111111-2222-4333-8444-555555555555'
export const USER_ID = '99999999-8888-4777-8666-555555555555'

/** Request headers of the i-th recorded call (empty object when absent). */
export function headersOf(calls: { init: RequestInit }[], i = 0): Record<string, string> {
  return (calls[i]?.init.headers ?? {}) as Record<string, string>
}

/** Await a promise expected to reject and return the error (typed loosely for assertions). */
export async function captureError(promise: Promise<unknown>): Promise<any> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected promise to reject')
}
