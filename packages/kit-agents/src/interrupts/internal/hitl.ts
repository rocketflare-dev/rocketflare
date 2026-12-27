/**
 * Human-in-the-loop timing and routing, around the interrupt machinery in
 * `interrupts.ts`:
 *
 * - **Timing** (`askTiming`): an ask's deadline is the agent's `meta.hitl.timeout`, capped at
 *   `AGENT_INTERRUPT_TIMEOUT` (the Workflow's own wait); its reminder is `meta.hitl.remindAfter`
 *   after it was raised. The sweeper sends the ONE reminder (`sendDueReminders`) and settles
 *   expired parks (`expireParkedRun` in `runs.ts`), which is where `onTimeout` applies.
 * - **Routing** (`recipientsFor`, `canAnswerAsk`, `assignedToSql`): an ask that names
 *   `assignees` goes to them — users, and the members of visibility groups — and they may see its
 *   run and answer it. An owner or admin may always answer too, so an ask whose assignees have all
 *   left is never stuck. An ask with no assignees follows the agent's `approvers`, as before.
 *
 * `onTimeout: 'reject'` answers an expired ask as a REJECTION (`cancelled`, a note saying nobody
 * answered) and wakes the run, exactly as if a person had said no. Never approve-by-default.
 */

import { isSameOriginPath } from '@rocketflare/kit-contracts/identity/auth'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import type { AgentHitl, AgentMeta } from '@rocketflare/kit-contracts/registry/agents'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import { notifyMany } from '@rocketflare/kit-core/notifications/notifications'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { type RoleMatrix, staffRoles } from '@rocketflare/kit-core/permissions/roles'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { domainGrants, groupMembers, tenantUsers } from '@rocketflare/kit-core/schema'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { AgentsConfig } from '../../config'
import type { AgentsDatabase } from '../../internal/database'
import { runAdminRoles } from '../../runs/internal/visibility'
import { type AgentRunInterruptRow, agentRunInterrupts } from '../../schema'
import { ASK_NOTIFICATION_TYPE, parseDurationMs } from './interrupts'

/** The note an ask rejected by its deadline carries — what the agent and the timeline read. */
export const TIMEOUT_REJECTION_NOTE = 'Nobody answered before the deadline'

/** When an ask raised `now` expires and when its assignees are reminded. */
export function askTiming(
  cfg: Pick<AgentsConfig, 'AGENT_INTERRUPT_TIMEOUT'>,
  hitl: AgentHitl | undefined,
  now = new Date()
): { expiresAt: Date | null; remindAt: Date | null } {
  const ceiling = parseDurationMs(cfg.AGENT_INTERRUPT_TIMEOUT)
  const own = hitl?.timeout ? parseDurationMs(hitl.timeout) : null
  const timeout = own !== null && ceiling !== null ? Math.min(own, ceiling) : (own ?? ceiling)
  const remind = hitl?.remindAfter ? parseDurationMs(hitl.remindAfter) : null
  const expiresAt = timeout === null ? null : new Date(now.getTime() + timeout)
  // A reminder due after the deadline would remind nobody of anything.
  const remindAt =
    remind === null || (timeout !== null && remind >= timeout)
      ? null
      : new Date(now.getTime() + remind)
  return { expiresAt, remindAt }
}

function hasAssignees(ask: Pick<AgentRunInterruptRow, 'assigneeUserIds' | 'assigneeGroupIds'>) {
  return ask.assigneeUserIds.length > 0 || ask.assigneeGroupIds.length > 0
}

/**
 * The members of the ask's groups who belong to the tenant, plus its named users who do. Never an
 * external user: they reach no run, so they could not answer it.
 */
