/**
 * The pure SQL half of resource visibility — the part an installed PLUGIN may import.
 *
 * `permissions/internal/access.ts` composes the registry, and to do that it reads the plugin
 * barrel. So a plugin's own visibility resource cannot import a value from it: the barrel imports
 * the plugin, the plugin imports the composer, and the cycle resolves with `serverUnits` still
 * `undefined` at module evaluation — a registry composed at import time would throw on
 * `undefined.flatMap`, taking the whole Worker down rather than failing one request (so
 * `visibilityResources()` is a function, composed on first call).
 *
 * This file is therefore a LEAF: drizzle and nothing else. Everything here is re-exported from
 * `./access.ts`, so core code is unchanged and only a plugin has to know the distinction.
 */
import { type SQL, sql } from 'drizzle-orm'
import { seesAllRows } from '../../http/middleware/internal/permissions'
import type { AuthContext } from '../../http/types'

export interface AccessScope {
  tenantId: string
  userId: string | null
  groupIds: string[]
  /** Admin-level readers see every row in the tenant. */
  bypass: boolean
  /**
   * The units whose COLLECTIONS this reader may read (`documents.domain` other than `core`):
   * `auth.domains` for a person — the units their access mode, grants and the kill switch let
   * them open. Applied whether or not `bypass` is set, so an admin too loses a unit's documents
   * while it is off. Absent: a maintenance scope (`fullAccessScope`, `bypass`) reads every
   * collection; any other scope reads `core` only — fail-closed.
   */
  domains?: readonly string[]
}

/**
 * `exists (select 1 from <junction> j where j.<fk> = <resource>.id and j.group_id = any($ids))`.
 *
 * The subquery is written with a LITERAL alias and raw column names rather than drizzle column
 * objects. That is not stylistic: drizzle renders a column object with whatever table alias is in
 * scope where the fragment is spliced, so `${documentGroups.documentId}` inside a query over
 * `documents` comes out as `"documents"."document_id"` — a column that does not exist, and a 500
 * rather than a wrong answer. The alias here is local to the subquery and cannot be captured.
 *
 * The ids go in as one bound parameter each — never interpolated, and never as a single array
 * parameter, whose type Postgres cannot infer inside a subquery.
 */
export function sharedWithMyGroups(
  scope: AccessScope,
  junction: string,
  foreignKey: string,
  resourceId: SQL
): SQL {
  if (scope.groupIds.length === 0) return sql`false`
  const ids = sql.join(
    scope.groupIds.map(id => sql`${id}`),
    sql`, `
  )
  return sql`exists (select 1 from ${sql.raw(`"${junction}" j`)} where ${sql.raw(`j."${foreignKey}"`)} = ${resourceId} and ${sql.raw(`j."group_id"`)} in (${ids}))`
}

/**
 * Everything a visibility predicate needs. `userId` is null for work with no requesting person (a
 * system agent run): such a reader sees tenant-visible resources only, never an owner's private
 * ones.
 *
 * **It lives in this LEAF, not in `access.ts`, and that placement is load-bearing.** `access.ts`
 * reads the plugin barrel to compose `visibilityResources()`, so anything importing it is downstream
 * of every installed plugin. `@rocketflare/kit-sdk/http` needs this one function, and importing it
 * from `access.ts` closed the cycle
 * `plugins/api → http → access → plugins/server → <plugin>/index → plugins/api`: with a SECOND
 * plugin installed, the plugin's routes evaluated while `http.ts` was still executing, so
 * `createRouter` was `undefined` and every such plugin died at import with
 * `createRouter is not a function`. One plugin never showed it — the barrel re-enters a module
 * already in progress and is never re-executed.
 *
 * `seesAllRows` is safe to reach from here because `middleware/permissions` imports only shared
 * types, `http/types`, the error classes and the pure `permissions/` modules; it touches no barrel.
 */
export function accessScopeOf(auth: AuthContext): AccessScope {
  if (!auth.tenantId) throw new Error('accessScopeOf: no tenant in the auth context')
  return {
    tenantId: auth.tenantId,
    userId: auth.user.id,
    groupIds: auth.groups.map(g => g.id),
    bypass: seesAllRows(auth),
    // Undefined only on a hand-built auth context (a test's): read as nothing but `core`.
    domains: auth.domains ?? [],
  }
}
