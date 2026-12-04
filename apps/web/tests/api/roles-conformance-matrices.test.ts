/**
 * The roles conformance suite holds for matrices an app may compose, each built the way an app's
 * `src/kit.ts` builds its own (no kit file edited) and served by an app over those units:
 *
 * - the kit's default cells;
 * - a member who may only chat (one agent, their own runs, no document writes, four roster
 *   fields, no AI settings);
 * - admins who administer without reading (`seesAllRows` off, the member's own-runs cell);
 * - an added role (`fixtureAuditor`, like member, reading every run, adding no document).
 *
 * The suite derives every expectation from the matrix it is handed, so the same rules pass under
 * all four. That is what lets an app change its matrix and edit no kit test.
 */
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  actorRef,
  kitRoles,
  type RoleMatrix,
  withAppRoles,
  withCells,
  withProperties,
} from '@rocketflare/kit-core/permissions/internal'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { describeRoles } from '@testkit/conformance/roles'
import { rolesImplementation } from './roles-host'

const me = actorRef('userId')
/** The kit's cells, with whatever roles the app itself declares. */
const kitDefault = (): RoleMatrix<string> => withAppRoles(kitRoles, testHost.contracts.roles)

describeRoles(rolesImplementation("the kit's default matrix", kitDefault))

describeRoles(
  rolesImplementation('a member who may only chat', () =>
    withCells(kitDefault(), 'member', {
      AgentRun: [
        { actions: ['create'], when: { agentKey: 'probe-agent' } },
        { actions: ['read', 'update'], when: { requestedByUserId: me } },
      ],
      Document: ['read'],
      TenantMember: [{ actions: ['read'], fields: ['userId', 'name', 'role', 'avatarUrl'] }],
      AiConfig: [],
    })
  )
)

describeRoles(
  rolesImplementation('admins who administer without reading', () =>
    withCells(withProperties(kitDefault(), 'admin', { seesAllRows: false }), 'admin', {
      AgentRun: kitRoles.roles.member.cells.AgentRun,
    })
  )
)

describeRoles(
  rolesImplementation('an added role', () => {
    const roles = buildRoleContracts({
      fixtureAuditor: { label: 'Auditor', rank: 120, like: 'member' },
    })
    return withCells(withAppRoles(kitRoles, roles), 'fixtureAuditor', {
      AgentRun: [
        { actions: ['create', 'read'] },
        { actions: ['manage'], when: { requestedByUserId: me } },
      ],
      Document: ['read'],
    })
  })
)