async function assigneeIds(
  db: KitDatabase,
  ask: AgentRunInterruptRow,
  /** Absent where the person asking is at hand: an external user never gets that far. */
  matrix?: RoleMatrix<string>
): Promise<string[]> {
  const fromGroups = ask.assigneeGroupIds.length
    ? await db
        .select({ userId: groupMembers.userId })
        .from(groupMembers)
        .where(
          and(
            eq(groupMembers.tenantId, ask.tenantId),
            inArray(groupMembers.groupId, ask.assigneeGroupIds)
          )
        )
    : []
  const candidates = [...new Set([...ask.assigneeUserIds, ...fromGroups.map(r => r.userId)])]
  if (candidates.length === 0) return []
  // A named user who is not (or no longer) a member of the tenant is told nothing about it.
  const members = await db
    .select({ userId: tenantUsers.userId, role: tenantUsers.role })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, ask.tenantId), inArray(tenantUsers.userId, candidates)))
  const staff = matrix && staffRoles(matrix)
  return members.filter(m => !staff || staff.includes(m.role)).map(m => m.userId)
}

export async function tenantAdmins(
  db: KitDatabase,
  tenantId: string,
  roles: readonly string[]
): Promise<string[]> {
  if (roles.length === 0) return []
  const admins = await db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(
      and(eq(tenantUsers.tenantId, tenantId), inArray(tenantUsers.role, roles as MembershipRole[]))
    )
  return admins.map(a => a.userId)
}

/**
 * The run's admins: the members holding a role that administers runs in the app's matrix
 * (`runAdminRoles`: owners and admins in the kit's), and, for a run of a unit while the grant's
 * `admin` is such a role, the members of groups granted `admin` of that unit, who may answer its
 * asks and see its runs. With no domain grants this is exactly the tenant's.
 */
export async function runAdmins(
  db: KitDatabase,
  run: { tenantId: string; domain?: string },
  matrix: RoleMatrix<string>
): Promise<string[]> {
  const roles = runAdminRoles(matrix)
  const admins = await tenantAdmins(db, run.tenantId, roles)
  if (!run.domain || run.domain === CORE_UNIT_ID || !roles.includes('admin')) return admins
  const granted = await db
    .selectDistinct({ userId: groupMembers.userId, role: tenantUsers.role })
    .from(domainGrants)
    .innerJoin(
      groupMembers,
      and(
        eq(groupMembers.groupId, domainGrants.groupId),
        eq(groupMembers.tenantId, domainGrants.tenantId)
      )
    )
    .innerJoin(
      tenantUsers,
      and(eq(tenantUsers.userId, groupMembers.userId), eq(tenantUsers.tenantId, run.tenantId))
    )
    .where(
      and(
        eq(domainGrants.tenantId, run.tenantId),
        eq(domainGrants.domain, run.domain),
        eq(domainGrants.role, 'admin')
      )
    )
  const staff = staffRoles(matrix)
  const unitAdmins = granted.filter(g => staff.includes(g.role))
  return [...new Set([...admins, ...unitAdmins.map(g => g.userId)])]
}

/**
 * Who is told about an ask: its assignees when it names any (falling back to the run's admins
 * when none of them is still a member), else the requester under `approvers: 'requester'`, else
 * the run's admins — the tenant's, and an admin of the run's unit through a domain grant. **A
 * parked run nobody is told about is a hung agent**, so no branch returns nobody while the tenant
 * has an admin.
 */
export async function recipientsFor(
  db: KitDatabase,
  run: { tenantId: string; requestedByUserId: string | null; domain?: string },
  approvers: 'requester' | 'admin',
  ask: AgentRunInterruptRow,
  matrix: RoleMatrix<string>
): Promise<string[]> {
  if (hasAssignees(ask)) {
    const assigned = await assigneeIds(db, ask, matrix)
    return assigned.length > 0 ? assigned : runAdmins(db, run, matrix)
  }
  if (approvers === 'requester' && run.requestedByUserId) return [run.requestedByUserId]
  return runAdmins(db, run, matrix)
}

