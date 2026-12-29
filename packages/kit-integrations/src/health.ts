/**
 * Health: a connection's one state, computed from what it did and what a probe found.
 *
 * - **Counters.** Every call the client makes adds to its day's row (`integration_daily_counters`:
 *   calls, errors, the last call). Counts only; never a URL, a header or a body. A write that fails
 *   never fails the call.
 * - **State from counters.** A `healthy` connection becomes `degraded` when at least
 *   {@link DEGRADED_MIN_CALLS} calls in the last day failed at {@link DEGRADED_ERROR_RATE} or more;
 *   a `degraded` one is `healthy` again when under {@link RECOVERED_ERROR_RATE} fail. The harder
 *   states (`needs_reconnect`, `error`) are never cleared by traffic: the vendor refused the
 *   credential, so only a probe that succeeds, or a reconnect, ends them. `disconnected` is left alone.
 * - **The probe** runs hourly, and only for a connection with no traffic in the last hour (traffic
 *   already tells us), through the `probe` the caller hands in (`ConnectionProbe`). It acts as the
 *   system, never as a person, and its verdict is recorded on the connection and in the activity log.
 *
 * Every move to a new state goes through {@link moveToState}: the row, an activity event naming who
 * it ran as, and `onStateChange` for the notifications (`notices.ts`).
 */
import type {
  IntegrationConnectionState,
  IntegrationProblem,
} from '@rocketflare/kit-contracts/integrations'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq, isNull, lt, ne, or } from 'drizzle-orm'
import type { ConnectionStateChange } from './client/env'
import { CONNECTION_MOVED } from './client/flag'
import type { ConnectionRow } from './connections'
import { recentTotals, recentTotalsOf } from './counters'
import type { IntegrationHealth } from './define'
import type { IntegrationsDatabase } from './internal/database'
import { hasHealthCheck, type IntegrationUnit, integrationTitle } from './registry'
import { integrationConnections, integrationInstallations } from './schema'

/** Calls in the window before a failure rate means anything. */
export const DEGRADED_MIN_CALLS = 5
/** The share of failed calls at which a connection is `degraded`. */
export const DEGRADED_ERROR_RATE = 0.5
/** Under this share a `degraded` connection is `healthy` again. */
export const RECOVERED_ERROR_RATE = 0.1
/** A connection with no call for this long is probed (and not probed again for as long). */
export const PROBE_IDLE_MS = 60 * 60 * 1000

/**
 * The state the counters say, or `null` for no change. Pure: the rules above, in one place.
 */
export function stateFromCounters(
  current: IntegrationConnectionState,
  totals: { calls: number; errors: number }
): IntegrationConnectionState | null {
  const rate = totals.calls === 0 ? 0 : totals.errors / totals.calls
  if (current === 'healthy') {
    return totals.calls >= DEGRADED_MIN_CALLS && rate >= DEGRADED_ERROR_RATE ? 'degraded' : null
  }
  if (current === 'degraded') {
    return totals.calls > 0 && rate < RECOVERED_ERROR_RATE ? 'healthy' : null
  }
  return null
}

/**
 * The codes of a problem the webhook subscription caused (`webhook-subscriptions.ts`): the vendor
 * is not sending updates, or the subscription could not be renewed. Traffic or a probe that looks
 * fine does not clear one (the calls we make work; the vendor's calls to us do not): a successful
 * subscribe or renew does.
 */
export const WEBHOOK_SUBSCRIBE_FAILED_CODE = 'webhook_subscribe_failed'
export const WEBHOOK_RENEW_FAILED_CODE = 'webhook_renew_failed'
export const isWebhookProblem = (code: string | null | undefined): boolean =>
  code === WEBHOOK_SUBSCRIBE_FAILED_CODE || code === WEBHOOK_RENEW_FAILED_CODE

/** What a move needs: the database, the units (for titles), the clock and who it runs as. */
export interface HealthEnv {
  readonly db: IntegrationsDatabase
  readonly units: readonly IntegrationUnit[]
  /** Who the move ran as, as the record shows it (the task's system actor). */
  readonly actor: Actor
  readonly now?: () => Date
  readonly logger?: Logger
  readonly onStateChange?: (change: ConnectionStateChange) => void | Promise<void>
}

/** Words for a person, never the vendor's text or a code. */
export function problemFor(
  title: string,
  state: IntegrationConnectionState
): Omit<IntegrationProblem, 'at'> | null {
  if (state === 'needs_reconnect') {
    return {
      code: 'needs_reconnect',
      message: `${title} stopped accepting our sign-in. Reconnect it to keep it up to date.`,
    }
  }
  if (state === 'error') {
    return {
      code: 'check_failed',
      message: `${title} reported a problem that is not fixed by waiting. Choose Test connection to see it again, or reconnect.`,
    }
  }
  if (state === 'degraded') {
    return {
      code: 'failing_often',
      message: `Many recent requests to ${title} failed. This is often temporary. If it lasts, choose Test connection.`,
    }
  }
  return null
}

/**
 * Move a connection to `next` and tell whoever listens. The row, one `integration.health_changed`
 * activity event (who it ran as, and the way it was found: `counters` or `probe`), then
 * `onStateChange`. Does nothing when the state is already `next`. A `disconnected` row is never moved.
 */
