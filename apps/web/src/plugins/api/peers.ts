/**
 * The two escape hatches that read the WHOLE installed set, in their first form: DEPRECATED.
 *
 * Their forms in the plugin SDK read the context a plugin was handed rather than the app's
 * barrels, so a sealed plugin package can call them: `extensions(ctx, key)` and
 * `extensionSources(ctx, key)` (`@rocketflare/kit-sdk/units`, over `ctx.units`) and
 * `allTables(ctx.db)` (`@rocketflare/kit-sdk/db`, the schema the handle was opened over). These
 * stay for published plugins built before those forms; the barrel does not re-export them.
 *
 * **They read the assembled app, never the plugin barrel.** Every installed plugin imports this
 * module. Were it to import the unit list (`units/server.ts`, and through it the plugin barrel), a
 * module that enters a plugin first (a plugin's own test importing its entry) would load the
 * barrel while that plugin's entry is still evaluating, and the barrel would hold `undefined` for
 * it: `UnitListError` at the first read, and under a shared module registry at every later test
 * file's read too. So they read the units `src/kit.ts` hands in (`units/app-units.ts`), at call
 * time, as `@/plugins/api` does. The Worker assembles the app before any call; a test's harness
 * assembles it before the file's tests, because importing this module says it is read.
 */

import {
  extensionSources as extensionSourcesIn,
  extensions as extensionsIn,
} from '@rocketflare/kit-sdk/units'
import * as schema from '../../db/schema'
import { appUnits, readsAssembledApp } from '../../units/app-units'

readsAssembledApp()

/**
 * Everything every installed plugin contributed under one `extensions` key. The owning plugin
 * narrows with zod and fails loudly, naming the contributors (`extensionSources`).
 *
 * @deprecated Use `extensions(ctx, key)` from `@rocketflare/kit-sdk/units`: the same entries, read
 * from the context's units.
 */
export function extensions(key: string): readonly unknown[] {
  return extensionsIn({ units: appUnits() }, key)
}

/**
 * Which plugins contributed under a key — for the error message when one of them fails to parse.
 *
 * @deprecated Use `extensionSources(ctx, key)` from `@rocketflare/kit-sdk/units`: the same ids,
 * read from the context's units.
 */
export function extensionSources(key: string): readonly string[] {
  return extensionSourcesIn({ units: appUnits() }, key)
}

/** The merged drizzle schema: every core table AND every installed plugin's. */
export type { AllTables } from '@rocketflare/kit-sdk/db'

/**
 * The whole schema namespace: every table in the application, core's and every installed
 * plugin's. Its shape changes when somebody installs a plugin; a query over it has no tenant
 * predicate unless the caller adds one.
 *
 * @deprecated Use `allTables(ctx.db)` from `@rocketflare/kit-sdk/db`: the same namespace, read from
 * the schema the database handle was opened over.
 */
export function allTables(): typeof schema {
  return schema
}
