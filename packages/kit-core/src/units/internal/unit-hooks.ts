/**
 * The units' hooks that are PART of an operation (`UnitHooks` in `units/units.ts`): run at a fixed
 * point inside it, unit by unit in list order, with no try/catch — a throw fails the operation, as
 * it would if the work were written inline. This is how kit-core's org services reach the work of
 * the packages above it (the agents' runs, the MCP server's connections) without importing them:
 * the unit that owns the work declares it, and the service calls the units it is given.
 */

import type { KitDatabase } from '../../db/client'
import { asAppDatabase } from '../../db/client'
import type { CoreUnit, MembershipEnded, TenantSuspendedContext } from '../units'

/** After the status write of a suspension, before its activity row and status hooks. */
export async function runTenantSuspendedHooks(
  db: KitDatabase,
  tenantId: string,
  units: readonly CoreUnit[],
  ctx: Omit<TenantSuspendedContext, 'units'>
): Promise<void> {
  const handed = { ...ctx, units }
  for (const unit of units) {
    await unit.hooks?.onTenantSuspended?.(asAppDatabase(db), tenantId, handed)
  }
}

/** Inside the transaction that removed a membership or set a block: a throw rolls it back. */
export async function runMembershipEndedHooks(
  tx: KitDatabase,
  units: readonly CoreUnit[],
  event: MembershipEnded
): Promise<void> {
  for (const unit of units) await unit.hooks?.onMembershipEnded?.(asAppDatabase(tx), event)
}
