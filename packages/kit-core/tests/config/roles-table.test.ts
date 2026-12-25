/**
 * The roles table renderer (`rolesTable`, `permissions/roles-table`): what a cell holds —
 * conditions, field rules, properties — for any matrix, not just the kit's. That an app's committed
 * table is its matrix is a kit check (`packages/kit-testkit/checks/config/roles-table.test.ts`).
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  actorRef,
  kitRoles,
  withAppRoles,
  withCells,
  withProperties,
} from '@rocketflare/kit-core/permissions/roles'
import { rolesTable } from '@rocketflare/kit-core/permissions/roles-table'
import { describe, expect, it } from 'vitest'

describe('the roles table', () => {
  it('renders an added role, a condition, a field rule and a property the app changed', () => {
    const roles = buildRoleContracts({
      fixtureAuditor: { label: 'Auditor', rank: 120, like: 'member' },
    })
    const matrix = withCells(
      withProperties(withAppRoles(kitRoles, roles), 'admin', { seesAllRows: false }),
      'fixtureAuditor',
      {
        AgentRun: [
          { actions: ['read'], when: { agentKey: { $in: ['a', 'b'] } } },
          { actions: ['update'], when: { requestedByUserId: actorRef('userId') } },
        ],
        TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'role'] }],
        Invitation: [],
      }
    )
    const table = rolesTable(matrix)
    expect(table).toContain('| `admin` | Admin | 200 | — | — | yes | itself |')
    expect(table).toContain('| `fixtureAuditor` | Auditor | 120 | — | — | yes | member |')
    const header = table.split('\n').find(l => l.startsWith('| Subject'))
    expect(header).toBe('| Subject | `owner` | `admin` | `support` | `fixtureAuditor` | `member` |')
    const row = (subject: string) => table.split('\n').find(l => l.startsWith(`| ${subject} |`))
    expect(row('AgentRun')?.split(' | ')[4]).toBe(
      'read when agentKey = one of a, b; update when requestedByUserId = you'
    )
    expect(row('TenantMember')?.split(' | ')[4]).toBe('read (fields: userId, name, role)')
    expect(row('Invitation')?.split(' | ')[4]).toBe('—')
  })
  it('marks external roles, in an app that has one, and is unchanged in every other', () => {
    expect(rolesTable(kitRoles)).not.toContain('External |')
    const roles = buildRoleContracts({
      fixturePartner: { label: 'Partner', rank: 50, like: 'member', external: true },
    })
    const table = rolesTable(withAppRoles(kitRoles, roles))
    expect(table).toContain('| Unit grants as | External |')
    expect(table).toContain('| `fixturePartner` | Partner | 50 | — | — | — | none | yes |')
    expect(table).toContain('| `member` | Member | 100 | — | — | yes | itself | — |')
  })
})
