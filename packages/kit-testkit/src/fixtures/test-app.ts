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
 * (`packages/kit-testkit/src/setup/api-setup.ts` says the same of the client). So nothing is imported when the loader is
 * registered. A test kit module that reads the app synchronously says so on import
 * ({@link needTestApp}), and so may the app's own modules that read the assembled app when called
 * (the `wanted` the app passes with its loader: its plugin API does); each project's setup file
 * runs {@link preloadTestApp} as a `beforeAll`: after the test file's own imports and mocks,
 * before its hooks and tests. A read before that (while the file is being collected) fails naming
 * the fix.
 *
 * Async readers (`request`, `withServerPlugins`, the cron and email dispatchers) await
 * {@link loadTestApp} themselves, so they work wherever the loader was registered.
 *
 * **The UI assembly is loaded on demand.** `kitUi()` imports the app's `ui/kit.ts` (React, every
 * unit's UI entry) only for a file that renders through the harness: `renderWithProviders` asks for
 * it on import ({@link needTestKitUi}), {@link preloadTestApp} loads it, and
 * {@link testAppKitUi} reads it. An api test never loads the browser half. The app's UI test
 * harness (the render and the session fixtures, {@link UiHarness}) is handed in the same way and
 * loaded with it: the test kit re-exports it without importing the app.
 */

import type { KitChecks } from '@rocketflare/kit-contracts/checks'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import type { RegisteredSchema } from '@rocketflare/kit-core/db/client'
import type { AppEnv } from '@rocketflare/kit-core/http/types'
import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { KitUi } from '@rocketflare/kit-ui/kit-ui'
import type { QueryClient } from '@tanstack/react-query'
import type { RenderResult } from '@testing-library/react'
import type { Hono } from 'hono'
import type { ReactElement } from 'react'
import type { PlatformImplementations } from '../conformance/platform-app'
import type { ProviderOptions } from './ui'

/**
 * The app's UI test harness, as the test kit re-exports it (`@testkit/integration`): the render,
 * whose provider tree mounts the app's UI assembly, and the session fixtures, whose permissions are
 * packed from the app's units. The app's `tests/ui/helpers/renderWithProviders.tsx`.
 */
export interface UiHarness {
  renderWithProviders(
    ui: ReactElement,
    options?: ProviderOptions
  ): { queryClient: QueryClient } & RenderResult
  rulesFor(
    role: RegisteredRole | null,
    isGlobalAdmin?: boolean,
    features?: string[],
    userId?: string
  ): SessionResponse['permissions']
  makeSession(overrides?: Partial<SessionResponse>): SessionResponse
}

/** What the app hands the test kit (see the file header). */
interface TestApp {
  /** The app's kit (`src/kit.ts`): its units, and config, platform and database per invocation. */
  readonly kit: CoreHost & EnvHost
  /** The app's whole schema (`db/schema`): what the harness's pooled handle is opened over. */
  readonly schema: RegisteredSchema
  /**
   * The app (`api/index.ts`), imported on the first call (only a file that sends a request loads
   * every route), and built at its first request over the units installed then.
   */
  app(): Promise<Pick<Hono<AppEnv>, 'fetch' | 'request'>>
  /** Build the app now, so a later fixture splice is not the set it is built over. */
  buildApp(): Promise<void>
  /**
   * Splice fixture server plugins into the app's unit lists in place (`kit.units` and every list
   * the app derives from the same units), after its installed plugins; with `replace`, the
   * installed plugins and the app's domains step aside. Returns the undo.
   */
  installPlugins(fixtures: readonly object[], options: { readonly replace?: boolean }): () => void
  /** The app's UI assembly (`ui/kit.ts`), imported on the first call. */
  kitUi(): Promise<KitUi>
  /** The app's UI test harness ({@link UiHarness}), imported on the first call. */
  ui(): Promise<UiHarness>
  /**
   * The app's inputs to the kit checks (`src/kit-checks.ts`, `defineKitChecks`), imported on the
   * first call; read through `kitChecks()` (`fixtures/kit-checks`). Optional: an app whose
   * `tests/test-app.ts` predates it reads as having none, with a warning.
   */
  checks?(): Promise<KitChecks>
  /**
   * The app's own platform's implementations for the platform conformance suites, when its
   * `src/kit.ts` builds a platform other than the kit's Cloudflare one (`checks/platform/`, the
   * always tier, runs them). Not needed otherwise.
   */
  platform?(): Promise<PlatformImplementations>
}

type TestAppLoader = () => Promise<TestApp>

/** How the app registers its loader ({@link provideTestApp}). */
export interface TestAppOptions {
  /**
   * Whether a module of the app's that reads the assembled app when CALLED has been imported (its
   * plugin API, which a plugin's own test imports without any test kit module). Asked in the
   * `beforeAll`, after the file's imports: when true the app is loaded, as for a test kit reader.
   */
  readonly wanted?: () => boolean | Promise<boolean>
}

let loader: TestAppLoader | null = null
let appWanted: TestAppOptions['wanted'] | null = null
let loading: Promise<TestApp> | null = null
let loaded: TestApp | null = null
let wanted = false
let loadedKitUi: KitUi | null = null
let wantedKitUi = false
let loadedUi: UiHarness | null = null

/**
 * Called by the app's `tests/test-app.ts`. Registering imports nothing. A setup file runs again for
 * every file of a shared-registry project; the first registration stands, so the app loads once.
 */
export function provideTestApp(load: TestAppLoader, options: TestAppOptions = {}): void {
  if (loader) return
  loader = load
  appWanted = options.wanted ?? null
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

/** A test kit module that renders through the app's UI assembly calls this on import. */
export function needTestKitUi(): void {
  wanted = true
  wantedKitUi = true
}

/**
 * For each project's setup file, as a `beforeAll`: load the app when a test kit module the test
 * file imported reads it synchronously, or a module of the app's that reads it when called was
 * imported (the app's `wanted`), and its UI assembly when a test kit module renders through it.
 */
export async function preloadTestApp(): Promise<void> {
  if (!loader) return
  if (!wanted && !(appWanted && (await appWanted()))) return
  const app = await loadTestApp()
  if (wantedKitUi) {
    loadedKitUi ??= await app.kitUi()
    loadedUi ??= await app.ui()
  }
}

/** The app's UI test harness, for a synchronous reader (`@testkit/integration`'s render). */
export function testAppUi(): UiHarness {
  if (loadedUi) return loadedUi
  throw new Error(
    loader
      ? 'The app’s UI test harness was read before it loaded: render, and build a session or ' +
          'its rules, inside a hook or a test.'
      : NOT_PROVIDED
  )
}

/** The app's UI assembly, for a synchronous reader (`renderWithProviders`). */
export function testAppKitUi(): KitUi {
  if (loadedKitUi) return loadedKitUi
  throw new Error(
    loader
      ? 'The app’s UI assembly was read before it loaded: render inside a hook or a test, and ' +
          'import the harness (`renderWithProviders`) at the top of the file.'
      : NOT_PROVIDED
  )
}
