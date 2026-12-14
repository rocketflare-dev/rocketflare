// The test kit's fixture app: a snapshot of the kit's `apps/web/tests/test-app.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app hands itself to the test kit, as `src/kit.ts` hands itself to the entry points: a setup
 * file of every test project (`vitest.config.ts`, and the eval suites' `apps/evals/setup.ts`). The
 * test kit imports nothing of the app's (`packages/kit-testkit/src/fixtures/test-app.ts` says why, and when this
 * loads): its unit list and database opener (`kit`), the schema the harness's pooled handle is
 * opened over, the Hono app, the unit lists a fixture is spliced into, and its UI assembly
 * (`ui/kit.ts`), which `renderWithProviders` mounts, that harness itself, and its inputs to the kit
 * checks (`src/kit-checks.ts`).
 *
 * Registering the loader imports nothing, so a test file's `vi.mock` still applies to the app.
 */
import { provideTestApp } from '../../../src/fixtures/test-app'

provideTestApp(async () => {
  // One at a time, the app first, as its entry imports it: a concurrent import of a barrel the
  // app also imports can meet a test file's `vi.mock` factory half-way and get the real module.
  const { kit } = await import('../src/kit')
  const { registeredSchema: schema } = await import('../src/db/registered-schema')
  const { pluginUnit, serverUnits } = await import('../src/units/server')
  return {
    kit,
    schema,
    // Imported on the first request only: a file that sends none does not load every route.
    app: async () => (await import('../src/api')).app,
    buildApp: async () => {
      await import('../src/api')
    },
    installPlugins: (fixtures, { replace }) => {
      // The two lists a reader may hold: `kit.units` and the plugin-and-domain half it joins.
      const lists = [kit.units, serverUnits] as unknown as object[][]
      const saved = lists.map(list => [...list])
      const units = fixtures.map(f => pluginUnit(f as never)) as object[]
      for (const list of lists) {
        const kitUnits = list.filter(u => (u as { kind?: string }).kind === 'kit')
        const plugins = list.filter(u => (u as { kind?: string }).kind === 'plugin')
        const rest = list.filter(u => !['kit', 'plugin'].includes((u as { kind: string }).kind))
        list.splice(
          0,
          list.length,
          ...kitUnits,
          ...(replace ? units : [...plugins, ...units]),
          ...(replace ? [] : rest)
        )
      }
      return () => {
        for (const [i, list] of lists.entries()) list.splice(0, list.length, ...(saved[i] ?? []))
      }
    },
    // The browser half, imported on the first call: only a file rendering through it loads it.
    kitUi: async () => (await import('../src/ui/kit')).kitUi,
    // The UI test harness: the render over that assembly, and the sessions packed from the units.
    ui: async () => await import('./ui/helpers/renderWithProviders'),
    // The app's inputs to the kit checks (the always tier), read by the test kit's `kitChecks()`.
    checks: async () => (await import('../src/kit-checks')).default,
  }
})

/**
 * Also a global setup, before `packages/kit-testkit/src/setup/setup.ts` (which seeds through the harness): vitest wants a
 * function there, and registering the loader above is all this file does.
 */
export default function setup(): void {}
