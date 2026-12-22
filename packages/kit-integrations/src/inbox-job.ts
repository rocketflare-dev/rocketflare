/**
 * `integrations.inbox`: one received webhook delivery (`integration_inbox`), enqueued by the
 * receiving route (`./webhooks-receive.ts`) with ids only, or by an admin's Replay
 * (`./webhook-deliveries.ts`) with a `replayId` too. It turns the delivery into typed events and
 * leaves the row `processed` or `failed`; nothing else reads the payload.
 *
 * The flow, in order:
 *
 *   1. Load the row under the job's organisation. Missing (pruned) or no longer `received` (a retry
 *      of a message already settled): acknowledged, nothing done.
 *   2. The integration's `webhooks.toEvents(payload, ctx)`, with the connection and a client for
 *      any follow-up fetch (host-pinned, the credential attached, a span saying whom it ran as). An
 *      `app` delivery is matched to the organisation's connection here. `toEvents` that throws marks
 *      the row `failed` with a fixed sentence (plus the client's error code when it has one): the
 *      vendor's payload and whatever `toEvents` said never reach a log or the row.
 *   3. Every event is validated against its declared contract BEFORE any is emitted, so a delivery
 *      is never half-emitted for a mistake. A refused event marks the row `failed`, naming the event
 *      and the paths that were wrong, never a value.
 *   4. Each is emitted through `emitEvent` as `<integration id>.<name>` carrying `inboxId`,
 *      `connectionId` and `integrationId`, so `eventTrigger` starts runs from it with no new
 *      mechanism (`agent_runs.trigger_event_id` → the event → the delivery). The idempotency key is
 *      `<inbox id>:<index>`, so a retried job or a resent delivery never emits twice. A Replay's is
 *      `<inbox id>:<replay id>:<index>`: see `webhook-deliveries.ts` for why it emits afresh.
 *   5. The row is marked `processed` with the event ids.
 *
 * **Who it ran as** (R3). The integration's unit, never a person: the span, the client and the log
 * line say `system:<unit>`, the connection is the organisation's, and no user id is used to pick a
 * credential. (A Replay's envelope carries the admin who pressed it, as every job carries who
 * enqueued it; that is who asked, recorded in the audit row, and not whose credential acts.)
 *
 * **The span** is `integrations.inbox <id>` with the `rocketflare.integration.*` keys, the inbox id
 * and the delivery id, in a trace whose session is the inbox id, and it is the active span while
 * `toEvents` runs so a follow-up fetch nests under it. Its end carries the emitted event ids.
 */
import { integrationEventName } from '@rocketflare/kit-contracts/integrations'
import { emitEvent } from '@rocketflare/kit-core/events/internal/emit'
import { ApiError } from '@rocketflare/kit-core/http/errors'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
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
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import { and, asc, eq, ne } from 'drizzle-orm'
import { installationBaseUrl } from './base-url'
import { createIntegrationClient } from './client/client'
import type { ClientEnv } from './client/env'
import { IntegrationError } from './client/errors'
import type { IntegrationsConfig } from './config'
import { type ConnectionRow, toConnection } from './connections'
import type { IntegrationWebhookEvent, IntegrationWebhooks } from './define'
import type { IntegrationsDatabase } from './internal/database'
import { type IntegrationUnit, type RegisteredIntegration, registeredIntegration } from './registry'
import { type IntegrationInboxRow, integrationConnections, integrationInbox } from './schema'

/** What one delivery's processing reads. */
export interface InboxEnv {
  readonly db: IntegrationsDatabase
  readonly cfg: IntegrationsConfig
  readonly units: readonly IntegrationUnit[]
  /** The batch's producer: the events' deliveries are queued on it. */
  readonly jobs: ValidatedJobs | null
  readonly tracer?: Tracer
  readonly logger: Pick<Logger, 'info' | 'warn'>
  /** The job's own actor, as the record shows it. */
  readonly actor: Actor
  /** The client's seams (`fetch`, `now`), for `toEvents`' follow-up calls. */
  readonly client?: Partial<ClientEnv>
}

export interface InboxJobInput {
  readonly tenantId: string
  readonly inboxId: string
  /** A Replay's own id: its events get keys of their own. */
  readonly replayId?: string
}

/** How a delivery ended, for the caller (the job logs it; a test reads it). */
export type InboxOutcome =
  | { readonly status: 'skipped'; readonly why: 'missing' | 'settled' }
  | { readonly status: 'processed'; readonly eventIds: readonly string[] }
  | { readonly status: 'failed'; readonly reason: string }

/** The longest a failure reason is: a list of paths is cut, never the sentence's start. */
const REASON_MAX = 300

