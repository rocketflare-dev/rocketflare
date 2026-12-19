/**
 * Autonomy limits: an organisation LOWERING how far one agent, or every agent of one unit, may act
 * (`autonomy_limits`, `@rocketflare/kit-contracts/ai/governance`, docs/CONCEPTS.md §9 "Autonomy
 * tier").
 *
 * The code says how far an agent may go (its tools' computed tier, held to any `maxAutonomy`); a
 * tenant admin may only tighten that, never loosen it:
 *
 * - `approve` — every tool in the agent's loops that writes or sends data out asks a person first,
 *   whatever the tool declares (`tightenTools` in
 *   `@rocketflare/kit-ai/tool-loop/internal/governance`, applied in the tool loop);
 * - `suggest` — a loop handed any such tool is refused before its first turn with
 *   `agent_autonomy_exceeded`, the same refusal `maxAutonomy` gives.
 *
 * The runtime reads the limit in force ({@link tenantAutonomyFor}) when an attempt starts, so a
 * change reaches the next run and the next resumed attempt. Every query names the tenant; every
 * change is in the audit record (`autonomy.changed`), written in the change's own transaction by
 * {@link setAutonomyLimitAs} / {@link removeAutonomyLimitAs}, which assert `manage Group` first.
 */

import type { AiInferenceDatabase } from '@rocketflare/kit-ai/models/internal/database'
import { autonomyLimits } from '@rocketflare/kit-ai/schema'
import { forgetUnitAutonomyLimits } from '@rocketflare/kit-ai/tool-loop/internal/surface-limits'
import {
  type AutonomyLimit,
  type AutonomyLimitScope,
  exceedsAutonomy,
  lowerAutonomy,
  type MaxAutonomy,
} from '@rocketflare/kit-contracts/ai/governance'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { CORE_UNIT_ID } from '@rocketflare/kit-contracts/org/domain-grants'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Defer } from '@rocketflare/kit-core/http/route-helpers'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { assertCan } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { type CoreUnit, isGovernedUnit } from '@rocketflare/kit-core/units/units'
import { and, eq, or } from 'drizzle-orm'
import type { AgentDirectory } from '../definition'
import type { AgentsDatabase } from '../internal/database'
import { recordAudit } from './audit'

function toLimit(row: typeof autonomyLimits.$inferSelect): AutonomyLimit {
  return { scope: row.scope, key: row.key, maxAutonomy: row.maxAutonomy, updatedAt: row.updatedAt }
}

/**
 * 404 `autonomy_target_not_found` for an agent or unit that is not installed. A unit target is
 * `core` or a governed unit; the kit's own units are never one.
 */
export function assertAutonomyTarget(
  agents: AgentDirectory,
  units: readonly CoreUnit[],
  scope: AutonomyLimitScope,
  key: string
): void {
  const known =
    scope === 'agent'
      ? agents.get(key) !== undefined
      : key === CORE_UNIT_ID || units.some(unit => isGovernedUnit(unit) && unit.id === key)
  if (!known) {
    throw new NotFoundError(
      scope === 'agent'
        ? `No installed agent is called '${key}'`
        : `No installed domain or plugin is called '${key}'`,
      ERROR_CODES.autonomyTargetNotFound
    )
  }
}

/** This organisation's limits, every scope. Empty for one that never set any. */
export async function listAutonomyLimits(
  db: AiInferenceDatabase,
  tenantId: string
): Promise<AutonomyLimit[]> {
  const rows = await db.select().from(autonomyLimits).where(eq(autonomyLimits.tenantId, tenantId))
  return rows.map(toLimit)
}

/**
 * Create or replace one limit. Above the agent's own `maxAutonomy` is 400
 * `autonomy_above_ceiling` (a unit has no ceiling of its own: its agents' are each applied at run
 * time, the lower one answering). Returns the limit and the one it replaced, for the audit row.
 */
async function setAutonomyLimit(
  db: AgentsDatabase,
  agents: AgentDirectory,
  units: readonly CoreUnit[],
  tenantId: string,
  input: { scope: AutonomyLimitScope; key: string; maxAutonomy: MaxAutonomy; userId: string }
): Promise<{ limit: AutonomyLimit; previous: MaxAutonomy | null }> {
  const { scope, key, maxAutonomy } = input
  assertAutonomyTarget(agents, units, scope, key)
  const agent = scope === 'agent' ? agents.get(key) : undefined
  if (agent) {
    const ceiling = agent.meta.maxAutonomy
    if (ceiling && exceedsAutonomy(maxAutonomy, ceiling)) {
      throw new BadRequestError(
        `A limit may only lower an agent's autonomy: '${key}' already asserts maxAutonomy '${ceiling}'`,
        ERROR_CODES.autonomyAboveCeiling,
        { maxAutonomy: ceiling }
      )
    }
  }
  const where = and(
    eq(autonomyLimits.tenantId, tenantId),
    eq(autonomyLimits.scope, scope),
    eq(autonomyLimits.key, key)
  )
  const [before] = await db
    .select({ maxAutonomy: autonomyLimits.maxAutonomy })
    .from(autonomyLimits)
    .where(where)
  const set = { maxAutonomy, updatedByUserId: input.userId }
  const [row] = await db
    .insert(autonomyLimits)
    .values({ tenantId, scope, key, ...set })
    .onConflictDoUpdate({
      target: [autonomyLimits.tenantId, autonomyLimits.scope, autonomyLimits.key],
      set: { ...set, updatedAt: new Date() },
    })
    .returning()
  if (!row) throw new Error('autonomy_limits: upsert returned no row')
  forgetUnitAutonomyLimits(db, tenantId)
  return { limit: toLimit(row), previous: before?.maxAutonomy ?? null }
}

