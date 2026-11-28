/**
 * Who may see an agent run — the one rule the runs list, the run page, the inbox, the stats, Home
 * and feedback share, so "can I see this run" is never two answers.
 *
 * A run is visible to the person who requested it, and to an admin IN the unit that owns it
 * (`isAdminLevel(auth, run.domain)`): a tenant admin, owner, support visitor or global admin sees
 * every run, and a member whose group holds `admin` of a unit sees that unit's runs and nobody
 * else's. With no domain grants `auth.domainRoles` is `{}`, so the rule is exactly the old one:
 * your own runs, or every run when you are admin-level.
 *
 * The domain is the row's, stamped at enqueue — never re-derived from today's registry.
 */
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import { eq, inArray, or, type SQL } from 'drizzle-orm'
import { agentRuns } from '../../../db/schema'
import { isAdminLevel } from '../../middleware/permissions'
import type { AuthContext } from '../../types'

type RunViewer = Pick<AuthContext, 'isGlobalAdmin' | 'tenantUser' | 'domainRoles'> & {
  user: { id: string }
}

/** The units this viewer administers through a grant (never `core`); empty with no grants. */
export function adminUnitsOf(auth: RunViewer): string[] {
  return Object.keys(auth.domainRoles).filter(
    unit => unit !== CORE_UNIT_ID && isAdminLevel(auth, unit)
  )
}

/** May this viewer administer this run: cancel others' runs, answer an `approvers: 'admin'` ask. */
export function isRunAdmin(auth: RunViewer, run: { domain: string }): boolean {
  return isAdminLevel(auth, run.domain)
}

/** The requester, or an admin of the run's unit. */
export function canSeeRun(
  auth: RunViewer,
  run: { domain: string; requestedByUserId: string | null }
): boolean {
  return isRunAdmin(auth, run) || run.requestedByUserId === auth.user.id
}

/**
 * {@link canSeeRun} as SQL over `agent_runs`, ANDed with the tenant predicate (never replacing
 * it). `undefined` for a tenant admin-level viewer, who sees every run.
 */
export function visibleRunsSql(auth: RunViewer): SQL | undefined {
  if (isAdminLevel(auth)) return undefined
  const own = eq(agentRuns.requestedByUserId, auth.user.id)
  const units = adminUnitsOf(auth)
  return units.length ? or(own, inArray(agentRuns.domain, units)) : own
}