const clip = (text: string) =>
  text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text

/** Process one delivery. Throws only what a retry may fix (the queue, the database). */
export async function processInboxDelivery(
  env: InboxEnv,
  input: InboxJobInput
): Promise<InboxOutcome> {
  const { db, logger } = env
  const { tenantId, inboxId } = input
  const [row] = await db
    .select()
    .from(integrationInbox)
    .where(and(eq(integrationInbox.tenantId, tenantId), eq(integrationInbox.id, inboxId)))
  if (!row) {
    logger.info({ tenantId, inboxId }, 'integrations.inbox: the delivery is gone; acknowledged')
    return { status: 'skipped', why: 'missing' }
  }
  if (row.status !== 'received') {
    logger.info(
      { tenantId, inboxId, status: row.status },
      'integrations.inbox: the delivery is already settled; acknowledged'
    )
    return { status: 'skipped', why: 'settled' }
  }

  const registered = registeredIntegration(env.units, row.integrationId)
  const hooks = registered?.definition.webhooks
  if (!registered || !hooks) {
    return fail(
      env,
      input,
      'This integration no longer declares webhooks. Replay the delivery once it does.'
    )
  }

  const connection = await connectionOf(db, row)
  if (connection && !row.connectionId) {
    await db
      .update(integrationInbox)
      .set({ connectionId: connection.id })
      .where(and(eq(integrationInbox.tenantId, tenantId), eq(integrationInbox.id, inboxId)))
  }
  const actingAs = `system:${registered.unit}`

  const attributes: SpanAttributes = {
    ...contextAttributes({ tenantId, sessionId: inboxId }),
    ...(connection
      ? integrationAttributes({
          integrationId: row.integrationId,
          connectionId: connection.id,
          ownerType: connection.ownerType,
          ownerUserId: connection.ownerUserId,
          actingAs,
        })
      : { [ATTR.integrationId]: row.integrationId, [ATTR.integrationActingAs]: actingAs }),
    [ATTR.integrationInboxId]: inboxId,
    [ATTR.integrationDeliveryId]: row.deliveryId,
  }
  const trace = env.tracer?.startTrace({
    name: `integrations.inbox ${row.integrationId}`,
    tenantId,
    sessionId: inboxId,
    kind: 'job',
  })
  const span = trace?.span({
    name: `integrations.inbox ${row.integrationId}`,
    kind: 'job',
    attributes,
  })

  try {
    const outcome = await inSpan(span, () =>
      deliver(env, input, { row, registered, hooks, connection, actingAs })
    )
    if (outcome.status === 'processed') {
      span?.setAttributes({ [ATTR.integrationEventIds]: outcome.eventIds.join(',') })
    }
    span?.end(outcome.status === 'failed' ? { error: outcome.reason } : undefined)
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

interface Delivery {
  readonly row: IntegrationInboxRow
  readonly registered: RegisteredIntegration
  readonly hooks: IntegrationWebhooks
  readonly connection: ConnectionRow | null
  readonly actingAs: string
}

async function deliver(
  env: InboxEnv,
  input: InboxJobInput,
  { row, registered, hooks, connection, actingAs }: Delivery
): Promise<InboxOutcome> {
  const { db, logger } = env
  const { tenantId, inboxId } = input
  const integrationId = row.integrationId
  const { definition } = registered

  // 2. toEvents, with the connection and a client acting as the integration's unit.
  let produced: readonly IntegrationWebhookEvent[]
  try {
    const baseUrl = connection ? await installationBaseUrl(db, connection) : null
    const client = connection
      ? createIntegrationClient(
          { db, cfg: env.cfg, units: env.units, tracer: env.tracer, ...env.client },
          {
            registered,
            row: connection,
            acting: { actor: env.actor, userId: null, actingAs },
            baseUrl,
          }
        )
      : null
    produced = await hooks.toEvents(row.payload, {
      tenantId,
      inboxId,
      deliveryId: row.deliveryId,
      connection: connection ? toConnection(connection) : null,
      client,
    })
  } catch (error) {
    // Never the payload, never what toEvents said: ids, the integration, the client's code.
    const code = error instanceof IntegrationError ? error.code : undefined
    logger.warn(
      { tenantId, inboxId, integrationId, actingAs, ...(code && { code }) },
      'integrations.inbox: toEvents failed'
    )
    return fail(
      env,
      input,
      `${definition.title} could not read this delivery${code ? ` (${code})` : ''}. Fix the cause, then replay it.`
    )
  }

  // 3. Every event against its declared contract, before any is emitted.
  const declared = definition.events ?? {}
  const events: { name: string; payload: Record<string, unknown> }[] = []
  for (const event of produced) {
    const contract = declared[event.name]
    if (!contract) {
      return fail(
        env,
        input,
        clip(`The integration produced "${event.name}", which it does not declare as an event.`)
      )
    }
    const parsed = contract.safeParse(event.payload)
    if (!parsed.success) {
      const paths = parsed.error.issues
        .map(issue => `${issue.path.join('.') || '(payload)'}: ${issue.message}`)
        .join('; ')
      return fail(
        env,
        input,
        clip(
          `The event "${event.name}" did not match its contract (${paths}). Nothing was emitted.`
        )
      )
    }
    const own: unknown = event.payload
    if (typeof own !== 'object' || own === null || Array.isArray(own)) {
      return fail(env, input, `The event "${event.name}" must be an object.`)
    }
    events.push({ name: event.name, payload: own as Record<string, unknown> })
  }

  // 4. Emit, each under a key the delivery (and, for a Replay, the replay) owns.
  const emitted: string[] = []
  for (const [index, event] of events.entries()) {
    const key = input.replayId ? `${inboxId}:${input.replayId}:${index}` : `${inboxId}:${index}`
    try {
      const result = await emitEvent(
        db as never,
        env.jobs,
        env.units as readonly CoreUnit[],
        {
          name: integrationEventName(integrationId, event.name),
          tenantId,
          payload: {
            ...event.payload,
            inboxId,
            connectionId: connection?.id ?? row.connectionId ?? null,
            integrationId,
          },
          idempotencyKey: key,
        },
        logger
      )
      emitted.push(result.eventId)
    } catch (error) {
      // A refusal a retry cannot change (an event nobody registered): the row says so.
      if (error instanceof ApiError && error.statusCode >= 400 && error.statusCode < 500) {
        return fail(
          env,
          input,
          clip(`The event "${event.name}" was refused (${error.code ?? error.statusCode}).`)
        )
      }
      throw error
    }
  }

  // 5. Settled: the events it became.
  await db
    .update(integrationInbox)
    .set({
      status: 'processed',
      failureReason: null,
      processedAt: new Date(),
      eventIds: [...new Set([...row.eventIds, ...emitted])],
    })
    .where(and(eq(integrationInbox.tenantId, tenantId), eq(integrationInbox.id, inboxId)))
  logger.info(
    {
      tenantId,
      inboxId,
      integrationId,
      actingAs,
      events: emitted.length,
      replay: !!input.replayId,
    },
    'integrations.inbox: delivery processed'
  )
  return { status: 'processed', eventIds: emitted }
}

/** The connection a delivery is for: its endpoint's, or for an `app` one the organisation's own. */
async function connectionOf(
  db: IntegrationsDatabase,
  row: Pick<IntegrationInboxRow, 'tenantId' | 'connectionId' | 'integrationId'>
): Promise<ConnectionRow | null> {
  const where = row.connectionId
    ? and(
        eq(integrationConnections.tenantId, row.tenantId),
        eq(integrationConnections.id, row.connectionId)
      )
    : and(
        eq(integrationConnections.tenantId, row.tenantId),
        eq(integrationConnections.integrationId, row.integrationId),
        eq(integrationConnections.ownerType, 'org'),
        ne(integrationConnections.state, 'disconnected')
      )
  const [found] = await db
    .select()
    .from(integrationConnections)
    .where(where)
    .orderBy(asc(integrationConnections.createdAt))
    .limit(1)
  return found ?? null
}

/** Mark the row `failed` with a reason in plain words. */
async function fail(env: InboxEnv, input: InboxJobInput, reason: string): Promise<InboxOutcome> {
  await env.db
    .update(integrationInbox)
    .set({ status: 'failed', failureReason: reason, processedAt: new Date() })
    .where(
      and(eq(integrationInbox.tenantId, input.tenantId), eq(integrationInbox.id, input.inboxId))
    )
  env.logger.warn(
    { tenantId: input.tenantId, inboxId: input.inboxId },
    'integrations.inbox: delivery failed'
  )
  return { status: 'failed', reason }
}

export const handleIntegrationsInbox: JobHandler<'integrations.inbox'> = async (job, ctx) => {
  await processInboxDelivery(
    {
      db: ctx.db as never,
      cfg: ctx.config as unknown as IntegrationsConfig,
      units: ctx.units as readonly IntegrationUnit[],
      jobs: ctx.platform.jobs,
      tracer: ctx.tracer,
      logger: ctx.logger,
      actor: ctx.actor,
    },
    job.payload
  )
}
