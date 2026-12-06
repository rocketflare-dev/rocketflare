/**
 * Row visibility for a plugin's own rows.
 *
 * The core rule applies and is the whole of this file: **an ability answers "may this ROLE do
 * this KIND of thing", and "may this reader see this ROW" is always a SQL predicate ANDed with the
 * tenant predicate.** The only CASL conditions are the role matrix's own (a member's runs,
 * documents and files); a plugin's grants carry none.
 *
 * Three things a plugin adding a restrictable resource must keep, each of which has a failure mode:
 *
 * - **`predicate` is ANDed with the tenant predicate and never replaces it.** Replacing it is a
 *   cross-tenant read that passes every visibility test you would think to write.
 * - **`visibility` is a COLUMN, and an empty grant list under `'groups'` means owner-and-admins
 *   only.** Inferring "restricted" from "has grant rows" — which is what the application this was
 *   ported from did — turns deleting the last group into a silent publish to the whole
 *   organisation.
 * - **A row the reader may not see answers the SAME 404 as one that does not exist**, or the API
 *   is an existence oracle.
 *
 * `sharedWithMyGroups` comes from `@rocketflare/kit-core/permissions/internal/access-sql`, the LEAF
 * half of the access module, and not from `@rocketflare/kit-core/permissions/internal/access`,
 * which composes the registry by reading the plugin barrel. That split exists for this import: a
 * plugin's visibility resource needs the SQL at module scope, and taking it from the composing
 * module resolves the cycle with `serverUnits` still `undefined` — `undefined.flatMap` at IMPORT
 * time, which takes the Worker down rather than failing one request (measured; `docs/CONCEPTS.md`
 * §16).
 */

import {
  type AbilityContext,
  buildAbility,
  roleMatrixOf,
} from '@rocketflare/kit-core/permissions/internal/abilities'
import { sharedWithMyGroups } from '@rocketflare/kit-core/permissions/internal/access-sql'
import { roleProperties } from '@rocketflare/kit-core/permissions/roles'
import type { Actions, Subjects } from './auth'
import type { PluginContext } from './types'

export type {
  ResourceGrantRow,
  SetResourceGroupsInput,
  VisibilityResource,
} from '@rocketflare/kit-core/permissions/internal/access'
export type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'

/**
 * `exists (select 1 from <junction> j where j.<fk> = <resource>.id and j.group_id = any($ids))`.
 *
 * Build a plugin's `predicate` from this rather than writing the subquery: it takes the junction
 * table and foreign key as STRINGS on purpose, because drizzle renders a column object with
 * whatever table alias is in scope where the fragment lands — `${myGroups.thingId}` spliced into a
 * query over `things` comes out as `"things"."thing_id"`, a column that does not exist, and a 500
 * rather than a wrong answer.
 */
export { sharedWithMyGroups }

/**
 * The roles of the app's matrix that may do `action` on `subject` in a tenant: the core matrix's
 * cells and every unit's `grants` (a plugin's own subject included), compiled for each role as
 * the auth middleware compiles it, in the matrix's order. A platform role (the visiting one) is
 * left out unless `platform: true`.
 *
 * For a SQL role list ("tell everyone who may publish"): `inArray(tenantUsers.role, roles)`, so a
 * role the app adds, or a grant it changes, moves the list. Never a hand-written list of role
 * names. Domain grants are not read: the answer is per tenant role, not per person; ask
 * `memberCan` for one person.
 */
export function rolesThatCan(
  ctx: Pick<PluginContext, 'units'>,
  action: Actions,
  subject: Subjects,
  options: { platform?: boolean } = {}
): string[] {
  const matrix = roleMatrixOf(ctx.units)
  return Object.keys(matrix.roles).filter(
    role =>
      (options.platform === true || !roleProperties(matrix, role).platform) &&
      buildAbility(
        // A key of the app's matrix: a role the app added is one too, though `Role` names only
        // the built-in ones.
        { role: role as AbilityContext['role'], isGlobalAdmin: false, features: [] },
        ctx.units
      ).can(action, subject)
  )
}
