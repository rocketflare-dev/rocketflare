/**
 * The role matrix a test file runs under: the one swap every form uses (the per-file default
 * `setup/kit-roles.ts` applies, and `withRoleMatrix` / `withKitDefaultRoles` in a file), and the
 * kit's own default matrix. Private: reached through `fixtures/roles` and that setup file.
 *
 * Every ability the app compiles reads the matrix kit-core's unit carries in the app's units, at
 * call time (the request middleware, a run's requester, a job's context, the session the UI
 * packs). Swapping that unit's `roles` for a file's tests therefore changes every reader at once.
 *
 * Nothing here imports `fixtures/entry-points` (which asks for the app on import): the setup file
 * imports this module in every test file, and an app test that never reads the app must not load
 * it because of that.
 */

import {
  checkMatrix,
  kitRoles,
  type RoleMatrix,
  withAppRoles,
} from '@rocketflare/kit-core/permissions/internal'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { testApp } from './fixtures/test-app'

/**
 * The kit's default cells, from kit-core itself (`kitRoles`), never from the app's composed
 * matrix: every built-in role's cells and properties are the kit's. A role the app declares
 * (`APP_ROLES`) is added as the kit adds one, a copy of the built-in role it is `like`, so a test
 * that iterates the app's declared roles still finds each; its cells are still the kit's.
 */
export function kitDefaultMatrix(): RoleMatrix<string> {
  return withAppRoles(kitRoles, testApp().kit.contracts.roles)
}

/** kit-core's unit in the app's units, as a mutable carrier of its matrix. */
export function coreUnitCarrier(): { roles: RoleMatrix<string> } {
  const unit = testApp().kit.units.find(u => u.id === KIT_UNIT_IDS.core && u.kind === 'kit')
  if (!unit?.roles) throw new Error('the test host has no kit-core unit carrying a role matrix')
  return unit as unknown as { roles: RoleMatrix<string> }
}

/** Put `matrix` (checked first, as the app's composition checks its own) in force; undo with the result. */
export function swapRoleMatrix(matrix: RoleMatrix<string>): () => void {
  const unit = coreUnitCarrier()
  const saved = unit.roles
  unit.roles = checkMatrix(matrix)
  return () => {
    coreUnitCarrier().roles = saved
  }
}

/**
 * A plugin package's test (in the `tests/` folder of a `plugin-` package), collected in the app's
 * projects: it runs under the kit's default matrix unless it says otherwise. A kit package's tests
 * run over the fixture app (`pkg-vitest.config.ts`), never here; an app's own tests (`apps/…`, a
 * domain's, a 1.x plugin's under `src/plugins/`) run under the app's matrix.
 */
export function isPluginPackageTest(file: string): boolean {
  return /[\\/]packages[\\/]plugin-[^\\/]+[\\/]tests[\\/]/.test(file)
}

/**
 * What the file being collected asked for: `app` (`withAppRoleMatrix()`). Kept on `globalThis`
 * because a shared-registry project and an isolated one both reach it the same way, and the setup
 * file takes it (and clears it) when the file starts.
 */
const REQUEST = Symbol.for('rocketflare.tests.fileRoleMatrix')
type RequestHost = typeof globalThis & { [REQUEST]?: 'app' }

export function requestAppMatrix(): void {
  ;(globalThis as RequestHost)[REQUEST] = 'app'
}

export function takeRequest(): 'app' | undefined {
  const host = globalThis as RequestHost
  const request = host[REQUEST]
  delete host[REQUEST]
  return request
}
