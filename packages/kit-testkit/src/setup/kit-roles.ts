/**
 * Per-file setup for every web project (`api`, `api-isolated`, `api-fixtures`, `config`,
 * `config-isolated`, `ui`, `ui-isolated`): a kit package's test runs under the kit's default role
 * matrix, by rule, with no line in the file.
 *
 * A package's test is a test of the kit: what it expects of a member or an admin is the kit's
 * default cells, and it must answer the same in an app that changed a cell or added a role. So
 * every file collected from a kit package's or a plugin package's `tests/` folder runs with
 * kit-core's unit carrying the kit's default matrix (`kitRoles`, from kit-core, never the app's
 * cells), put back when the file ends. The app's own tests (`apps/…`, its domains', a 1.x plugin's)
 * run under the app's matrix, as the app serves.
 *
 * A package test that is ABOUT the app's matrix (that the composed matrix rides on kit-core's unit,
 * say) says so: `withAppRoleMatrix()` at the top of the file. A test that wants another matrix
 * still calls `withRoleMatrix(m)`: its hooks run after this one's, so its matrix wins for the file.
 *
 * The app is loaded for a package file here (after the file's imports and mocks, as each project's
 * own setup loads it), since the swap needs its units; an app file loads it only when it reads it.
 * Name this file LAST in a project's `setupFiles`, after the file that hands the app in.
 */

import { afterAll, beforeAll } from 'vitest'
import { isKitPackageTest, kitDefaultMatrix, swapRoleMatrix, takeRequest } from '../file-roles'
import { loadTestApp } from '../fixtures/test-app'

// A request left by a file that failed before it started is not this file's.
takeRequest()

let restore: (() => void) | null = null

// biome-ignore lint/correctness/noEmptyPattern: vitest reads a hook's first parameter as its fixtures and requires a pattern there; the file is the second.
beforeAll(async ({}, file) => {
  const request = takeRequest()
  if (request === 'app' || !isKitPackageTest(file.file.filepath)) return
  await loadTestApp()
  restore = swapRoleMatrix(kitDefaultMatrix())
})

afterAll(() => {
  restore?.()
  restore = null
})