/** Remove one limit; returns the value it held. 404 `autonomy_limit_not_found` when there is none. */
async function removeAutonomyLimit(
  db: AgentsDatabase,
  tenantId: string,
  scope: AutonomyLimitScope,
  key: string
): Promise<MaxAutonomy> {
  const [removed] = await db
    .delete(autonomyLimits)
    .where(
      and(
        eq(autonomyLimits.tenantId, tenantId),
        eq(autonomyLimits.scope, scope),
        eq(autonomyLimits.key, key)
      )
    )
    .returning({ maxAutonomy: autonomyLimits.maxAutonomy })
  forgetUnitAutonomyLimits(db, tenantId)
  if (!removed) {
    throw new NotFoundError(
      'There is no autonomy limit for that agent or unit',
      ERROR_CODES.autonomyLimitNotFound
    )
  }
  return removed.maxAutonomy
}

/**
 * The limit in force for one agent in one organisation: the lower of the agent's own row and its
 * unit's, or undefined when neither is set. One read.
 */
export async function tenantAutonomyFor(
  db: AiInferenceDatabase,
  agents: AgentDirectory,
  tenantId: string,
  agentKey: string
): Promise<MaxAutonomy | undefined> {
  const rows = await db
    .select({ maxAutonomy: autonomyLimits.maxAutonomy })
    .from(autonomyLimits)
    .where(
      and(
        eq(autonomyLimits.tenantId, tenantId),
        or(
          and(eq(autonomyLimits.scope, 'agent'), eq(autonomyLimits.key, agentKey)),
          and(eq(autonomyLimits.scope, 'domain'), eq(autonomyLimits.key, agents.unitOf(agentKey)))
        )
      )
    )
  return rows.reduce<MaxAutonomy | undefined>(
    (low, r) => lowerAutonomy(low, r.maxAutonomy),
    undefined
  )
}

// ---- Administering the limits as a person ---------------------------------------------------------

/** Who changes a limit, in which organisation, and where its activity row goes. */
interface AutonomyAdminScope {
  db: AgentsDatabase
  tenantId: string
  /** Its `ability` (asserted) and, for the change's audit and activity rows, `user.id`. */
  auth: Pick<AuthContext, 'ability' | 'actor'> & { user: { id: string } }
  /** The activity row, after the change commits (the route's `defer`). */
  defer: Defer
}

const auditSubject = (scope: AutonomyLimitScope, key: string) =>
  scope === 'domain' ? { domain: key } : { agentKey: key }

/**
 * `PUT /api/agents/autonomy-limits/:scope/:key`: `manage Group` (admin-level, like the rest of
 * Settings → Domains), then the target (404 `autonomy_target_not_found`) and the ceiling (400
 * `autonomy_above_ceiling`). The limit and its `autonomy.changed` audit row commit together; the
 * activity row `autonomy_limit.set` follows through `defer`.
 */
export async function setAutonomyLimitAs(
  deps: AutonomyAdminScope & {
    agents: AgentDirectory
    /** The app's units (`unitsOf(c)`): which unit a limit may name. */
    units: readonly CoreUnit[]
  },
  target: { scope: AutonomyLimitScope; key: string },
  maxAutonomy: MaxAutonomy
): Promise<AutonomyLimit> {
  const { db, tenantId, auth, agents, units, defer } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const { scope, key } = target
  const limit = await db.transaction(async tx => {
    const saved = await setAutonomyLimit(tx, agents, units, tenantId, {
      scope,
      key,
      maxAutonomy,
      userId: auth.user.id,
    })
    await recordAudit(tx, {
      tenantId,
      type: 'autonomy.changed',
      actorUserId: auth.user.id,
      actor: auth.actor,
      ...auditSubject(scope, key),
      data: { scope, key, from: saved.previous, to: maxAutonomy },
    })
    return saved.limit
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'autonomy_limit.set',
        subjectType: 'Group',
        subjectId: null,
        metadata: { scope, key, maxAutonomy },
      },
      auth.actor
    )
  )
  return limit
}

/**
 * `DELETE /api/agents/autonomy-limits/:scope/:key`: `manage Group`, then the row (404
 * `autonomy_limit_not_found`) and its `autonomy.changed` audit row in one transaction; the
 * activity row `autonomy_limit.removed` follows through `defer`.
 */
export async function removeAutonomyLimitAs(
  deps: AutonomyAdminScope,
  target: { scope: AutonomyLimitScope; key: string }
): Promise<void> {
  const { db, tenantId, auth, defer } = deps
  assertCan(auth.ability, 'manage', 'Group')
  const { scope, key } = target
  await db.transaction(async tx => {
    const from = await removeAutonomyLimit(tx, tenantId, scope, key)
    await recordAudit(tx, {
      tenantId,
      type: 'autonomy.changed',
      actorUserId: auth.user.id,
      actor: auth.actor,
      ...auditSubject(scope, key),
      data: { scope, key, from, to: null },
    })
  })
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'autonomy_limit.removed',
        subjectType: 'Group',
        subjectId: null,
        metadata: { scope, key },
      },
      auth.actor
    )
  )
}
