/**
 * Run an integration's declared `health(client)` for ONE connection, through the client (host
 * pinning, the credential, refresh, the span), and answer its verdict. The one place a probe is
 * made: the "test now" button (`management.ts`, `testConnectionAs`) and the scheduled probe both
 * call it, so a probe always says whom it ran as.
 *
 * - From a person's request, pass `acting` built from their auth (`actingOfAuth`): the span says
 *   `person` with their user id.
 * - From a schedule there is nobody: pass `{ scheduled: ctx.actor }` and the probe runs as the
 *   integration's unit (`system:<unit>`, no user), never as the connection's owner.
 *
 * It never throws for a vendor failure: a throwing `health` is `{ ok: false, code: 'probe_failed' }`
 * with a fixed message, so no vendor text and no secret reaches a log or a screen. It does not write
 * the connection's state; the caller decides (`recordProbeVerdict` in `management.ts`).
 */

import { MCP_INTEGRATION_ID } from '@rocketflare/kit-contracts/integrations'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { type Actor, actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { type ActingParty, createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import type { ConnectionRow } from './connections'
import type { IntegrationHealth } from './define'
import { installationBaseUrl } from './internal/base-url'
import { probeMcpConnection } from './mcp'
import { registeredIntegration } from './registry'

/** Who a person's request acts as when it probes. */
export function actingOfAuth(auth: AuthContext): ActingParty {
  return { actor: actorOfAuth(auth), userId: auth.user.id, actingAs: 'person' }
}

/**
 * Whom a probe runs as: a person (`actingOfAuth`), or `{ scheduled: ctx.actor }`, the actor of the
 * schedule that probes, which the probe says is `system:<the integration's unit>` with no user.
 */
export type ProbeActing = ActingParty | { readonly scheduled: Actor }

/** Run `health` for `row`. `{ ok: true }` for an integration that declares none. */
export async function probeConnection(
  env: ClientEnv,
  row: ConnectionRow,
  acting: ProbeActing
): Promise<IntegrationHealth> {
  if (row.integrationId === MCP_INTEGRATION_ID) {
    // A remote MCP server's health is that `initialize` succeeds (`mcp.ts`).
    const party: ActingParty =
      'scheduled' in acting
        ? { actor: acting.scheduled, userId: null, actingAs: 'system:kit-integrations' }
        : acting
    return probeMcpConnection(env, row, party)
  }
  const registered = registeredIntegration(env.units, row.integrationId)
  const health = registered?.definition.health
  if (!registered || !health) return { ok: true }
  const party: ActingParty =
    'scheduled' in acting
      ? { actor: acting.scheduled, userId: null, actingAs: `system:${registered.unit}` }
      : acting
  try {
    const baseUrl = await installationBaseUrl(env.db, row)
    if (registered.definition.baseUrl && !baseUrl) {
      return {
        ok: false,
        code: 'address_missing',
        message: 'Enter the address first, then test the connection.',
      }
    }
    return await health(createIntegrationClient(env, { registered, row, acting: party, baseUrl }))
  } catch {
    return {
      ok: false,
      code: 'probe_failed',
      message: 'The check could not reach the service. Try again, or reconnect it.',
    }
  }
}
