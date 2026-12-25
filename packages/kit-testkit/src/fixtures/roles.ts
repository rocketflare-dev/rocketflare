/**
 * The role matrix a test runs under.
 *
 * Every ability the app compiles reads the matrix kit-core's unit carries in the app's units (the
 * app's `kit.roles`). Which matrix a test file runs under follows from where the file lives:
 *
 * - **A kit package's test** runs over the test kit's fixture app, whose matrix is the kit's own.
 * - **A plugin package's test** (in the `tests/` folder of a `plugin-` package, collected in the
 *   app's projects) runs under the kit's default cells, {@link kitDefaultRoleMatrix}, with no line
 *   in the file: the per-file setup `packages/kit-testkit/src/setup/kit-roles.ts`, named in every
 *   web project, swaps it in. Its answers then do not move when an app replaces a cell or adds a
 *   role, so the app never edits it: it is a test of the plugin.
 * - **The app's own test** runs under the app's matrix. One that must hold under ANY matrix reads
 *   {@link appRoleMatrix} and derives its expectations from it (the roles conformance suite,
 *   `@testkit/conformance/roles`).
 *
 * Three calls change that for one file, each at the top of the file:
 *
 * - {@link withAppRoleMatrix}: a plugin package's test ABOUT the app's composed matrix runs under it;
 * - {@link withRoleMatrix}`(matrix)`: any test runs over a matrix of its own (a fixture);
 * - {@link withKitDefaultRoles}: an app's test runs under the kit's cells (the rare case that is
 *   right for an app's test; say why beside the call).
 *
 * An app's test that acts as "someone who may" or "someone who may not" asks the matrix in force
 * for that person's role ({@link roleThatCan}, {@link roleThatCannot}, {@link roleWhere}) instead
 * of naming `member` or `admin`, so it holds whatever cells the app chose, and skips a case no
 * role of the app fits.
 */

import type { Actions, CoreSubject } from '@rocketflare/kit-contracts/registry/permissions'
import type { RegisteredRole } from '@rocketflare/kit-contracts/registry/registry'
import type { AppAbility, RoleMatrix } from '@rocketflare/kit-core/permissions/internal'
import {
  buildAbility,
  externalRoles,
  roleHolds,
  roleMatrixOf,
  roleProperties,
} from '@rocketflare/kit-core/permissions/internal'
import { afterAll, beforeAll } from 'vitest'
import { kitDefaultMatrix, requestAppMatrix, swapRoleMatrix } from '../file-roles'
import { testHost } from './entry-points'
import { IDS } from './ui'

/** The matrix in force: the one kit-core's unit carries now (the file's, inside `withRoleMatrix`). */
export function appRoleMatrix(): RoleMatrix<string> {
  return roleMatrixOf(testHost.units)
}

/**
 * The kit's default cells (`kitRoles`, read from kit-core, never from the app's matrix), with every
 * role the app declares added as the kit adds one (a copy of the built-in role it is `like`): the
 * matrix an app gets by changing nothing but `APP_ROLES`.
 */
export function kitDefaultRoleMatrix(): RoleMatrix<string> {
  return kitDefaultMatrix()
}

/** Run this file's tests under `matrix` (a value, or a function read when the file starts). */
export function withRoleMatrix(matrix: RoleMatrix<string> | (() => RoleMatrix<string>)): void {
  let restore: (() => void) | null = null
  beforeAll(() => {
    restore = swapRoleMatrix(typeof matrix === 'function' ? matrix() : matrix)
  })
  afterAll(() => {
    restore?.()
    restore = null
  })
}

/**
 * Run this file's tests under the kit's default cells ({@link kitDefaultRoleMatrix}). A plugin
 * package's test needs no call (it is the default there); an app's test calls it only when what it
 * asserts really is the kit's matrix, with the reason beside the call.
 */
export function withKitDefaultRoles(): void {
  withRoleMatrix(kitDefaultRoleMatrix)
}

/**
 * Run this plugin package's test file under the app's composed matrix instead of the kit's default:
 * for a test about the app's matrix itself (that it rides on kit-core's unit, that it passed the
 * check). Call it once at the top of the file. In an app's own test it changes nothing, nor in a kit
 * package's, which runs over the fixture app.
 */
export function withAppRoleMatrix(): void {
  requestAppMatrix()
}

/**
 * The roles of the organisation's own people in the matrix in force, highest rank first: the roles a
 * test may act as. Left out are the platform's visiting role and every external one
 * (`AddedRole.external`): an outside person reaches no page or route of the app's own host, so
 * neither stands for "a member who may not".
 */
function tenantRoles(): RegisteredRole[] {
  const matrix = appRoleMatrix()
  const external = externalRoles(matrix)
  const ranked = (matrix.contracts?.keys ?? Object.keys(matrix.roles)) as readonly string[]
  return ranked.filter(
    r => r in matrix.roles && !roleProperties(matrix, r).platform && !external.includes(r)
  ) as RegisteredRole[]
}

/**
 * Whether `role` may `action` every `subject` record (an unconditional cell, `roleHolds`) in the
 * matrix in force: what a test derives an expectation from when it iterates the app's roles.
 */
export function roleCan(role: RegisteredRole, action: Actions, subject: CoreSubject): boolean {
  return roleHolds(appRoleMatrix(), role, action, subject)
}

/**
 * The roles of the organisation's own people in the matrix in force, highest rank first: the roles
 * an app's test may act as. The platform's visiting role and the external ones are left out.
 */
export function tenantRoleKeys(): RegisteredRole[] {
  return tenantRoles()
}

/**
 * The highest-ranked role of the matrix in force that may `action` every `subject` record (an
 * unconditional cell, `roleHolds`), or null when none may: who a test acts as when it needs
 * someone who may. Read it in a hook or a test, after the file's matrix is in place.
 */
export function roleThatCan(action: Actions, subject: CoreSubject): RegisteredRole | null {
  const matrix = appRoleMatrix()
  return tenantRoles().find(r => roleHolds(matrix, r, action, subject)) ?? null
}

/**
 * The lowest-ranked role of the matrix in force that may NOT `action` a `subject` record it does
 * not own (no unconditional cell), or null when every role may: who a test acts as when it needs
 * someone who is refused. Never an external role: name one yourself to test an outside person.
 */
export function roleThatCannot(action: Actions, subject: CoreSubject): RegisteredRole | null {
  const matrix = appRoleMatrix()
  return (
    tenantRoles()
      .reverse()
      .find(r => !roleHolds(matrix, r, action, subject)) ?? null
  )
}

/**
 * The highest-ranked role of the matrix in force whose compiled ability passes `test`, for a person
 * of an organisation (by default the UI fixtures' `IDS.user` in `IDS.tenant`, so a record naming
 * that person reads as theirs), or null when none does. For a test that needs a record-level
 * answer ("may answer the runs they requested, but not everyone's"), which a cell alone cannot say.
 */
export function roleWhere(
  test: (ability: AppAbility) => boolean,
  person: { readonly userId: string; readonly tenantId: string } = {
    userId: IDS.user,
    tenantId: IDS.tenant,
  }
): RegisteredRole | null {
  const { userId, tenantId } = person
  return (
    tenantRoles().find(role =>
      test(
        buildAbility(
          {
            role,
            isGlobalAdmin: false,
            features: [],
            actor: { kind: 'person', via: 'session', userId, tenantId, role, groupIds: [] },
          },
          testHost.units
        )
      )
    ) ?? null
  )
}
