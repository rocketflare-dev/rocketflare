/**
 * Outbound webhooks at run time: the subscribers that hear an event, and the `integrations.outbound`
 * job that sends one delivery. The declaration is `outbound` on `defineIntegration` (`./define.ts`);
 * the admin's switches, the log and Replay are `./outbound.ts`.
 *
 * **Hearing the event.** The integrations unit derives one subscriber per declared webhook
 * (`outbound:<integration>:<key>`, `eventSubscribers(units)`), so a webhook rides the kit's event
 * delivery like an agent trigger does: one queued `event.deliver` per webhook, retried on its own,
 * dropped when the declaring unit is off for the organisation. On an event the subscriber enqueues
 * ONE job per connection of the event's organisation, ids only (integration, key, event, connection),
 * and only where all of these hold: the flag, the declaring unit on, the integration available (its
 * operator secrets set), the installation on, and the key turned on by an admin. **Which
 * connection:** the organisation's own connections of the integration, every one of them for a `many`
 * integration. An outbound send is the organisation's, never a person's: an integration whose
 * `ownership` is `user` has none, and sends nothing.
 *
 * **The job** runs the same gates again (an admin may have turned it off since), then makes or finds
 * the delivery row, unique on `(connection, key, event)`: an event delivered twice, or a job run
 * twice, is one row and one send. The row is claimed by moving `attempts` from the value read to the
 * next, so two runs at once cannot both send. The handler then runs as the integration's unit
 * (`system:<unit>`), with a client for that connection pinned by `target`: the declared `hosts`
 * alone, or the address an admin entered alone (R3).
 *
 * **The outcome** is the row's. A success marks it `sent`. A failure that a retry may fix (a 5xx, a
 * 429, a timeout, a handler's throw) leaves it `pending` with `nextRetryAt` and throws, so the queue
 * retries with its backoff; the tries run out after {@link OUTBOUND_MAX_TRIES} and the row is
 * `failed`. A refusal a retry cannot change (a 4xx, an address that is not set) is `failed` at once.
 * The row says what happened in a fixed sentence: never the handler's message, a URL or a body.
 *
 * **Auto-disable.** Each delivery that ends `failed` adds one to the key's failure count, and a
 * `sent` one clears it. At `INTEGRATIONS_OUTBOUND_MAX_FAILURES` the key is turned off with a reason,
 * an audit row names the system actor, and the admins are told once: the update that turns it off
 * is the only one to find it still on.
 *
 * **The thread** (R4). The span is `integrations.outbound <id>.<key>` in a trace whose session is the
 * event id, with the event id, the outbound key, the delivery id and `acting_as: system:<unit>`; the
 * delivery row keeps the event id, which leads back to the event, the agent runs it started and
 * (for an event a webhook made) the inbox delivery.
 */
