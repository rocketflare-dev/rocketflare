/**
 * Resource visibility — the ONE place "who may read this row" is expressed as SQL.
 *
 * Visibility is never a CASL condition: an ability answers "may this role do this KIND of thing",
 * and "is this particular row yours" is always a predicate in the query. Groups follow that rule
 * exactly — each restrictable resource's predicate returns a `SQL` fragment that is **ANDed with
 * the tenant predicate and never replaces it**. Every resource is a unit's `visibilityResources`
 * entry: kit-ai's documents (`packages/kit-ai/src/knowledge/documents/document-visibility.ts`,
 * `visibleDocuments(scope)`) and an installed plugin's (the analytics plugin's dashboards are one).
 * kit-core knows none of their tables.
 *
 * The predicate reads: the resource is tenant-wide, OR the reader owns it, OR the reader is in one
 * of the groups it was shared with. `bypass` (admin, owner, support, global admin) drops the
 * predicate entirely — support included, deliberately: it is `isAdminLevel` everywhere else and it
 * is a visible membership row the customer can see.
 *
 * The one asymmetry worth naming: an EMPTY grant list under `visibility: 'groups'` matches nobody,
 * so a resource whose last group was deleted becomes owner-and-admins-only rather than public.
 */

import type { GroupRef, ResourceVisibility } from '@rocketflare/kit-contracts/org/groups'
import type { SQL } from 'drizzle-orm'
import type { Database, KitDatabase } from '../../db/client'
import { asAppDatabase } from '../../db/client'
import { ForbiddenError } from '../../http/errors'
import { assertGroupsInTenant, listUserGroups } from '../../org/internal/groups'
import type { CoreUnit } from '../../units/units'
import { type AccessScope, accessScopeOf } from './access-sql'

// Re-exported so no core importer moves: the function now lives in the leaf, because a plugin's
// `http.ts` reaching THIS module closes a cycle through the plugin barrel (see access-sql.ts).
export { accessScopeOf }

/** The scope an agent run or a background job gets for a person (or for nobody). */
export async function accessScopeForUser(
  db: KitDatabase,
  tenantId: string,
  userId: string | null,
  options: { bypass?: boolean } = {}
): Promise<AccessScope> {
  const groupIds = userId ? (await listUserGroups(db, tenantId, userId)).map(g => g.id) : []
  return { tenantId, userId, groupIds, bypass: options.bypass ?? false }
}

/** A scope that sees everything in the tenant — for maintenance paths, never for a request. */
export function fullAccessScope(tenantId: string): AccessScope {
  return { tenantId, userId: null, groupIds: [], bypass: true }
}

// ---- The registry of restrictable resources -----------------------------------------

export interface SetResourceGroupsInput {
  visibility: ResourceVisibility
  groupIds: readonly string[]
}

/** One row of `grantsForResources`, before it is grouped by resource. */
export interface ResourceGrantRow {
  resourceId: string
  id: string
  name: string
  typeName: string
}

/**
 * What it takes to be a resource a group can restrict.
 *
 * This was a two-value union and an `if (kind === 'document')` in three places. A plugin may
 * own restrictable rows of its own, and the host cannot know its tables — so the four behaviours
 * became a registry entry the owner supplies, rather than metadata the host interprets. Behaviour,
 * not columns, is deliberate: drizzle's types only hold for a concrete table, and a registry of
 * generic `PgTable`s would have to cast away exactly the checking that makes these queries safe.
 *
 * The rules a new entry must keep are the existing ones: `predicate` is ANDed with the tenant
 * predicate and NEVER replaces it, it returns `undefined` for an admin-level scope, and
 * `visibility` is a COLUMN — an empty grant list under `groups` means owner-and-admins-only, never
 * "everyone".
 */
export interface VisibilityResource {
  /** `document`; `<id>:<thing>` for a plugin (`analytics:page`). */
  key: string
  /** Singular noun for the 409 that says what deleting a group would narrow. */
  noun: string
  /** Key this resource's count takes in `GroupUsage` and in the 409 `details`. */
  usageKey: string
  /** The SQL predicate, ANDed with the tenant predicate. `undefined` = no narrowing. */
  predicate: (scope: AccessScope) => SQL | undefined
  /** Set the row's `visibility` and replace its grants, inside the caller's transaction. */
  setGroups: (
    tx: Database,
    tenantId: string,
    resourceId: string,
    input: SetResourceGroupsInput,
    groupIds: readonly string[]
  ) => Promise<void>
  /** Which groups these resources are shared with. */
  grantRows: (db: Database, tenantId: string, resourceIds: string[]) => Promise<ResourceGrantRow[]>
  /** How many grants these groups still hold over this resource. */
  countGrants: (db: Database, tenantId: string, groupIds: string[]) => Promise<number>
}

/** The units' slot this module reads: the restrictable resources each declares. */
export type VisibilityUnit = Pick<CoreUnit, 'visibilityResources'>

/**
 * Every unit's restrictable resources, in unit order, from the list the caller holds
 * (`unitsOf(c)`, a job's or a context's `units`). The kit's documents are kit-ai's, carried on its
 * unit (`packages/kit-ai/src/knowledge/documents/document-visibility.ts`), and the kit's units come
 * first, so they lead. Read per call, never at import: a plugin's resource sits in a module that
 * imports this one, so a list composed at module scope would read the plugin barrel while it is
 * still evaluating.
 */
export function visibilityResources(
  units: readonly VisibilityUnit[]
): readonly VisibilityResource[] {
  return units.flatMap(u => u.visibilityResources ?? [])
}

