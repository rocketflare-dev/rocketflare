/**
 * The app's role matrix as a committed table (`docs/roles-table.md`, `rolesTable`): the committed
 * file is the matrix the app composes now, so a change to who may do what shows up in review as a
 * diff of the table. And the renderer says what a cell holds — conditions, field rules, properties
 * — for any matrix, not just the kit's.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  actorRef,
  kitRoles,
  withAppRoles,
  withCells,
  withProperties,
} from '@rocketflare/kit-core/permissions/roles'
import { ROLES_TABLE_FILE, rolesTable } from '@rocketflare/kit-core/permissions/roles-table'
import { describe, expect, it } from 'vitest'
import { kit } from '@/kit'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

describe('the roles table', () => {
  it("the committed table is the app's matrix (else run `pnpm web roles:table` and commit it)", () => {
    const committed = readFileSync(path.join(REPO_ROOT, ROLES_TABLE_FILE), 'utf8')
    expect(committed, `${ROLES_TABLE_FILE} is stale: run pnpm web roles:table`).toBe(
      rolesTable(kit.roles)
    )
  })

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
})
