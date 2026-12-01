/**
 * The app under test, as the test kit receives it.
 *
 * The test kit drives an app it does not own: the app's units, its database opener and schema, its
 * Hono app and the two lists a fixture is spliced into. It imports none of them. The app hands them
 * in from ONE file of its own, `tests/test-app.ts`, which every test project loads as a setup file:
 * it calls {@link provideTestApp} with a loader, and the loader imports the app only when it runs.
 *
 * **Why a loader, and why it runs late.** A setup file shares the test file's module registry and
 * runs before it. A static import of the app there would evaluate the plugin barrels and every
 * service before the test file's `vi.mock` calls exist, so a mocked barrel would never be read
 * (`tests/api-setup.ts` says the same of the client). So nothing is imported when the loader is
 * registered. A test kit module that reads the app synchronously says so on import
 * ({@link needTestApp}), and each project's setup file runs {@link preloadTestApp} as a
 * `beforeAll`: after the test file's own imports and mocks, before its hooks and tests. A read
 * before that (while the file is being collected) fails naming the fix.
 *
 * Async readers (`request`, `withServerPlugins`, the cron and email dispatchers) await
 * {@link loadTestApp} themselves, so they work wherever the loader was registered.
 */
import type { Hono } from 'hono'
import type { AppEnv } from '@/api/types'
import type { RegisteredSchema } from '@/db/client'
import type { CoreHost, EnvHost } from '@/platform/host'

/** What the app hands the test kit (see the file header). */
export interface TestApp {
  /** The app's kit (`src/kit.ts`): its units, and config, platform and database per invocation. */
  readonly kit: CoreHost & EnvHost
  /** The app's whole schema (`db/schema`): what the harness's pooled handle is opened over. */
  readonly schema: RegisteredSchema
  /**
   * The app (`api/index.ts`), imported on the first call (only a file that sends a request loads
   * every route), and built at its first request over the units installed then.
   */
  app(): Promise<Pick<Hono<AppEnv>, 'fetch' | 'request'>>
  /** Build the app now (`theApp()`), so a later fixture splice is not the set it is built over. */
  buildApp(): Promise<void>
  /**
   * The installed plugins' barrel (`plugins/server.ts`) and the app's domains (`app.ts`), the live
   * arrays every unit reader joins: `withServerPlugins` splices fixtures into them in place.
   */
  readonly plugins: unknown[]
  readonly domains: unknown[]
}

export type TestAppLoader = () => Promise<TestApp>

let loader: TestAppLoader | null = null
let loading: Promise<TestApp> | null = null
let loaded: TestApp | null = null
let wanted = false

/**
 * Called by the app's `tests/test-app.ts`. Registering imports nothing. A setup file runs again for
 * every file of a shared-registry project; the first registration stands, so the app loads once.
 */
export function provideTestApp(load: TestAppLoader): void {
  loader ??= load
}

const NOT_PROVIDED =
  'The test kit has no app: add `./tests/test-app.ts` to this vitest project’s `setupFiles` ' +
  '(the app hands itself to the test kit there).'

/** The app, imported on the first call (and once per module registry). */
export function loadTestApp(): Promise<TestApp> {
  if (!loader) return Promise.reject(new Error(NOT_PROVIDED))
  loading ??= loader().then(app => {
    loaded = app
    return app
  })
  return loading
}

/**
 * The app, for a synchronous reader. Loaded by {@link preloadTestApp} when a test kit module asked
 * for it ({@link needTestApp}); read before that, it throws naming the fix.
 */
export function testApp(): TestApp {
  if (loaded) return loaded
  throw new Error(
    loader
      ? 'The app under test was read before it loaded: a test kit value that reads it (the unit ' +
          'list, the database, the app) was used while the test file was being collected. Read ' +
          'it inside a hook or a test.'
      : NOT_PROVIDED
  )
}

/** A test kit module that reads the app synchronously calls this on import. */
export function needTestApp(): void {
  wanted = true
}

/**
 * For each project's setup file, as a `beforeAll`: load the app when a test kit module the test
 * file imported reads it synchronously.
 */
export async function preloadTestApp(): Promise<void> {
  if (wanted && loader) await loadTestApp()
}
