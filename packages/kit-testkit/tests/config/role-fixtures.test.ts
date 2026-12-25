/** Who the role fixtures pick in an app that also declares a role for outside people. */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/roles'
import { describe, expect, it } from 'vitest'
import {
  roleCan,
  roleThatCan,
  roleThatCannot,
  roleWhere,
  tenantRoleKeys,
  withRoleMatrix,
} from '../../src/fixtures/roles'

describe('beside an external role, the lowest there is', () => {
  withRoleMatrix(() =>
    withAppRoles(
      kitRoles,
      buildRoleContracts({
        fixtureGuest: { label: 'Guest', rank: 10, like: 'member', external: true },
        fixtureReader: { label: 'Reader', rank: 50, like: 'member' },
      })
    )
  )

  it('picks one of the organisation’s own people as who is refused', () => {
    expect(roleThatCannot('update', 'Integration')).toBe('fixtureReader')
    // Everyone of the organisation may, and the external role may not.
    expect(roleCan('fixtureGuest' as never, 'read', 'Integration')).toBe(false)
    expect(roleCan('fixtureReader' as never, 'read', 'Integration')).toBe(true)
    expect(roleThatCannot('read', 'Integration')).toBeNull()
  })

  it('lists and finds none but those', () => {
    expect(tenantRoleKeys()).toEqual(['owner', 'admin', 'member', 'fixtureReader'])
    expect(roleThatCan('read', 'Tenant')).toBe('owner')
    expect(roleWhere(ability => ability.cannot('read', 'Integration'))).toBeNull()
  })
})