import { recordAudit } from '@rocketflare/kit-agents/governance/audit'
import { INTEGRATION_OUTBOUND_MAX_FAILURES } from '@rocketflare/kit-contracts/integrations'
import type {
  IntegrationsOutboundPayload,
  JobInput,
} from '@rocketflare/kit-contracts/registry/jobs'
import { notificationAnnouncer } from '@rocketflare/kit-core/events/internal/notification-events'
import { eventDefinition } from '@rocketflare/kit-core/events/internal/registry'
import type { EventSubscriber } from '@rocketflare/kit-core/events/internal/subscribers'
import { pluginEvents } from '@rocketflare/kit-core/events/internal/tables/plugin-events'
import { tenantFeatures } from '@rocketflare/kit-core/features/internal/features'
import {
  backoffSeconds,
  type JobContext,
  type JobHandler,
} from '@rocketflare/kit-core/jobs/internal/consumer'
import { enqueueJobs } from '@rocketflare/kit-core/jobs/internal/producer'
import { withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import {
  ATTR,
  contextAttributes,
  integrationAttributes,
} from '@rocketflare/kit-core/observability/internal/genai-attributes'
import type {
  SpanAttributes,
  TraceHandle,
  Tracer,
} from '@rocketflare/kit-core/observability/internal/tracer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { isUnitOff } from '@rocketflare/kit-core/org/internal/domain-switch'
import { type RoleMatrix, roleMatrixOf } from '@rocketflare/kit-core/permissions/internal'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import { collectingRealtime, type Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, eq, gte, ne, sql } from 'drizzle-orm'
import { resolveConnection } from './client/acting'
import { createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { IntegrationError } from './client/errors'
import type { IntegrationsConfig } from './config'
import { INTEGRATIONS_FEATURE } from './connections'
import type { IntegrationOutboundWebhook } from './define'
import type { IntegrationsDatabase } from './internal/database'
import { notifyOutboundOff, stateChangeNotifier } from './notices'
import {
  describeIntegration,
  type IntegrationUnit,
  type RegisteredIntegration,
  registeredIntegration,
  registeredIntegrations,
} from './registry'
import {
  integrationConnections,
  integrationDeliveries,
  integrationInstallations,
  integrationOutboundState,
} from './schema'

/**
 * Tries a delivery gets before it is `failed`: the first, and the queue's retries after it
 * (`max_retries = 3` in both tomls, so a message is delivered four times at most).
 */
export const OUTBOUND_MAX_TRIES = 4

/** The longest a reason on a row is. */
const REASON_MAX = 300

/** What the client throws that a second try cannot change. */
const FINAL_CODES: ReadonlySet<string> = new Set([
  'host_not_allowed',
  'base_url_missing',
  'credential_missing',
])

export type OutboundOutcome =
  | { readonly status: 'skipped'; readonly why: 'gone' | 'off' | 'settled' | 'claimed' }
  | { readonly status: 'sent'; readonly statusCode: number | null }
  | { readonly status: 'retry'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string }

/** What the subscriber and the job read. */
export interface OutboundEnv {
  readonly db: IntegrationsDatabase
  readonly cfg: IntegrationsConfig
  readonly units: readonly IntegrationUnit[]
  /** The organisation's feature keys. */
  readonly features: (tenantId: string) => Promise<readonly string[]>
  readonly jobs: ValidatedJobs | null
  readonly roles: RoleMatrix<string>
  /**
   * The job's own actor, as the record shows it: the integration's unit (`system:<unit>`), whose
   * subscriber the event's delivery was stamped as. (An admin's Replay enqueues the job, so its
   * envelope carries that admin: who asked. The client still says `system:<unit>` is who acts.)
   */
  readonly actor: Actor
  /** Where a notice to a person goes beyond its row; the job awaits what it collected. */
  readonly realtime?: Realtime
  readonly tracer?: Tracer
  readonly logger: Pick<Logger, 'info' | 'warn'>
  /** The client's seams (`fetch`, `now`, `sleep`, `limits`). */
  readonly client?: Partial<ClientEnv>
}

const clip = (text: string) =>
  text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text

// ---- Hearing the event ----------------------------------------------------------------------------

/** The subscriber id of one declared webhook. */
export const outboundSubscriberId = (integrationId: string, key: string) =>
  `outbound:${integrationId}:${key}`

/** Whether `entry` may send `key` for the organisation right now: every gate, in order. */
export async function mayDeliver(
  env: Pick<OutboundEnv, 'db' | 'cfg' | 'features' | 'actor'>,
  entry: RegisteredIntegration,
  key: string,
  tenantId: string
): Promise<boolean> {
  const { db } = env
  // An outbound send is the organisation's: an integration of people's own accounts has none.
  if (entry.definition.ownership === 'user') return false
  if (!(await env.features(tenantId)).includes(INTEGRATIONS_FEATURE)) return false
  if (await isUnitOff(db as never, tenantId, entry.unit)) return false
  const [installation] = await db
    .select({
      enabled: integrationInstallations.enabled,
      appMode: integrationInstallations.appMode,
      ownAppClientId: integrationInstallations.ownAppClientId,
      ownAppSecretEnc: integrationInstallations.ownAppSecretEnc,
    })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, entry.definition.id)
      )
    )
  if (installation?.enabled !== true) return false
  const cfg = env.cfg as unknown as Record<string, unknown>
  if (!describeIntegration(entry, cfg, installation).available) return false
  const [state] = await db
    .select({ enabled: integrationOutboundState.enabled })
    .from(integrationOutboundState)
    .where(
      and(
        eq(integrationOutboundState.tenantId, tenantId),
        eq(integrationOutboundState.integrationId, entry.definition.id),
        eq(integrationOutboundState.key, key)
      )
    )
  return state?.enabled === true
}

