/** Moving a connection to a worse state from inside a call, and saying so to whoever notifies. */

import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { and, eq } from 'drizzle-orm'
import type { ConnectionRow } from '../connections'
import { integrationConnections } from '../schema'
import type { ClientEnv } from './env'

/** The one line a connection's change of state writes, wherever it was found. */
export const CONNECTION_MOVED = 'integration connection changed state'

/** Move a connection to a worse state, with a problem a person can act on. */
export async function flagConnection(
  env: ClientEnv,
  row: Pick<
    ConnectionRow,
    'id' | 'tenantId' | 'integrationId' | 'ownerType' | 'ownerUserId' | 'state'
  >,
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
  if (row.state !== state) {
    loggerFor(env.cfg as never, {}).warn(
      {
        integration: row.integrationId,
        connectionId: row.id,
        from: row.state,
        to: state,
        code: problem.code,
      },
      CONNECTION_MOVED
    )
  }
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
