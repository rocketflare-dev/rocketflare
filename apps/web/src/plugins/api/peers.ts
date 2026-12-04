/**
 * The two escape hatches that read the WHOLE installed set, in their first form: DEPRECATED.
 *
 * Their forms in the plugin SDK read the context a plugin was handed rather than the app's
 * barrels, so a sealed plugin package can call them: `extensions(ctx, key)` and
 * `extensionSources(ctx, key)` (`@rocketflare/kit-sdk/units`, over `ctx.units`) and
 * `allTables(ctx.db)` (`@rocketflare/kit-sdk/db`, the schema the handle was opened over). These
 * stay for published plugins built before those forms; the barrel does not re-export them.
 *
 * **Both are FUNCTIONS, and that is not a style choice.** This module reads
 * `apps/web/src/plugins/server.ts`, which imports every installed plugin, which imports this
 * module — a cycle, whichever way round the app is entered. Evaluated at MODULE scope, one side
 * finds `serverUnits` still `undefined`, and the failure is `undefined.flatMap` at IMPORT time:
 * the Worker never starts, and which entry point loses the race depends on nothing a reader can
 * see. Read at CALL time, live bindings make it always defined. `docs/CONCEPTS.md` §16 has the
 * measurement and `services/access.ts` carries the same note.
 */

import {
  extensionSources as extensionSourcesIn,
  extensions as extensionsIn,
} from '@rocketflare/kit-sdk/units'
import * as schema from '../../db/schema'
import { serverUnits } from '../../units/server'

/**
 * Everything every installed plugin contributed under one `extensions` key. The owning plugin
 * narrows with zod and fails loudly, naming the contributors (`extensionSources`).
 *
 * @deprecated Use `extensions(ctx, key)` from `@rocketflare/kit-sdk/units`: the same entries, read
 * from the context's units.
 */
export function extensions(key: string): readonly unknown[] {
  return extensionsIn({ units: serverUnits }, key)
}

/**
 * Which plugins contributed under a key — for the error message when one of them fails to parse.
 *
 * @deprecated Use `extensionSources(ctx, key)` from `@rocketflare/kit-sdk/units`: the same ids,
 * read from the context's units.
 */
export function extensionSources(key: string): readonly string[] {
  return extensionSourcesIn({ units: serverUnits }, key)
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