/** One subscriber per declared webhook, for `eventSubscribers(units)` of the integrations unit. */
export function outboundSubscribers(units: readonly CoreUnit[]): readonly EventSubscriber[] {
  const out: EventSubscriber[] = []
  for (const entry of registeredIntegrations(units as readonly IntegrationUnit[])) {
    for (const [key, hook] of Object.entries(entry.definition.outbound ?? {})) {
      out.push({
        id: outboundSubscriberId(entry.definition.id, key),
        event: hook.on,
        unit: entry.unit,
        actingUnit: entry.unit,
        deliver: (event, ctx) => enqueueOutbound(envOf(ctx), entry, key, event),
      })
    }
  }
  return out
}

/** One job per connection of the event's organisation, where every gate is open. Ids only. */
async function enqueueOutbound(
  env: OutboundEnv,
  entry: RegisteredIntegration,
  key: string,
  event: { readonly id: string; readonly tenantId: string }
): Promise<void> {
  const { tenantId } = event
  if (!(await mayDeliver(env, entry, key, tenantId))) return
  const connections = await env.db
    .select({ id: integrationConnections.id })
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.integrationId, entry.definition.id),
        eq(integrationConnections.ownerType, 'org'),
        ne(integrationConnections.state, 'disconnected')
      )
    )
    .orderBy(integrationConnections.createdAt, integrationConnections.id)
  const jobs: JobInput[] = connections.map(connection => ({
    type: 'integrations.outbound',
    payload: {
      tenantId,
      integrationId: entry.definition.id,
      key,
      eventId: event.id,
      connectionId: connection.id,
    },
  }))
  if (jobs.length > 0) await enqueueJobs(env.jobs, jobs)
}

// ---- The job --------------------------------------------------------------------------------------

