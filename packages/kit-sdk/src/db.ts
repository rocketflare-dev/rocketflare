/**
 * Database access and the lifecycle contexts that have a `db` but no request.
 *
 * The core connection rule applies: **one client per unit of work, closed by whoever opened
 * it.** A plugin never opens one — every context below already carries the right handle — which is
 * also what stops the commonest plugin bug, a handle captured in a module-scope variable and reused
 * after the request that owned it has closed it.
 *
 * The SCHEMA half of database access is deliberately not here: build-time symbols like
 * `tenantRef`, `timestamps` and `tenantIsolation` are needed at module scope by a table file, so
 * they cannot come from an injected context and cannot come from a module that reads the plugin
 * barrel. They live in `./schema-symbols`.
 */

import type { RegisteredSchema } from '@rocketflare/kit-core/db/client'
import type { Tenant } from '@rocketflare/kit-core/schema'
import type { PluginContext } from './types'

/**
 * The driver seam, for a plugin (`packages/kit-core/src/db/README.md`). The app runs on two drivers
 * whose raw results and errors differ — postgres.js returns the rows array, Neon a `{ rows,
 * rowCount }` object; drizzle wraps each driver's error differently — so a plugin never casts or
 * indexes a raw result or reads `err.code` by hand: `rows<T>(result)` for the rows,
 * `affected(result)` for the count of an insert / update / delete without `.returning()`,
 * `isUniqueViolation(err)` / `pgErrorCode(err)` for a Postgres SQLSTATE. Raw values (arrays,
 * bigint, timestamps as text) already read the same under both. The host's `driver-results`
 * config test fails on anything else — including session state (`SET`, `set_config(…, false)`,
 * session advisory locks) outside `transaction()`.
 */
/**
 * Row-level security, for a plugin (`docs/RLS.md`). A request with an organisation, a job whose
 * payload names a `tenantId`, a per-tenant cron task and an agent's tools already carry a `db`
 * scoped to that organisation: Postgres shows it no other's rows. Two cases need a word:
 *
 * - `tenantDatabase(ctx.db, tenantId)` scopes a handle that has no organisation yet, once you have
 *   PROVED which one the work is for: a public hook after its signature, an inbound email, an
 *   all-tenants sweep acting on one row.
 * - `asDatabaseOwner(ctx.db, db => …)` steps past it for a statement that crosses organisations
 *   by design. The file belongs in the plugin's `unscopedAllowlist`, with the reason.
 */
export {
  affected,
  asDatabaseOwner,
  isUniqueViolation,
  pgErrorCode,
  rows,
  tenantDatabase,
} from '@rocketflare/kit-core/db/client'

/**
 * A `LIKE` / `ILIKE` pattern built from input, escaped: `%`, `_` and `\` match themselves, so a
 * search for `100%` finds a percent sign rather than every row starting `100`. `containsPattern(q)`
 * is `%q%`, `prefixPattern(q)` is `q%`, and `escapeLike(q)` is the escaped text for a pattern of
 * your own (`% ${escapeLike(q)}%`, a word start). The kit's own searches use the same three.
 */
export { containsPattern, escapeLike, prefixPattern } from '@rocketflare/kit-core/db/internal/like'
/**
 * `orderBy(newestFirst(table.createdAt))` for a list over a table whose index declares the column
 * with `.desc()`, the kit's activity, runs and documents among them: a plain `desc()` cannot use
 * that index, and sorts every row the organisation has. Your own index needs no `.desc()`: a plain
 * one serves `desc()` as it is.
 */
export { newestFirst } from '@rocketflare/kit-core/db/internal/order'
/**
 * A fact remembered for the rest of ONE invocation (a request, a queue message, a cron tick, a
 * Workflow step): `rememberForRequest(ctx.db, key, load)` runs `load()` once per invocation and
 * key, and parallel callers share the one in-flight load. The cache lives on the invocation's own
 * database client, so nothing outlives it; on any other client (a script's, a plain transaction's
 * `tx`) `load()` runs every time. A rejected load is not kept. The key starts with the tenant id,
 * then your unit's id (`<tenantId>:<unitId>:…`), and names everything else the value depends on;
 * after a write that changes what a key remembers call `forgetForRequest(ctx.db, prefix)`. The
 * kit's own facts (the tenant's status, unit settings, flags, the AI resolution) are read this way.
 */