/** {@link AgentMeta.askLink} for this run, or null: never a reason not to tell anybody. */
export function askLinkOf(
  meta: Pick<AgentMeta, 'inputSchema' | 'askLink'> | undefined,
  input: unknown
): string | null {
  if (!meta?.askLink) return null
  try {
    const parsed = meta.inputSchema.safeParse(input)
    const link = parsed.success ? meta.askLink(parsed.data) : null
    return link && isSameOriginPath(link) ? link : null
  } catch {
    return null
  }
}

/** Tell the people who can answer that a run is waiting on them (`reminder` for the second time). */
export async function notifyApprovers(
  db: KitDatabase,
  run: { tenantId: string; id: string; requestedByUserId: string | null; domain?: string },
  agentTitle: string,
  approvers: 'requester' | 'admin',
  ask: AgentRunInterruptRow,
  realtime: Realtime | undefined,
  matrix: RoleMatrix<string>,
  options: { reminder?: boolean; link?: string | null } = {}
): Promise<void> {
  const recipients = await recipientsFor(db, run, approvers, ask, matrix)
  await notifyMany(
    db,
    recipients,
    {
      tenantId: run.tenantId,
      type: ASK_NOTIFICATION_TYPE,
      title: options.reminder
        ? `Reminder: ${agentTitle} is still waiting for your decision`
        : `${agentTitle} needs your decision`,
      body: ask.message,
      // The run id is what the bell deep-links to: the question is answered on the run page, in
      // front of the timeline that explains why it is being asked, unless the agent says where.
      data: {
        runId: run.id,
        interruptId: ask.id,
        ...(options.link && { link: options.link }),
        ...(options.reminder && { reminder: true }),
      },
    },
    realtime
  )
}

/**
 * May this caller answer this ask? An assigned ask: an assignee, or an admin of the run
 * (`isRunAdmin`). Otherwise the agent's own rule (`fallback`: `canAnswerRun` in `visibility.ts`).
 */
export async function canAnswerAsk(
  db: KitDatabase,
  user: { id: string; isRunAdmin: boolean },
  ask: AgentRunInterruptRow,
  fallback: () => boolean
): Promise<boolean> {
  if (!hasAssignees(ask)) return fallback()
  if (user.isRunAdmin) return true
  return (await assigneeIds(db, ask)).includes(user.id)
}

/**
 * SQL: the interrupt row is assigned to `userId` — named, or through a group they are in. What
 * the inbox and run visibility OR into their member predicate.
 */
export function assignedToSql(tenantId: string, userId: string): SQL {
  return sql`(${userId}::uuid = ANY(${agentRunInterrupts.assigneeUserIds}) OR ${agentRunInterrupts.assigneeGroupIds} && ARRAY(SELECT ${groupMembers.groupId} FROM ${groupMembers} WHERE ${groupMembers.tenantId} = ${tenantId} AND ${groupMembers.userId} = ${userId}))`
}

/** `true` when some ask of this run is assigned to `userId` — they may then see the run. */
export async function runAssignedTo(
  db: AgentsDatabase,
  tenantId: string,
  runId: string,
  userId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: agentRunInterrupts.id })
    .from(agentRunInterrupts)
    .where(
      and(
        eq(agentRunInterrupts.tenantId, tenantId),
        eq(agentRunInterrupts.runId, runId),
        assignedToSql(tenantId, userId)
      )
    )
    .limit(1)
  return row !== undefined
}

/** Mark the reminder sent — compare-and-set, so two sweeps never remind twice. */
export async function claimReminder(
  db: AgentsDatabase,
  ask: AgentRunInterruptRow
): Promise<boolean> {
  const [row] = await db
    .update(agentRunInterrupts)
    .set({ remindedAt: new Date() })
    .where(
      and(
        eq(agentRunInterrupts.id, ask.id),
        eq(agentRunInterrupts.tenantId, ask.tenantId),
        eq(agentRunInterrupts.status, 'pending'),
        sql`${agentRunInterrupts.remindedAt} IS NULL`
      )
    )
    .returning({ id: agentRunInterrupts.id })
  return row !== undefined
}