export async function moveToState(
  env: HealthEnv,
  row: ConnectionRow,
  next: IntegrationConnectionState,
  found: 'counters' | 'probe' | 'webhook',
  problem?: Omit<IntegrationProblem, 'at'> | null
): Promise<boolean> {
  if (row.state === next || row.state === 'disconnected') return false
  const at = (env.now ?? (() => new Date()))()
  const title = integrationTitle(env.units, row.integrationId)
  const words = problem === undefined ? problemFor(title, next) : problem
  const moved = await env.db
    .update(integrationConnections)
    .set({
      state: next,
      lastProblem: words ? { ...words, at } : null,
      ...(found === 'probe' ? { healthCheckedAt: at } : {}),
    })
    .where(
      and(
        eq(integrationConnections.tenantId, row.tenantId),
        eq(integrationConnections.id, row.id),
        eq(integrationConnections.state, row.state)
      )
    )
    .returning({ id: integrationConnections.id })
  if (moved.length === 0) return false
  await recordActivityAs(
    env.db,
    {
      tenantId: row.tenantId,
      userId: null,
      type: 'integration.health_changed',
      subjectType: 'IntegrationConnection',
      subjectId: row.id,
      metadata: {
        integrationId: row.integrationId,
        ownerType: row.ownerType,
        from: row.state,
        to: next,
        found,
      },
    },
    env.actor
  )
  env.logger?.[next === 'healthy' ? 'info' : 'warn'](
    {
      integration: row.integrationId,
      connectionId: row.id,
      from: row.state,
      to: next,
      code: words?.code ?? 'recovered',
    },
    CONNECTION_MOVED
  )
  await env.onStateChange?.({
    tenantId: row.tenantId,
    connectionId: row.id,
    integrationId: row.integrationId,
    ownerType: row.ownerType,
    ownerUserId: row.ownerUserId,
    state: next as ConnectionStateChange['state'],
    code: words?.code ?? 'recovered',
  })
  return true
}

/** Move each connection whose counters say so, all read in one query. Answers how many moved. */
export async function settleAllFromCounters(
  env: HealthEnv,
  tenantId: string,
  rows: readonly ConnectionRow[]
): Promise<number> {
  // The other states are never moved by traffic (`stateFromCounters`).
  const moving = rows.filter(r => r.state === 'healthy' || r.state === 'degraded')
  if (moving.length === 0) return 0
  const totals = await recentTotalsOf(env.db, tenantId, (env.now ?? (() => new Date()))())
  let moved = 0
  for (const row of moving) {
    if (await settle(env, row, totals.get(row.id) ?? { calls: 0, errors: 0 })) moved++
  }
  return moved
}

/** Re-read a connection's counters and move its state if they say so. Answers whether it moved. */
export async function settleFromCounters(env: HealthEnv, row: ConnectionRow): Promise<boolean> {
  const now = (env.now ?? (() => new Date()))()
  return settle(env, row, await recentTotals(env.db, row, now))
}

async function settle(
  env: HealthEnv,
  row: ConnectionRow,
  totals: { calls: number; errors: number }
): Promise<boolean> {
  const next = stateFromCounters(row.state, totals)
  // Good traffic does not say the vendor is sending us updates.
  if (next === 'healthy' && isWebhookProblem(row.lastProblem?.code)) return false
  return next ? moveToState(env, row, next, 'counters') : false
}

/** Runs the integration's own `health` for one connection (`management.ts`'s `ConnectionProbe`). */
export type HealthProbe = (row: ConnectionRow) => Promise<IntegrationHealth>

export interface ProbeReport {
  readonly probed: number
  readonly changed: number
}

/**
 * The hourly probe for one organisation: every connection that is not `disconnected`, whose
 * installation is on, whose integration declares `health`, and that has had no call and no probe in
 * the last {@link PROBE_IDLE_MS}. A busy connection is never probed: its own calls are the proof.
 * With no `probe` nothing runs. A probe that throws is `error` with words, never the vendor's text.
 */
export async function probeIdleConnections(
  env: HealthEnv,
  tenantId: string,
  probe: HealthProbe | undefined
): Promise<ProbeReport> {
  if (!probe) return { probed: 0, changed: 0 }
  const now = (env.now ?? (() => new Date()))()
  const idleBefore = new Date(now.getTime() - PROBE_IDLE_MS)
  const rows = await env.db
    .select({ connection: integrationConnections })
    .from(integrationConnections)
    .innerJoin(
      integrationInstallations,
      and(
        eq(integrationInstallations.id, integrationConnections.installationId),
        eq(integrationInstallations.tenantId, integrationConnections.tenantId)
      )
    )
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationInstallations.enabled, true),
        ne(integrationConnections.state, 'disconnected'),
        or(
          isNull(integrationConnections.lastUsedAt),
          lt(integrationConnections.lastUsedAt, idleBefore)
        ),
        or(
          isNull(integrationConnections.healthCheckedAt),
          lt(integrationConnections.healthCheckedAt, idleBefore)
        )
      )
    )
  let probed = 0
  let changed = 0
  for (const { connection: row } of rows) {
    const title = integrationTitle(env.units, row.integrationId)
    if (!hasHealthCheck(env.units, row.integrationId)) continue
    probed++
    let verdict: IntegrationHealth
    try {
      verdict = await probe(row)
    } catch {
      verdict = {
        ok: false,
        code: 'probe_failed',
        message: `The check could not reach ${title}. Choose Test connection to try again.`,
      }
    }
    // A probe that works does not clear a subscription problem: only a subscribe or renew does.
    const keepsWebhookProblem = verdict.ok && isWebhookProblem(row.lastProblem?.code)
    const next: IntegrationConnectionState = verdict.ok
      ? 'healthy'
      : verdict.needsReconnect
        ? 'needs_reconnect'
        : 'error'
    // The words are ours, so they are plain; the integration's own code is kept for support.
    const problem = verdict.ok
      ? null
      : { code: verdict.code, message: problemFor(title, next)?.message ?? '' }
    if (!keepsWebhookProblem && (await moveToState(env, row, next, 'probe', problem))) changed++
    else {
      await env.db
        .update(integrationConnections)
        .set({ healthCheckedAt: now })
        .where(
          and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
        )
    }
  }
  return { probed, changed }
}