/** Send one delivery. Throws only what a retry may fix: the queue's backoff does the waiting. */
export async function processOutbound(
  env: OutboundEnv,
  input: IntegrationsOutboundPayload
): Promise<OutboundOutcome> {
  const { db, logger } = env
  const { tenantId, integrationId, key, eventId, connectionId } = input
  const rowKey = and(
    eq(integrationDeliveries.tenantId, tenantId),
    eq(integrationDeliveries.connectionId, connectionId),
    eq(integrationDeliveries.key, key),
    eq(integrationDeliveries.eventId, eventId)
  )
  const [known] = await db.select().from(integrationDeliveries).where(rowKey)
  if (known && known.status !== 'pending') {
    return { status: 'skipped', why: 'settled' }
  }
  /** Nothing can be sent: a row that exists says so, one that does not is not made. */
  const cannot = async (why: 'gone' | 'off', reason: string): Promise<OutboundOutcome> => {
    if (known) {
      await db
        .update(integrationDeliveries)
        .set({ status: 'failed', lastError: reason, nextRetryAt: null })
        .where(
          and(eq(integrationDeliveries.id, known.id), eq(integrationDeliveries.status, 'pending'))
        )
    }
    logger.info({ tenantId, integrationId, key, eventId, why }, 'integrations.outbound: not sent')
    return { status: 'skipped', why }
  }

  const registered = registeredIntegration(env.units, integrationId)
  const hook = registered?.definition.outbound?.[key]
  if (!registered || !hook) return cannot('gone', 'The app no longer sends this update.')
  if (!(await mayDeliver(env, registered, key, tenantId))) {
    return cannot('off', 'It was turned off before it was sent. Turn it on, then replay it.')
  }
  const [connection] = await db
    .select({ id: integrationConnections.id })
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.id, connectionId),
        eq(integrationConnections.integrationId, integrationId),
        eq(integrationConnections.ownerType, 'org'),
        ne(integrationConnections.state, 'disconnected')
      )
    )
  if (!connection) return cannot('gone', 'The connection it was for is gone.')
  const [event] = await db
    .select()
    .from(pluginEvents)
    .where(and(eq(pluginEvents.id, eventId), eq(pluginEvents.tenantId, tenantId)))
  const definition = event ? eventDefinition(env.units as readonly CoreUnit[], event.name) : null
  const parsed = event && definition ? definition.schema.safeParse(event.payload) : null
  if (!event || !parsed?.success) {
    return cannot('gone', 'The event is no longer kept, so it cannot be sent.')
  }

  // One row per (connection, key, event): a second job for it finds this one.
  const [made] = await db
    .insert(integrationDeliveries)
    .values({ tenantId, integrationId, connectionId, key, eventId })
    .onConflictDoNothing()
    .returning()
  const [row] = made ? [made] : await db.select().from(integrationDeliveries).where(rowKey)
  if (row?.status !== 'pending') return { status: 'skipped', why: 'settled' }

  // The claim: whoever moves `attempts` from what they read owns this try.
  const [claimed] = await db
    .update(integrationDeliveries)
    .set({ attempts: row.attempts + 1 })
    .where(
      and(
        eq(integrationDeliveries.tenantId, tenantId),
        eq(integrationDeliveries.id, row.id),
        eq(integrationDeliveries.status, 'pending'),
        eq(integrationDeliveries.attempts, row.attempts)
      )
    )
    .returning()
  if (!claimed) return { status: 'skipped', why: 'claimed' }

  const unit = registered.unit
  const actingAs = `system:${unit}`
  const trace = env.tracer?.startTrace({
    name: `integrations.outbound ${integrationId}.${key}`,
    tenantId,
    sessionId: eventId,
    kind: 'job',
  })
  const attributes: SpanAttributes = {
    ...contextAttributes({ tenantId, sessionId: eventId }),
    ...integrationAttributes({
      integrationId,
      connectionId,
      ownerType: 'org',
      ownerUserId: null,
      actingAs,
    }),
    [ATTR.integrationEventIds]: eventId,
    [ATTR.integrationOutboundKey]: key,
    [ATTR.integrationDeliveryId]: claimed.id,
  }
  const span = trace?.span({
    name: `integrations.outbound ${integrationId}.${key}`,
    kind: 'job',
    attributes,
  })
  try {
    const outcome = await inSpan(span, () =>
      send(env, {
        claimed,
        registered,
        hook,
        key,
        event: { id: event.id, name: event.name, payload: parsed.data },
        actingAs,
      })
    )
    span?.end(
      outcome.status === 'sent' ? undefined : { error: 'reason' in outcome ? outcome.reason : '' }
    )
    return outcome
  } catch (error) {
    span?.end({ error: 'the delivery could not be processed; it will be retried' })
    throw error
  } finally {
    trace?.end()
  }
}

const inSpan = <T>(span: TraceHandle | undefined, fn: () => Promise<T>): Promise<T> =>
  span ? withActiveSpan(span, fn) : fn()

type DeliveryRow = typeof integrationDeliveries.$inferSelect

