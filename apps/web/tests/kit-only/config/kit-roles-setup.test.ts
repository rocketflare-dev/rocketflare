/**
 * The per-file role-matrix setup (`packages/kit-testkit/src/setup/kit-roles.ts`), which runs a
 * plugin package's test collected in the web projects (every kit package runs over the fixture
 * app, which no setup touches) under the kit's default matrix, and `withAppRoleMatrix()`, its
 * opt-out. Moved from kit-testkit's `tests/config/kit-roles-{default,app-matrix}.test.ts` (kit 1.6):
 * those were package tests the setup applied to by their path; over the fixture app no setup runs,
 * so the rule is proved here by its parts: the swap the setup applies (`withKitDefaultRoles`, the
 * same `swapRoleMatrix(kitDefaultMatrix())`), the files it takes, and the request it reads.
 */
import { kitRoles, roleMatrixOf, withCells } from '@rocketflare/kit-core/permissions/internal'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  appRoleMatrix,
  kitDefaultRoleMatrix,
  withAppRoleMatrix,
  withKitDefaultRoles,
  withRoleMatrix,
} from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'
import {
  isPluginPackageTest,
  takeRequest,
} from '../../../../../packages/kit-testkit/src/file-roles'

const builtInCells = (m: { roles: Record<string, { cells: unknown }> }) =>
  Object.fromEntries(Object.keys(kitRoles.roles).map(r => [r, m.roles[r]?.cells]))

describe("under the setup's swap", () => {
  withKitDefaultRoles()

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
    // A kit package's tests run over the fixture app, never in the web projects (kit 1.6).
    ['/repo/packages/kit-core/tests/api/members.test.ts', false],
    ['/repo/packages/kit-ui/tests/ui/nav-guard.test.tsx', false],
    ['/repo/packages/plugin-example-feature/tests/api/identity.test.ts', true],
    ['C:\\repo\\packages\\plugin-notes\\tests\\api\\notes.test.ts', true],
    ['C:\\repo\\packages\\kit-ai\\tests\\api\\chat.test.ts', false],
    ['/repo/apps/web/tests/api/members.test.ts', false],
    ['/repo/apps/web/tests/my-domain/api/policies.test.ts', false],
    ['/repo/apps/web/src/plugins/example-feature/tests/api/notes.test.ts', false],
    ['/repo/packages/shared/tests/contracts.test.ts', false],
    ['/repo/packages/kit-core/src/permissions/roles.ts', false],
  ])('%s → %s', (file, expected) => {
    expect(isPluginPackageTest(file)).toBe(expected)
  })
})

describe('withAppRoleMatrix()', () => {
  it('leaves the request the setup reads, which takes it once', () => {
    takeRequest()
    withAppRoleMatrix()
    expect(takeRequest()).toBe('app')
    expect(takeRequest()).toBeUndefined()
  })

  it("an app file runs under the app's composed matrix itself", () => {
    expect(appRoleMatrix()).toBe(kit.roles)
    expect(testHost.units.find(u => u.id === 'kit:core')?.roles).toBe(kit.roles)
  })
})
