/**
 * `rolesThatCan` over the kit's own matrix (`kitRoles`, no role added), pinned exactly. The kit-sdk
 * package test (`packages/kit-sdk/tests/config/roles-that-can.test.ts`) runs in any app that edits
 * kit-sdk, so it holds the built-in roles exactly and an added role by its `like`; the kit's
 * default answer is held here. Kit-only: a copy's roles are its own.
 */

import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { rolesThatCan } from '@rocketflare/kit-sdk/access'
import type { Subjects } from '@rocketflare/kit-sdk/auth'
import { describe, expect, it } from 'vitest'

const SITE = 'Site' as Subjects
const sitesFixture: CoreUnit = {
  id: 'sites-fixture',
  kind: 'plugin',
  grants: {
    owner: can => can('manage', SITE),
    admin: can => can('manage', SITE),
    member: can => can('read', SITE),
  },
}
const ctx = { units: [createKitCoreUnit(kitRoles), sitesFixture] as const }

describe("rolesThatCan over the kit's matrix", () => {
  it('answers exactly the kit’s roles, in order', () => {
    expect(rolesThatCan(ctx, 'manage', SITE)).toEqual(['owner', 'admin'])
    expect(rolesThatCan(ctx, 'read', SITE)).toEqual(['owner', 'admin', 'member'])
    expect(rolesThatCan(ctx, 'manage', 'TenantMember')).toEqual(['owner', 'admin'])
  })
})