/**
 * `kind` is a plain string rather than a union, because a plugin's keys are not knowable here. An
 * unknown one throws: a silent no-op would leave a resource that looks restricted and is not.
 */
export function visibilityResourceFor(
  units: readonly VisibilityUnit[],
  kind: string
): VisibilityResource {
  const found = visibilityResources(units).find(r => r.key === kind)
  if (!found) throw new Error(`visibilityResourceFor: no visibility resource named '${kind}'`)
  return found
}

/**
 * One count per restrictable resource, keyed by its `usageKey` (`documents`, `dashboards`, and
 * whatever an installed plugin registers). Every key is always present, including the zeroes: the
 * 409 quotes the whole picture, and a missing key would read as "none of those" rather than "none
 * counted".
 */
export type GroupUsage = Record<string, number>

/** What a group still grants, across every registered visibility resource. */
export async function countGroupGrants(
  db: KitDatabase,
  units: readonly VisibilityUnit[],
  tenantId: string,
  groupIds: string[]
): Promise<GroupUsage> {
  const usage: GroupUsage = {}
  const resources = visibilityResources(units)
  for (const resource of resources) usage[resource.usageKey] = 0
  if (groupIds.length === 0) return usage
  const counts = await Promise.all(
    resources.map(r => r.countGrants(asAppDatabase(db), tenantId, groupIds))
  )
  resources.forEach((r, i) => {
    usage[r.usageKey] = counts[i] ?? 0
  })
  return usage
}

// ---- Writing visibility ------------------------------------------------------------------------

/**
 * Replace a resource's visibility and its grants in ONE transaction. Every group id is checked
 * against the tenant first (`assertGroupsInTenant`), so a grant can never name another
 * organisation's group. `visibility: 'tenant'` clears the grants — leaving stale rows behind would
 * silently re-restrict the resource the next time somebody flipped it back.
 */
export async function setResourceGroups(
  db: KitDatabase,
  units: readonly VisibilityUnit[],
  scope: Pick<AccessScope, 'tenantId'>,
  kind: string,
  resourceId: string,
  input: SetResourceGroupsInput
): Promise<string[]> {
  return setGroupsOn(db, visibilityResourceFor(units, kind), scope, resourceId, input)
}

/** {@link setResourceGroups} on a resource the caller already holds (kit-ai's documents). */
export async function setGroupsOn(
  db: KitDatabase,
  resource: VisibilityResource,
  scope: Pick<AccessScope, 'tenantId'>,
  resourceId: string,
  input: SetResourceGroupsInput
): Promise<string[]> {
  const groupIds =
    input.visibility === 'groups'
      ? await assertGroupsInTenant(db, scope.tenantId, input.groupIds)
      : []
  await db.transaction(async tx => {
    await resource.setGroups(asAppDatabase(tx), scope.tenantId, resourceId, input, groupIds)
  })
  return groupIds
}

/**
 * What a CLIENT may ask for. Admin-level callers may share with any group in the tenant; a plain
 * member may share only with groups they are in — otherwise "restrict to Finance" is a way to hide
 * a document from yourself, and to discover which groups exist. Absent input keeps the default,
 * which is tenant-wide.
 */
export async function resolveRequestedVisibility(
  db: KitDatabase,
  scope: AccessScope,
  input: { visibility?: ResourceVisibility; groupIds?: readonly string[] } | undefined
): Promise<SetResourceGroupsInput> {
  const visibility = input?.visibility ?? 'tenant'
  if (visibility === 'tenant') return { visibility, groupIds: [] }
  const groupIds = await assertGroupsInTenant(db, scope.tenantId, input?.groupIds ?? [])
  if (!scope.bypass) {
    const mine = new Set(scope.groupIds)
    const outside = groupIds.filter(id => !mine.has(id))
    if (outside.length > 0) {
      throw new ForbiddenError('You can only share with groups you belong to', 'group_not_yours', {
        groupIds: outside,
      })
    }
  }
  return { visibility, groupIds }
}

// ---- Reading grants back -------------------------------------------------------------------------

/**
 * The groups each of these resources is shared with, in one query. Used to decorate a list, so
 * the badge strip on a documents page costs one extra round trip rather than one per row.
 */
export async function grantsForResources(
  db: KitDatabase,
  units: readonly VisibilityUnit[],
  tenantId: string,
  kind: string,
  resourceIds: string[]
): Promise<Map<string, GroupRef[]>> {
  return grantsOn(db, visibilityResourceFor(units, kind), tenantId, resourceIds)
}

/** {@link grantsForResources} on a resource the caller already holds (kit-ai's documents). */
export async function grantsOn(
  db: KitDatabase,
  resource: VisibilityResource,
  tenantId: string,
  resourceIds: string[]
): Promise<Map<string, GroupRef[]>> {
  const out = new Map<string, GroupRef[]>()
  if (resourceIds.length === 0) return out
  const rows = await resource.grantRows(asAppDatabase(db), tenantId, resourceIds)
  for (const row of rows) {
    const list = out.get(row.resourceId) ?? []
    list.push({ id: row.id, name: row.name, typeName: row.typeName })
    out.set(row.resourceId, list)
  }
  return out
}

/**
 * Re-exported so every existing importer of `permissions/internal/access` is unchanged. The
 * definitions now live in the LEAF `./access-sql`, because this module reads the plugin barrel:
 * anything an installed plugin needs at module scope has to come from a file that does not.
 */
export { type AccessScope, sharedWithMyGroups } from './access-sql'
