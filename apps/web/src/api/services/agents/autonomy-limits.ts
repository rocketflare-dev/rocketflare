/**
 * Autonomy limits: an organisation LOWERING how far one agent, or every agent of one unit, may act
 * (`autonomy_limits`, `@rocketflare/shared/ai/governance`, docs/CONCEPTS.md §9 "Autonomy tier").
 *
 * The code says how far an agent may go (its tools' computed tier, held to any `maxAutonomy`); a
 * tenant admin may only tighten that, never loosen it:
 *
 * - `approve` — every tool in the agent's loops that writes or sends data out asks a person first,
 *   whatever the tool declares (`tightenTools` in `tools/governance.ts`, applied in the tool loop);
 * - `suggest` — a loop handed any such tool is refused before its first turn with
 *   `agent_autonomy_exceeded`, the same refusal `maxAutonomy` gives.
 *
 * The runtime reads the limit in force ({@link tenantAutonomyFor}) when an attempt starts, so a
 * change reaches the next run and the next resumed attempt. Every query names the tenant; every
 * change is in the audit record (`autonomy.changed`), written by the route in the same transaction.
 */
import {
  type AutonomyLimit,
  type AutonomyLimitScope,
  exceedsAutonomy,
  lowerAutonomy,
  type MaxAutonomy,
} from '@rocketflare/shared/ai/governance'
import { CORE_UNIT_ID } from '@rocketflare/shared/domain-grants'
import { ERROR_CODES } from '@rocketflare/shared/errors'
import { and, eq, or } from 'drizzle-orm'
import type { Database } from '../../../db/client'
import { autonomyLimits } from '../../../db/schema/pkg/ai'
import { serverUnits } from '../../../units/server'
import { BadRequestError, NotFoundError } from '../../utils/core/errors'
import type { AgentDirectory } from './definition'

function toLimit(row: typeof autonomyLimits.$inferSelect): AutonomyLimit {
  return { scope: row.scope, key: row.key, maxAutonomy: row.maxAutonomy, updatedAt: row.updatedAt }
}

/** 404 `autonomy_target_not_found` for an agent or unit that is not installed. */
export function assertAutonomyTarget(
  agents: AgentDirectory,
  scope: AutonomyLimitScope,
  key: string
): void {
  const known =
    scope === 'agent'
      ? agents.get(key) !== undefined
      : key === CORE_UNIT_ID || serverUnits.some(unit => unit.id === key)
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
export async function listAutonomyLimits(db: Database, tenantId: string): Promise<AutonomyLimit[]> {
  const rows = await db.select().from(autonomyLimits).where(eq(autonomyLimits.tenantId, tenantId))
  return rows.map(toLimit)
}

/**
 * Create or replace one limit. Above the agent's own `maxAutonomy` is 400
 * `autonomy_above_ceiling` (a unit has no ceiling of its own: its agents' are each applied at run
 * time, the lower one answering). Returns the limit and the one it replaced, for the audit row.
 */
export async function setAutonomyLimit(
  db: Database,
  agents: AgentDirectory,
  tenantId: string,
  input: { scope: AutonomyLimitScope; key: string; maxAutonomy: MaxAutonomy; userId: string }
): Promise<{ limit: AutonomyLimit; previous: MaxAutonomy | null }> {
  const { scope, key, maxAutonomy } = input
  assertAutonomyTarget(agents, scope, key)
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
  return { limit: toLimit(row), previous: before?.maxAutonomy ?? null }
}

/** Remove one limit; returns the value it held. 404 `autonomy_limit_not_found` when there is none. */
export async function removeAutonomyLimit(
  db: Database,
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
  db: Database,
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