export {
  forgetForRequest,
  rememberForRequest,
} from '@rocketflare/kit-core/db/internal/request-memo'
export type { Tenant } from '@rocketflare/kit-core/schema'

/** The merged drizzle schema: every kit table AND every installed unit's (`allTables`). */
export type AllTables = RegisteredSchema

/**
 * The whole schema namespace the database handle was opened over, for a library that takes one
 * (drizzle-cube's `createCubeApp({ schema })`), or a kit table no schema symbol names
 * (`allTables(ctx.db).featureFlags`). Any context's `db` (or a hook's, or a transaction's) will do.
 *
 * **Know what you are taking on.** This is not "your tables": it is every table in the app, the
 * kit's and every other installed unit's, and its shape changes when somebody installs a plugin
 * you have never heard of. Build nothing that assumes a name you did not declare. A query over it
 * has no tenant predicate unless you add one. Your own tables come from your own schema module.
 */
export function allTables(db: { readonly _: { readonly fullSchema: AllTables } }): AllTables {
  return db._.fullSchema
}

/**
 * A lifecycle hook: `onTenantCreated`, `onTenantDeleted`, `seed`, `seedDemo`.
 *
 * Every one of them is **post-commit, idempotent and best-effort**, each try/caught by the host.
 * Two consequences a plugin author has to hold on to: a hook that throws must never break sign-up,
 * so **nothing a tenant NEEDS may arrive only this way** (give it a lazy repair path on first
 * read); and it may run twice, so fixed ids and `onConflictDoNothing` are not decoration.
 *
 * There is no `logger` and no `env`: a hook runs inside somebody else's transaction boundary and
 * has no business enqueuing or nudging. If it needs to, it is not a hook.
 */
export interface HookCtx extends Pick<PluginContext, 'db'> {
  tenant: Tenant
  tenantId: string
  /** Who caused it — the signing-up user, the approving admin. Null for a system path. */
  userId: string | null
  /**
   * The features this DEPLOYMENT ships. A hook that CREATES rows is the sharpest feature door
   * there is, because it has no nav entry to hide behind: seed nothing for a surface this
   * deployment does not have.
   */
  features: readonly string[]
  /**
   * The app's units, as the hook was handed them (`onTenantCreated`'s last argument): what
   * `extensions(ctx, key)` reads when the hook seeds from a registry other units fill. Optional
   * so a hook that reads no registry builds its context without them.
   */
  units?: PluginContext['units']
}

/**
 * `pnpm seed` (`hooks.seed`, every run) or `pnpm seed --demo` (`hooks.seedDemo`), after the core
 * block.
 *
 * `demoId(key)` is already namespaced with the plugin's id, so two plugins that both seed `note:1`
 * cannot collide and re-running the seed adds nothing.
 */
export interface SeedCtx extends Pick<PluginContext, 'db'> {
  tenantId: string
  ownerId: string
  demoId: (key: string) => string
  log: (line: string) => void
  /**
   * A per-organisation override of a registered feature flag (on by default; `tenantId` defaults
   * to the seeded tenant). Optional here so a plugin's own test can build a `SeedCtx` without one;
   * the host always passes it.
   */
  setFeature?: (key: string, enabled?: boolean, tenantId?: string) => Promise<void>
  /** The app's units (`PluginSeedContext.units`): what `extensions(ctx, key)` reads; optional. */
  units?: PluginContext['units']
}

/**
 * Run several writes as one transaction.
 *
 * Keep it SHORT. Both drivers hold a real connection for its whole life — Hyperdrive a pooled one
 * it cannot reuse mid transaction, Neon a WebSocket opened for it. It is also why there is
 * no nudge or enqueue inside: those go after the commit, or a listener re-queries for a row that
 * is not there yet.
 */
export async function transaction<T>(
  db: PluginContext['db'],
  fn: (tx: PluginContext['db']) => Promise<T>
): Promise<T> {
  return db.transaction(tx => fn(tx))
}
