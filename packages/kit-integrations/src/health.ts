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
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq, gte, isNull, lt, ne, or, sql } from 'drizzle-orm'
import type { ConnectionStateChange } from './client/env'
import type { ConnectionRow } from './connections'
import type { IntegrationHealth } from './define'
import type { IntegrationsDatabase } from './internal/database'
import { type IntegrationUnit, registeredIntegration } from './registry'
import {
  integrationConnections,
  integrationDailyCounters,
  integrationInstallations,
} from './schema'

/** Calls in the window before a failure rate means anything. */
export const DEGRADED_MIN_CALLS = 5
/** The share of failed calls at which a connection is `degraded`. */
export const DEGRADED_ERROR_RATE = 0.5
/** Under this share a `degraded` connection is `healthy` again. */
export const RECOVERED_ERROR_RATE = 0.1
/** A connection with no call for this long is probed (and not probed again for as long). */
export const PROBE_IDLE_MS = 60 * 60 * 1000

/** The UTC day of `at`, `YYYY-MM-DD`: the counters' bucket. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10)
}

/**
 * Add one call to its day. An upsert that adds, so concurrent calls never lose one. Never throws:
 * a counter is not worth failing a call for.
 */
export async function recordCall(
  db: IntegrationsDatabase,
  row: Pick<ConnectionRow, 'tenantId' | 'id'>,
  outcome: { failed: boolean },
  at: Date = new Date()
): Promise<void> {
  try {
    await db
      .insert(integrationDailyCounters)
      .values({
        tenantId: row.tenantId,
        connectionId: row.id,
        day: utcDay(at),
        calls: 1,
        errors: outcome.failed ? 1 : 0,
        lastCallAt: at,
      })
      .onConflictDoUpdate({
        target: [integrationDailyCounters.connectionId, integrationDailyCounters.day],
        set: {
          calls: sql`${integrationDailyCounters.calls} + 1`,
          errors: sql`${integrationDailyCounters.errors} + ${outcome.failed ? 1 : 0}`,
          lastCallAt: sql`greatest(${integrationDailyCounters.lastCallAt}, ${at.toISOString()}::timestamptz)`,
        },
      })
  } catch {
    // A counter is never worth failing a call for.
  }
}

/** Calls and errors over today and yesterday (UTC), which is what "the last day" means here. */
export async function recentTotals(
  db: IntegrationsDatabase,
  row: Pick<ConnectionRow, 'tenantId' | 'id'>,
  now: Date
): Promise<{ calls: number; errors: number; lastCallAt: Date | null }> {
  const since = utcDay(new Date(now.getTime() - 24 * 60 * 60 * 1000))
  const [totals] = await db
    .select({
      calls: sql<number>`coalesce(sum(${integrationDailyCounters.calls}), 0)::int`,
      errors: sql<number>`coalesce(sum(${integrationDailyCounters.errors}), 0)::int`,
      lastCallAt: sql<Date | null>`max(${integrationDailyCounters.lastCallAt})`,
    })
    .from(integrationDailyCounters)
    .where(
      and(
        eq(integrationDailyCounters.tenantId, row.tenantId),
        eq(integrationDailyCounters.connectionId, row.id),
        gte(integrationDailyCounters.day, since)
      )
    )
  return {
    calls: Number(totals?.calls ?? 0),
    errors: Number(totals?.errors ?? 0),
    lastCallAt: totals?.lastCallAt ? new Date(totals.lastCallAt) : null,
  }
}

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

/** What a move needs: the database, the units (for titles), the clock and who it runs as. */
export interface HealthEnv {
  readonly db: IntegrationsDatabase
  readonly units: readonly IntegrationUnit[]
  /** Who the move ran as, as the record shows it (the task's system actor). */
  readonly actor: Actor
  readonly now?: () => Date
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
  found: 'counters' | 'probe',
  problem?: Omit<IntegrationProblem, 'at'> | null
): Promise<boolean> {
  if (row.state === next || row.state === 'disconnected') return false
  const at = (env.now ?? (() => new Date()))()
  const title =
    registeredIntegration(env.units, row.integrationId)?.definition.title ?? row.integrationId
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

/** Re-read a connection's counters and move its state if they say so. Answers whether it moved. */
export async function settleFromCounters(env: HealthEnv, row: ConnectionRow): Promise<boolean> {
  const now = (env.now ?? (() => new Date()))()
  const next = stateFromCounters(row.state, await recentTotals(env.db, row, now))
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
    const definition = registeredIntegration(env.units, row.integrationId)?.definition
    if (!definition?.health) continue
    probed++
    let verdict: IntegrationHealth
    try {
      verdict = await probe(row)
    } catch {
      verdict = {
        ok: false,
        code: 'probe_failed',
        message: `The check could not reach ${definition.title}. Choose Test connection to try again.`,
      }
    }
    const next: IntegrationConnectionState = verdict.ok
      ? 'healthy'
      : verdict.needsReconnect
        ? 'needs_reconnect'
        : 'error'
    // The words are ours, so they are plain; the integration's own code is kept for support.
    const problem = verdict.ok
      ? null
      : { code: verdict.code, message: problemFor(definition.title, next)?.message ?? '' }
    if (await moveToState(env, row, next, 'probe', problem)) changed++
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
