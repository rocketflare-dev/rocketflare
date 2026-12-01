/**
 * The app's unit list (`kit.units`) for the two entries into the plugin API that the kit does not
 * build: a plugin's own Workflow class (`workflowCtx(step, env, config, logger)`, called from its
 * `run()`), and a plugin context a plugin assembled BY HAND (its own test building
 * `{ db, cfg, env, scope }` for a tool builder). `@/plugins/api` fills those with the app's list
 * the way it fills a missing `platform` from the bindings. Every context the kit builds carries
 * its invocation's list instead, and nothing else reads this.
 *
 * `src/kit.ts` hands the list in when it evaluates; `@/plugins/api` cannot import `kit` itself,
 * because `kit` imports every plugin and every plugin imports `@/plugins/api`. Shell: no kit
 * package imports it.
 */
import type { CoreUnit } from '../api/units'
import { liveList } from './live-list'

let provided: readonly CoreUnit[] | null = null

/** Called once, by `src/kit.ts`, with `kit.units`. */
export function provideAppUnits(units: readonly CoreUnit[]): void {
  provided = units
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
        '(a test builds its context with the @testkit builders).'
    )
  }
  return provided
})

export function appUnits(): readonly CoreUnit[] {
  return provided ?? deferred
}
