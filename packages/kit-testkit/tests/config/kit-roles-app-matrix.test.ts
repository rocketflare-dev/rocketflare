/**
 * The opt-out from the package default: a package test ABOUT the app's composed matrix says so with
 * `withAppRoleMatrix()`, and then runs under the app's matrix itself (the object the app composed,
 * not a copy). The default is `kit-roles-default.test.ts`.
 */

import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { appRoleMatrix, withAppRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'

withAppRoleMatrix()

describe('withAppRoleMatrix()', () => {
  it("runs the file under the app's composed matrix", () => {
    expect(appRoleMatrix()).toBe(kit.roles)
    expect(testHost.units.find(u => u.id === 'kit:core')?.roles).toBe(kit.roles)
  })
})
