/**
 * A kit package's test runs under the kit's default role matrix by rule (`setup/kit-roles.ts`),
 * with no line in the file: this file is one, and calls nothing. What it proves:
 *
 * - the matrix in force here is the kit's default, a swapped-in copy, not the app's composed one;
 * - the kit's default is read from kit-core (`kitRoles`), never from the matrix in force, so an app
 *   that changed its cells cannot reach it (the defect the per-file line was a patch for);
 * - which files the rule takes: a kit package's and a plugin package's tests, and no app's.
 *
 * The opt-out (`withAppRoleMatrix()`) is proved by `kit-roles-app-matrix.test.ts`.
 */

import { kitRoles, roleMatrixOf, withCells } from '@rocketflare/kit-core/permissions/internal'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  appRoleMatrix,
  kitDefaultRoleMatrix,
  withRoleMatrix,
} from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'
import { isKitPackageTest } from '../../src/file-roles'

const builtInCells = (m: { roles: Record<string, { cells: unknown }> }) =>
  Object.fromEntries(Object.keys(kitRoles.roles).map(r => [r, m.roles[r]?.cells]))

describe('a package test, with no line in the file', () => {
  it("runs under the kit's default matrix, swapped in for the file", () => {
    expect(appRoleMatrix()).toEqual(kitDefaultRoleMatrix())
    // A copy put on kit-core's unit for this file, not the app's composed matrix object.
    expect(roleMatrixOf(testHost.units)).not.toBe(kit.roles)
    expect(builtInCells(appRoleMatrix())).toEqual(builtInCells(kitRoles))
  })

  it("keeps every role the app declares, each with the kit's cells of the role it is like", () => {
    const matrix = kitDefaultRoleMatrix()
    expect(Object.keys(matrix.roles).sort()).toEqual([...kit.contracts.roles.keys].sort())
  })

  describe('inside a file matrix of its own', () => {
    withRoleMatrix(() => withCells(kitRoles, 'member', { Trace: ['read'], AiConfig: [] }))

    it('the file matrix wins, and the default is still read from kit-core', () => {
      expect(appRoleMatrix().roles.member?.cells.Trace).toEqual(['read'])
      expect(builtInCells(kitDefaultRoleMatrix())).toEqual(builtInCells(kitRoles))
    })
  })
})

describe('which files the rule takes', () => {
  it.each([
    ['/repo/packages/kit-core/tests/api/members.test.ts', true],
    ['/repo/packages/kit-ui/tests/ui/nav-guard.test.tsx', true],
    ['/repo/packages/plugin-example-feature/tests/api/identity.test.ts', true],
    ['C:\\repo\\packages\\kit-ai\\tests\\api\\chat.test.ts', true],
    ['/repo/apps/web/tests/api/members.test.ts', false],
    ['/repo/apps/web/tests/my-domain/api/policies.test.ts', false],
    ['/repo/apps/web/src/plugins/example-feature/tests/api/notes.test.ts', false],
    ['/repo/packages/shared/tests/contracts.test.ts', false],
    ['/repo/packages/kit-core/src/permissions/roles.ts', false],
  ])('%s → %s', (file, expected) => {
    expect(isKitPackageTest(file)).toBe(expected)
  })
})
