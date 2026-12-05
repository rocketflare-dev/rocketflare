/**
 * Who may see an agent run — the one rule the runs list, the run page, the inbox, the stats, Home
 * and feedback share, so "can I see this run" is never two answers.
 *
 * A run is visible to an admin IN the unit that owns it (`isRunAdmin`: the role held in the unit
 * sees every row — `seesAllRows` — and holds an unconditional `update AgentRun` in the matrix; a
 * tenant admin, owner, support visitor or global admin sees every run, and a member whose group
 * holds `admin` of a unit sees that unit's runs), and otherwise to whoever the ROLE MATRIX lets
 * `read` the run: the default member cell reads a run when `requestedByUserId` is the asking
 * person (`permissions/roles.ts`). One rule, two forms: the instance check (`canSeeRun`) and the
 * same rules as SQL (`visibleRunsSql`, through `rulesToSql`), so a list holds exactly the rows the
 * check would allow. Acting on a run (cancel, steer, answer) is `update` on the instance, likewise.
 *
 * A run stamped `visibility: 'groups'` (its unit was restricted to groups when it was created)
 * narrows the requester half: they see it only while one of their groups still holds a grant in
 * the run's unit. Admins of the unit, and of the tenant, see it as before. Rows are stamped
 * `tenant` unless an admin restricted the unit, so with no domain settings nothing changes.
 *
 * The domain and visibility are the row's, stamped at enqueue — never re-derived from today's
 * registry or today's access mode, so opening a unit later never widens its old runs.
 */
