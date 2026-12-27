/** Moving a connection to a worse state from inside a call, and saying so to whoever notifies. */
import { and, eq } from 'drizzle-orm'
import type { ConnectionRow } from '../connections'
import { integrationConnections } from '../schema'
import type { ClientEnv } from './env'

/** Move a connection to a worse state, with a problem a person can act on. */
export async function flagConnection(
  env: ClientEnv,
  row: Pick<ConnectionRow, 'id' | 'tenantId' | 'integrationId' | 'ownerType' | 'ownerUserId'>,
  state: 'needs_reconnect' | 'error' | 'degraded',
  problem: { code: string; message: string }
): Promise<void> {
  const at = (env.now ?? (() => new Date()))()
  await env.db
    .update(integrationConnections)
    .set({ state, lastProblem: { ...problem, at } })
    .where(
      and(eq(integrationConnections.tenantId, row.tenantId), eq(integrationConnections.id, row.id))
    )
  await env.onStateChange?.({
    tenantId: row.tenantId,
    connectionId: row.id,
    integrationId: row.integrationId,
    ownerType: row.ownerType,
    ownerUserId: row.ownerUserId,
    state,
    code: problem.code,
  })
}