async function send(
  env: OutboundEnv,
  run: {
    readonly claimed: DeliveryRow
    readonly registered: RegisteredIntegration
    readonly hook: IntegrationOutboundWebhook
    readonly key: string
    readonly event: { readonly id: string; readonly name: string; readonly payload: unknown }
    readonly actingAs: string
  }
): Promise<OutboundOutcome> {
  const { db, logger } = env
  const { claimed, registered, hook, key, event } = run
  const { tenantId, integrationId, connectionId } = claimed
  const title = registered.definition.title
  const notices = {
    db,
    cfg: env.cfg,
    units: env.units,
    roles: env.roles,
    jobs: env.jobs,
    realtime: env.realtime,
    logger,
  }

  // What went out and what came back, seen at the transport: the handler returns nothing the kit reads.
  let digest: string | null = null
  let lastStatus: number | null = null
  const clientEnv: ClientEnv = {
    db,
    cfg: env.cfg,
    units: env.units,
    tracer: env.tracer,
    onStateChange: stateChangeNotifier(notices),
    ...env.client,
    fetch: async (input, init) => {
      digest = (await bodyDigest(init?.body)) ?? digest
      const response = await (env.client?.fetch ?? fetch)(input, init)
      lastStatus = response.status
      return response
    },
  }
  const resolution = await resolveConnection(clientEnv, {
    actor: env.actor,
    tenantId,
    integrationId,
    requesterUserId: null,
    connectionId,
  })
  if (!resolution.ok) return settle(env, run, { kind: 'final', reason: clip(resolution.hint) })

  const client = createIntegrationClient(clientEnv, {
    ...resolution,
    pin: (hook.target ?? 'hosts') === 'hosts' ? 'declared' : 'address',
  })
  let failure: { kind: 'retry' | 'final'; reason: string; statusCode?: number } | null = null
  try {
    await hook.handler(event, { client, connectionId, key, deliveryId: claimed.id })
  } catch (error) {
    // Never the handler's message: it may hold a body or a URL.
    const code = error instanceof IntegrationError ? error.code : undefined
    failure = {
      kind: code && FINAL_CODES.has(code) ? 'final' : 'retry',
      reason: `Could not send it to ${title}${code ? ` (${code})` : ''}.`,
      ...(lastStatus !== null && { statusCode: lastStatus }),
    }
    logger.warn(
      {
        tenantId,
        integrationId,
        key,
        eventId: event.id,
        actingAs: run.actingAs,
        ...(code && { code }),
      },
      'integrations.outbound: the handler failed'
    )
  }
  const status: number | null = lastStatus
  if (!failure && status !== null && status >= 400) {
    failure = {
      kind: status >= 500 || status === 408 || status === 429 ? 'retry' : 'final',
      reason: `${title} refused it (status ${status}).`,
      statusCode: status,
    }
  }
  if (failure) return settle(env, run, { ...failure, digest })
  return settle(env, run, { kind: 'sent', statusCode: status, digest })
}

type Verdict =
  | { kind: 'sent'; statusCode: number | null; digest: string | null }
  | { kind: 'retry' | 'final'; reason: string; statusCode?: number; digest?: string | null }

/** Write the try's result on the row, and what it does to the key's failure count. */
async function settle(
  env: OutboundEnv,
  run: {
    readonly claimed: DeliveryRow
    readonly registered: RegisteredIntegration
    readonly hook: IntegrationOutboundWebhook
    readonly key: string
    readonly event: { readonly id: string }
  },
  verdict: Verdict
): Promise<OutboundOutcome> {
  const { db } = env
  const { claimed, registered, hook, key } = run
  const { tenantId, integrationId } = claimed
  const now = env.client?.now?.() ?? new Date()
  const where = and(
    eq(integrationDeliveries.tenantId, tenantId),
    eq(integrationDeliveries.id, claimed.id)
  )

  if (verdict.kind === 'sent') {
    await db
      .update(integrationDeliveries)
      .set({
        status: 'sent',
        sentAt: now,
        lastStatusCode: verdict.statusCode,
        lastError: null,
        digest: verdict.digest,
        nextRetryAt: null,
      })
      .where(where)
    await db
      .update(integrationOutboundState)
      .set({ consecutiveFailures: 0 })
      .where(
        and(
          eq(integrationOutboundState.tenantId, tenantId),
          eq(integrationOutboundState.integrationId, integrationId),
          eq(integrationOutboundState.key, key),
          sql`${integrationOutboundState.consecutiveFailures} > 0`
        )
      )
    env.logger.info(
      { tenantId, integrationId, key, eventId: run.event.id, status: verdict.statusCode },
      'integrations.outbound: sent'
    )
    return { status: 'sent', statusCode: verdict.statusCode }
  }

  const fields = {
    lastError: clip(verdict.reason),
    lastStatusCode: verdict.statusCode ?? null,
    ...(verdict.digest ? { digest: verdict.digest } : {}),
  }
  if (verdict.kind === 'retry' && claimed.attempts < OUTBOUND_MAX_TRIES) {
    await db
      .update(integrationDeliveries)
      .set({
        ...fields,
        nextRetryAt: new Date(now.getTime() + backoffSeconds(claimed.attempts) * 1000),
      })
      .where(where)
    return { status: 'retry', reason: verdict.reason }
  }
  await db
    .update(integrationDeliveries)
    .set({ ...fields, status: 'failed', nextRetryAt: null })
    .where(where)
  await countFailure(env, registered, hook, key, tenantId)
  return { status: 'failed', reason: verdict.reason }
}