import type { AgentApprovers } from '@rocketflare/kit-contracts/ai/interrupts'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { Actions, AppAbility } from '@rocketflare/kit-contracts/registry/permissions'
import { holdsIn, seesAllRows } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { PersonActor } from '@rocketflare/kit-core/permissions/internal/actor'
import {
  rulesToSql,
  type SubjectColumns,
} from '@rocketflare/kit-core/permissions/internal/rules-sql'
import { instanceOf, tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import {
  type RoleMatrix,
  roleProperties,
  rolesThatCan,
} from '@rocketflare/kit-core/permissions/roles'
import { and, eq, inArray, or, type SQL } from 'drizzle-orm'
import type { AgentDirectory } from '../../definition'
import { agentRuns } from '../../schema'

/**
 * A caller of the run services a route calls: the viewer plus the request's CASL ability (its
 * rules decide which runs are theirs) and the tenant it was built for. Each entry point asserts
 * its action itself (`assertCan`) before any query. An `AuthContext` satisfies it.
 */
export type RunCaller = RunViewer & {
  ability: Pick<AppAbility, 'can' | 'rulesFor' | 'rules'>
  tenantId: string | null
  /** Who calls (`AuthContext.actor`): the actor the rows an action writes are recorded as. */
  actor?: PersonActor
}

/** The `agent_runs` columns behind `AgentRun`'s declared fields: what a run condition names. */
export const AGENT_RUN_COLUMNS: SubjectColumns<'AgentRun'> = {
  agentKey: agentRuns.agentKey,
  requestedByUserId: agentRuns.requestedByUserId,
  domain: agentRuns.domain,
}

/** A run row as the rules see it. */
type RunRow = {
  tenantId: string
  agentKey: string
  domain: string
  requestedByUserId: string | null
  visibility?: string
}

/** The parts of the session the run rules read; an `AuthContext` satisfies it. */
export type RunViewer = Pick<AuthContext, 'isGlobalAdmin' | 'tenantUser' | 'domainRoles'> & {
  user: { id: string }
  /** `AuthContext.grantedDomains`; absent reads as none. */
  grantedDomains?: readonly string[]
  /** `AuthContext.ability`: the matrix the role's properties and cells are read from. */
  ability?: object
}

/** The units this viewer administers through a grant (never `core`); empty with no grants. */
export function adminUnitsOf(auth: RunViewer): string[] {
  return Object.keys(auth.domainRoles).filter(
    unit => unit !== CORE_UNIT_ID && runAdminIn(auth, unit)
  )
}

/**
 * Administers every run of `unit` (the tenant with none): a global admin, or the role held there
 * — the tenant role, raised by a domain grant — both sees every row (`seesAllRows`) and holds an
 * unconditional `update AgentRun` in the matrix. Owner, admin and support, and a member granted
 * `admin` of the unit, under the kit's matrix. Asked of the core matrix on the unit's role: the
 * request's ability is compiled on the tenant role, and a grant raises the role in one unit only.
 */
function runAdminIn(auth: RunViewer, unit: string | undefined): boolean {
  return seesAllRows(auth, unit) && holdsIn(auth, unit, 'update', 'AgentRun')
}

/** Administers every run of the tenant: what `visibleRunsSql` answers `undefined` for. */
export function isTenantRunAdmin(auth: RunViewer): boolean {
  return runAdminIn(auth, undefined)
}

/**
 * The roles of `matrix` that administer runs — {@link runAdminIn} as membership roles, the
 * platform's visiting role left out (owner and admin in the kit's matrix). Who an ask falls back
 * to, and who "waiting on you" counts, read from `tenant_users.role` where no session is at hand.
 */
export function runAdminRoles(matrix: RoleMatrix<string>): string[] {
  return rolesThatCan(matrix, 'update', 'AgentRun').filter(
    role => roleProperties(matrix, role).seesAllRows
  )
}

/** May this viewer administer this run: cancel others' runs, answer an `approvers: 'admin'` ask. */
export function isRunAdmin(auth: RunViewer, run: { domain: string }): boolean {
  return runAdminIn(auth, run.domain)
}

/**
 * The run this person would start, as the matrix's conditions see it: of this agent, requested by
 * them, in the agent's unit. `create AgentRun` is asked about THIS instance — a cell may let a role
 * start only some agents (`{ agentKey: { $in: [...] } }`).
 */
export function runToStart(
  auth: { user: { id: string } },
  agents: AgentDirectory,
  agentKey: string
) {
  return instanceOf('AgentRun', {
    agentKey,
    requestedByUserId: auth.user.id,
    domain: agents.unitOf(agentKey),
  })
}

/** A `groups` run stays the matrix's to grant only while the viewer holds a grant in its unit. */
function groupVisible(auth: RunViewer, run: { domain: string; visibility?: string }): boolean {
  return run.visibility !== 'groups' || (auth.grantedDomains ?? []).includes(run.domain)
}

/** Whether the matrix lets this caller `action` this run (the instance, in the caller's tenant). */
function matrixAllows(auth: RunCaller, action: Actions, run: RunRow): boolean {
  return auth.ability.can(action, tenantInstance('AgentRun', run, auth.tenantId))
}

/**
 * A unit admin, or whoever the matrix lets `read` this run (the requester, by default) while a
 * `groups` run's unit is still granted to them.
 */
export function canSeeRun(auth: RunCaller, run: RunRow): boolean {
  if (isRunAdmin(auth, run)) return true
  return matrixAllows(auth, 'read', run) && groupVisible(auth, run)
}

/**
 * May this caller act on this run — cancel it, steer it, answer it under `approvers:
 * 'requester'`: a unit admin, or whoever the matrix lets `update` it (the requester, by default),
 * under the same `groups` rule as seeing it.
 */
export function canActOnRun(auth: RunCaller, run: RunRow): boolean {
  if (isRunAdmin(auth, run)) return true
  return matrixAllows(auth, 'update', run) && groupVisible(auth, run)
}

/**
 * {@link canSeeRun} as SQL over `agent_runs`, ANDed with the tenant predicate (never replacing
 * it): the matrix's `read AgentRun` rules translated (`rulesToSql`) and the `groups` rule, or a
 * run of a unit the viewer administers. `undefined` for a tenant admin-level viewer, who sees
 * every run.
 */
export function visibleRunsSql(auth: RunCaller): SQL | undefined {
  if (isTenantRunAdmin(auth)) return undefined
  const granted = [...(auth.grantedDomains ?? [])]
  const own = and(
    rulesToSql(auth.ability, 'read', 'AgentRun', AGENT_RUN_COLUMNS),
    granted.length
      ? or(eq(agentRuns.visibility, 'tenant'), inArray(agentRuns.domain, granted))
      : eq(agentRuns.visibility, 'tenant')
  )
  const units = adminUnitsOf(auth)
  return units.length ? or(own, inArray(agentRuns.domain, units)) : own
}

export type { AgentDirectory } from '../../definition'

/** The agent's approver policy, `'requester'` when it declares none or is no longer registered. */
export function approversFor(agents: AgentDirectory, agentKey: string): AgentApprovers {
  return agents.get(agentKey)?.meta.approvers ?? 'requester'
}

/**
 * Who may ANSWER this run's unassigned asks. **No new CASL action and no new subject**: it is the
 * `update AgentRun` the route guards, plus the agent's own `approvers` policy.
 *
 * `'requester'` is deliberately the same predicate as cancelling ({@link canActOnRun}) — "whoever
 * may cancel this run may answer it" — so there is one mental model rather than two. `'admin'` is the opt-in for
 * agents that touch money, customers or deletion: {@link isRunAdmin} only. A member then still
 * SEES their own run's ask in the inbox and gets a 403 on answering, which is correct and renders
 * read-only. An ask with assignees is decided by `canAnswerAsk` (`hitl.ts`), with this as its
 * fallback.
 *
 * An app that wants approvals on its own axis adds its OWN subject; `CORE_SUBJECTS` is extensible.
 */
export function canAnswerRun(auth: RunCaller, agents: AgentDirectory, run: RunRow): boolean {
  return approversFor(agents, run.agentKey) === 'admin'
    ? isRunAdmin(auth, run)
    : canActOnRun(auth, run)
}
