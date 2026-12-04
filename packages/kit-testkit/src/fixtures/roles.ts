/**
 * The role matrix a test runs under.
 *
 * Every ability the app compiles reads the matrix kit-core's unit carries in the app's units (the
 * app's `kit.roles`). A test file therefore runs under the APP's matrix unless it says otherwise,
 * and two kinds of test say different things:
 *
 * - **A test of the kit's behaviour under the kit's default cells** ("a member reads the AI
 *   settings", a pinned answer recorded on the kit's matrix) calls {@link withKitDefaultRoles} once
 *   at the top of the file. Its answers then do not move when an app replaces a cell or adds a
 *   role, so the app never edits it: it is a test of the kit, which the app runs unchanged.
 * - **A test of what must hold under ANY matrix** reads {@link appRoleMatrix} and derives its
 *   expectations from it — the roles conformance suite (`@testkit/conformance/roles`).
 *
 * `withRoleMatrix(matrix)` swaps the matrix kit-core's unit carries for the file's tests
 * (`beforeAll`) and puts the app's back after them (`afterAll`), the way `withServerPlugins`
 * splices the plugin barrel. Every reader — the request middleware, a run's requester, a job's
 * context, the session the UI unpacks — reads the unit at call time, so all of them see it. The
 * matrix is checked first, exactly as the app's composition checks its own.
 */

import {
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  roleMatrixOf,
  withAppRoles,
} from '@rocketflare/kit-core/permissions/internal'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { afterAll, beforeAll } from 'vitest'
import { testHost } from './entry-points'

/** The app's matrix: the one kit-core's unit carries now (the file's, inside `withRoleMatrix`). */
export function appRoleMatrix(): RoleMatrix<string> {
  return roleMatrixOf(testHost.units)
}

/**
 * The kit's default cells, with every role the app declares added as the kit adds one (a copy of
 * the built-in role it is `like`): the matrix an app gets by changing nothing but `APP_ROLES`.
 */
export function kitDefaultRoleMatrix(): RoleMatrix<string> {
  return withAppRoles(kitRoles, testHost.contracts.roles)
}

/** kit-core's unit in the app's units, as a mutable carrier of its matrix. */
function coreUnit(): { roles: RoleMatrix<string> } {
  const unit = testHost.units.find(u => u.id === KIT_UNIT_IDS.core && u.kind === 'kit')
  if (!unit?.roles) throw new Error('the test host has no kit-core unit carrying a role matrix')
  return unit as unknown as { roles: RoleMatrix<string> }
}

/** Run this file's tests under `matrix` (a value, or a function read when the file starts). */
export function withRoleMatrix(matrix: RoleMatrix<string> | (() => RoleMatrix<string>)): void {
  let saved: RoleMatrix<string> | null = null
  beforeAll(() => {
    const unit = coreUnit()
    saved = unit.roles
    unit.roles = checkMatrix(typeof matrix === 'function' ? matrix() : matrix)
  })
  afterAll(() => {
    if (saved) coreUnit().roles = saved
  })
}

/**
 * Run this file's tests under the kit's default cells ({@link kitDefaultRoleMatrix}): for a test
 * whose expectations are the kit's matrix, so it answers the same in every app.
 */
export function withKitDefaultRoles(): void {
  withRoleMatrix(kitDefaultRoleMatrix)
}
