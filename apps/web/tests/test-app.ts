/**
 * The app hands itself to the test kit, as `src/kit.ts` hands itself to the entry points: a setup
 * file of every test project (`vitest.config.ts`, and the eval suites' `apps/evals/setup.ts`). The
 * test kit imports nothing of the app's (`packages/kit-testkit/src/fixtures/test-app.ts` says why, and when this
 * loads): its unit list and database opener (`kit`), the schema the harness's pooled handle is
 * opened over, the Hono app, the two barrels a fixture is spliced into, and its UI assembly
 * (`ui/kit.ts`), which `renderWithProviders` mounts, and that harness itself.
 *
 * Registering the loader imports nothing, so a test file's `vi.mock` still applies to the app.
 */
import { provideTestApp } from '@rocketflare/kit-testkit/fixtures/test-app'

provideTestApp(
  async () => {
    // One at a time, the app first, as its entry imports it: a concurrent import of a barrel the
    // app also imports can meet a test file's `vi.mock` factory half-way and get the real module.
    const { kit } = await import('@/kit')
    const { registeredSchema: schema } = await import('@/db/registered-schema')
    const { serverPlugins } = await import('@/plugins/server')
    const { APP_DOMAINS } = await import('@/app')
    return {
      kit,
      schema,
      // Imported on the first request only: a file that sends none does not load every route.
      app: async () => (await import('@/api/index')).app,
      buildApp: async () => {
        ;(await import('@/api/index')).theApp()
      },
      plugins: serverPlugins as unknown[],
      domains: APP_DOMAINS as unknown as unknown[],
      // The browser half, imported on the first call: only a file rendering through it loads it.
      kitUi: async () => (await import('@/ui/kit')).kitUi,
      // The UI test harness: the render over that assembly, and the sessions packed from the units.
      ui: async () => await import('./ui/helpers/renderWithProviders'),
    }
  },
  {
    // The plugin API reads the assembled app when called, and a plugin's own test imports it with
    // no test kit module: loaded then too, after the file's imports (`units/app-units.ts`). A file
    // that mocks the module whole has no such reader.
    wanted: async () => {
      const units: Partial<typeof import('@/units/app-units')> = await import('@/units/app-units')
      return units.assembledAppWanted?.() ?? false
    },
  }
)

/**
 * Also a global setup, before `packages/kit-testkit/src/setup/setup.ts` (which seeds through the harness): vitest wants a
 * function there, and registering the loader above is all this file does.
 */
export default function setup(): void {}
