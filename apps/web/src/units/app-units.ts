/**
 * The app's assembly (`kit`) for the two entries into the plugin API that the kit does not build:
 * a plugin's own Workflow class (`workflowCtx(step, env, config, logger)`, called from its
 * `run()`), which takes the app's unit list, platform and database opener from here; and a plugin
 * context a plugin assembled BY HAND (its own test building `{ db, cfg, env, scope }` for a tool
 * builder), which `@/plugins/api` fills with the app's list the way it fills a missing `platform`
 * from the bindings. Every context the kit builds carries its invocation's own instead, and
 * nothing else reads this.
 *
 * `src/kit.ts` hands itself in when it evaluates; `@/plugins/api` cannot import `kit` itself,
 * because `kit` imports every plugin and every plugin imports `@/plugins/api`. Nor can it import
 * the unit list (`units/server.ts`) or the plugin barrel: a test whose first import is a plugin's
 * own module would then load the barrel while that plugin's entry is still evaluating, and the
 * barrel would hold `undefined` for it. Shell: no kit package imports it.
 *
 * **The tests assemble the app for these readers.** The Worker assembles the app before any call.
 * A test may not have: a module that reads the app when it is called says so on import
 * ({@link readsAssembledApp}), and the test harness (`tests/test-app.ts`) then loads the app
 * before that file's tests run, after its own imports and `vi.mock` calls.
 */

import type { CoreHost, EnvHost } from '@rocketflare/kit-core/platform/host'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { liveList } from './live-list'

let provided: readonly CoreUnit[] | null = null
let providedHost: EnvHost | null = null
let readerImported = false

/**
 * Called on import by a module that reads the assembled app when it is called (`@/plugins/api`,
 * `@/plugins/api/peers`), as a test kit module calls `needTestApp`.
 */
export function readsAssembledApp(): void {
  readerImported = true
}

/** Whether such a module has been imported: `tests/test-app.ts` loads the app when it has. */
export function assembledAppWanted(): boolean {
  return readerImported
}

/** Called once, by `src/kit.ts`, with `kit`. */
export function provideApp(app: CoreHost & EnvHost): void {
  provided = app.units
  providedHost = app
}

/**
 * The app's env → platform and env → database mappings (`kit.platform`, `kit.database`), for a
 * plugin's Workflow class. Throws when no app has been assembled: a Workflow runs inside the
 * Worker, which assembles it first.
 */
export function appEnvHost(): EnvHost {
  if (!providedHost) {
    throw new Error(
      'workflowCtx before the app was assembled: import the Worker entry (or `@/kit`) first.'
    )
  }
  return providedHost
}

/**
 * The app's units, for those two entries: a list read when it is used, not when the context is
 * built, so a hand-built context that never reaches a unit reader works before (or without) an
 * app. Reading it when no app has been assembled throws.
 */
const deferred: readonly CoreUnit[] = liveList(() => {
  if (!provided) {
    throw new Error(
      'A plugin context with no `units`, and no app assembled to supply them: pass `units` ' +
        '(a test builds its context with the @testkit builders), or assemble the app ' +
        '(`src/kit.ts`) first.'
    )
  }
  return provided
})

export function appUnits(): readonly CoreUnit[] {
  return provided ?? deferred
}