/**
 * One more delivery failed for good. At the limit the key goes off and the admins are told, once:
 * only the update that finds it still on turns it off.
 */
async function countFailure(
  env: OutboundEnv,
  registered: RegisteredIntegration,
  hook: IntegrationOutboundWebhook,
  key: string,
  tenantId: string
): Promise<void> {
  const { db } = env
  const integrationId = registered.definition.id
  const limit = env.cfg.INTEGRATIONS_OUTBOUND_MAX_FAILURES ?? INTEGRATION_OUTBOUND_MAX_FAILURES
  const scope = and(
    eq(integrationOutboundState.tenantId, tenantId),
    eq(integrationOutboundState.integrationId, integrationId),
    eq(integrationOutboundState.key, key)
  )
  const [counted] = await db
    .update(integrationOutboundState)
    .set({ consecutiveFailures: sql`${integrationOutboundState.consecutiveFailures} + 1` })
    .where(and(scope, eq(integrationOutboundState.enabled, true)))
    .returning({ failures: integrationOutboundState.consecutiveFailures })
  if (!counted || counted.failures < limit) return
  const vendor = registered.definition.title
  const [off] = await db
    .update(integrationOutboundState)
    .set({
      enabled: false,
      disabledAt: new Date(),
      updatedByUserId: null,
      disabledReason: `${vendor} did not accept ${limit} updates in a row, so this was turned off. Turn it on again once it's fixed.`,
    })
    .where(
      and(
        scope,
        eq(integrationOutboundState.enabled, true),
        gte(integrationOutboundState.consecutiveFailures, limit)
      )
    )
    .returning({ id: integrationOutboundState.id })
  if (!off) return
  await recordAudit(db as never, {
    tenantId,
    type: 'integration.outbound_toggled',
    actor: env.actor,
    data: { integrationId, key, enabled: false, previousEnabled: true },
  })
  env.logger.warn(
    { tenantId, integrationId, key, failures: counted.failures },
    'integrations.outbound: turned off after repeated failures'
  )
  await notifyOutboundOff(
    {
      db,
      cfg: env.cfg,
      units: env.units,
      roles: env.roles,
      jobs: env.jobs,
      realtime: env.realtime,
      logger: env.logger,
      actor: env.actor,
    },
    tenantId,
    { integrationId, key, webhookTitle: hook.title }
  )
}

/** SHA-256 (hex) of a string or bytes body; null for any other (a stream, a form). */
async function bodyDigest(body: BodyInit | null | undefined): Promise<string | null> {
  let bytes: Uint8Array | null = null
  if (typeof body === 'string') bytes = new TextEncoder().encode(body)
  else if (body instanceof Uint8Array) bytes = body
  else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body)
  else if (body instanceof URLSearchParams) bytes = new TextEncoder().encode(body.toString())
  if (!bytes) return null
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
}

// ---- Wiring ---------------------------------------------------------------------------------------

/** The subscriber's and the job's environment, from a job's context. */
function envOf(ctx: JobContext): OutboundEnv {
  return {
    db: ctx.db as never,
    cfg: ctx.config as unknown as IntegrationsConfig,
    units: ctx.units as readonly IntegrationUnit[],
    features: tenantId => tenantFeatures(ctx.db, ctx.config, ctx, tenantId),
    jobs: ctx.platform.jobs,
    roles: roleMatrixOf(ctx.units),
    actor: ctx.actor,
    tracer: ctx.tracer,
    logger: ctx.logger,
  }
}

/** A try the queue should repeat: thrown after the row says so, with nothing in it. */
class OutboundRetry extends Error {
  constructor() {
    super('The delivery will be retried')
    this.name = 'OutboundRetry'
  }
}

export const handleIntegrationsOutbound: JobHandler<'integrations.outbound'> = async (job, ctx) => {
  const realtime = collectingRealtime(
    ctx.platform.realtime,
    notificationAnnouncer(() => ctx)
  )
  let outcome: OutboundOutcome
  try {
    outcome = await processOutbound({ ...envOf(ctx), realtime }, job.payload)
  } finally {
    await realtime.flush()
  }
  if (outcome.status === 'retry') throw new OutboundRetry()
}
