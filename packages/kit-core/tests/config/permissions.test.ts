/**
 * How abilities are built, packed and read — true under whatever matrix the app composed (no
 * database). What the kit's DEFAULT cells say is pinned in `tests/kit-only/default-matrix.test.ts`;
 * what must hold for any matrix is the roles conformance suite (`@testkit/conformance/roles`).
 */

import { withAppRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import {
  type Actions,
  CORE_SUBJECTS,
  packedRulesSchema,
  type Role,
} from '@rocketflare/shared/permissions'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'
import {
  abilityFromPackedRules,
  applyFeatureFlags,
  buildAbility,
  emptyAbility,
  getEffectiveRole,
  kitRoles,
  packRules,
  roleProperties,
  unpackRules,
} from '../../src/permissions/internal'

// True under whatever matrix the app composed, so it runs under the app's: a copy that changed its
// cells runs it over them (every other package test runs under the kit's default).
withAppRoleMatrix()

/** Every role the app registers: the kit's four and any its `APP_ROLES` adds. */
const ROLES = kit.contracts.roles.keys

const build = (role: Role | null, features: string[] = [], isGlobalAdmin = false) =>
  buildAbility(
    {
      role,
      isGlobalAdmin,
      features,
      actor: {
        kind: 'person',
        via: 'session',
        userId: 'me-user',
        tenantId: 't',
        role,
        groupIds: [],
      },
    },
    kit.units
  )

describe('the abilities, under any matrix', () => {
  it('globalAdmin manages all, including platform subjects and every feature', () => {
    const ability = build(null, [], true)
    expect(ability.can('manage', 'all')).toBe(true)
    for (const s of CORE_SUBJECTS) expect(ability.can('manage', s)).toBe(true)
    expect(ability.can('delete', 'Tenant')).toBe(true)
    expect(ability.can('access', 'Feature:anything')).toBe(true)
    // The flag wins over whatever membership role is present.
    expect(build('member', [], true).can('manage', 'AccessRequest')).toBe(true)
  })

  it('no role → no permissions', () => {
    const ability = build(null)
    expect(ability.rules).toEqual([])
    for (const s of CORE_SUBJECTS) expect(ability.can('read', s)).toBe(false)
    expect(emptyAbility().can('read', 'Tenant')).toBe(false)
  })
})

describe('feature flags (access)', () => {
  it('a non-platform role accesses exactly the injected features', () => {
    for (const role of ROLES.filter(r => !roleProperties(kit.roles, r).platform)) {
      const ability = build(role, ['analytics'])
      expect(ability.can('access', 'Feature:analytics')).toBe(true)
      expect(ability.can('access', 'Feature:ai')).toBe(false)
      expect(build(role).can('access', 'Feature:analytics')).toBe(false)
    }
  })

  it('features never grant anything but `access`', () => {
    const ability = build('member', ['Tenant', 'all'])
    expect(ability.can('manage', 'Tenant')).toBe(false)
    expect(ability.can('manage', 'all')).toBe(false)
    expect(ability.can('access', 'Feature:Tenant')).toBe(true)
  })

  it('applyFeatureFlags is exported for custom builders', () => {
    const calls: unknown[][] = []
    applyFeatureFlags(((...args: unknown[]) => calls.push(args)) as never, ['a', 'b'])
    expect(calls).toEqual([
      ['access', 'Feature:a'],
      ['access', 'Feature:b'],
    ])
  })
})

describe('getEffectiveRole', () => {
  it('prefers the global-admin flag, then the membership role', () => {
    expect(getEffectiveRole({ isGlobalAdmin: true, tenantUser: { role: 'member' } })).toBe(
      'globalAdmin'
    )
    expect(getEffectiveRole({ isGlobalAdmin: false, tenantUser: { role: 'admin' } })).toBe('admin')
    expect(getEffectiveRole({ role: 'support' })).toBe('support')
    expect(getEffectiveRole({ isGlobalAdmin: false, tenantUser: null })).toBeNull()
  })

  it("the app's matrix has exactly one entry per registered role, and none for the global admin", () => {
    expect(Object.keys(kit.roles.roles).sort()).toEqual([...ROLES].sort())
    expect(Object.keys(kitRoles.roles)).not.toContain('globalAdmin')
  })
})

describe('pack / unpack round-trip', () => {
  for (const role of ROLES) {
    it(`${role} survives the wire`, () => {
      const original = build(role, ['analytics'])
      const packed = packRules(original)
      // What /auth/session sends is what the UI validates.
      const parsed = packedRulesSchema.parse(JSON.parse(JSON.stringify(packed)))
      const restored = abilityFromPackedRules(parsed)
      for (const s of CORE_SUBJECTS) {
        for (const a of ['manage', 'read', 'create', 'update', 'delete'] as Actions[]) {
          expect(restored.can(a, s), `${role} ${a} ${s}`).toBe(original.can(a, s))
        }
      }
      expect(restored.can('access', 'Feature:analytics')).toBe(true)
      expect(restored.can('access', 'Feature:other')).toBe(original.can('access', 'Feature:other'))
      // unpackRules normalises (arrays for action/subject, `inverted: false`); compare the shape.
      const arr = (v: unknown) => (Array.isArray(v) ? v : [v])
      const shape = (rules: { action: unknown; subject?: unknown }[]) =>
        rules.map(r => ({ action: arr(r.action), subject: arr(r.subject) }))
      expect(shape(unpackRules(parsed))).toEqual(shape(original.rules))
    })
  }

  it('globalAdmin `manage all` survives packing', () => {
    const restored = abilityFromPackedRules(packRules(build(null, [], true)))
    expect(restored.can('manage', 'all')).toBe(true)
    expect(restored.can('delete', 'User')).toBe(true)
  })
})
