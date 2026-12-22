/**
 * What an admin sees and does with the webhook deliveries an organisation received: the list, one
 * delivery's thread (the events it became and the runs those started) and Replay. Each asserts for
 * itself, in the order `connections.ts` documents: the flag, then the ability on the INSTANCE (the
 * `Integration` the delivery belongs to, `update`: an admin's, never a member's), then the data.
 *
 * **Never the payload.** The vendor's body stays in its inbox row for Replay and goes with the row at
 * retention; no response here carries it, a secret or a signature.
 *
 * **The thread** (`deliveryThread`): `integration_inbox.event_ids` are the `plugin_events` the
 * delivery became, and the runs are the `agent_runs` whose `trigger_event_id` is one of them. Those
 * two links, and the `inboxId` every such event carries, are all it takes to go from a delivery to
 * the runs it started and from a run back to its delivery.
 *
 * **Replay emits afresh.** It claims the row (`processed` or `failed` → `received`, once: a second
 * press finds it in flight and answers 409), enqueues `integrations.inbox` with a new `replayId`, and
 * the job emits its events under keys that carry that id, so they are NEW events and start new runs.
 * An admin presses Replay to re-trigger: the agent that failed, or the handler since fixed. Reusing
 * the delivery's own keys would answer the first events back and start nothing, leaving Replay good
 * only for a delivery that had failed before it emitted. What stays exactly-once is everything
 * short of the admin's choice: a queue retry of one Replay keeps its `replayId`, and a vendor's
 * resend is the same inbox row. Each Replay is an `integration.webhook_replayed` audit row naming the
 * admin; the events it makes are added to the row's `event_ids`, so the thread shows every attempt.
 */

import { agentRuns } from '@rocketflare/kit-agents/schema'
import type {
  IntegrationInboxDetail,
  IntegrationInboxItem,
  IntegrationInboxListQuery,
  IntegrationWebhookReplayed,
} from '@rocketflare/kit-contracts/integrations'
import { paginationMeta } from '@rocketflare/kit-contracts/pagination'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import { admitIntegrations, type IntegrationsScope, tenantOf } from './connections'
import { type IntegrationInboxRow, integrationConnections, integrationInbox } from './schema'

/** The `Integration` instance a delivery's abilities are asked of. */
const integrationInstance = (tenantId: string, integrationId: string) =>
  tenantInstance('Integration', { tenantId, integrationId }, tenantId)

/** The columns a response may carry: everything but the payload. */
const ITEM_COLUMNS = {
  id: integrationInbox.id,
  integrationId: integrationInbox.integrationId,
  connectionId: integrationInbox.connectionId,
  endpointId: integrationInbox.endpointId,
  deliveryId: integrationInbox.deliveryId,
  status: integrationInbox.status,
  failureReason: integrationInbox.failureReason,
  eventIds: integrationInbox.eventIds,
  receivedAt: integrationInbox.receivedAt,
  processedAt: integrationInbox.processedAt,
} as const

type ItemRow = Pick<IntegrationInboxRow, keyof typeof ITEM_COLUMNS>

const toItem = ({ eventIds, ...row }: ItemRow): IntegrationInboxItem => ({
  ...row,
  eventCount: eventIds.length,
})

/**
 * The events a delivery became and the runs they started, both read under the caller's
 * organisation. `null` when the organisation has no such delivery, or the caller may not manage
 * its integration.
 */
export async function deliveryThread(
  scope: Pick<IntegrationsScope, 'db' | 'auth'>,
  inboxId: string
): Promise<{ eventIds: string[]; runIds: string[] } | null> {
  const { db, auth } = scope
  const tenantId = tenantOf(auth)
  const [row] = await db
    .select({ integrationId: integrationInbox.integrationId, eventIds: integrationInbox.eventIds })
    .from(integrationInbox)
    .where(and(eq(integrationInbox.tenantId, tenantId), eq(integrationInbox.id, inboxId)))
  if (!row || !auth.ability.can('update', integrationInstance(tenantId, row.integrationId))) {
    return null
  }
  if (row.eventIds.length === 0) return { eventIds: [], runIds: [] }
  const runs = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(and(eq(agentRuns.tenantId, tenantId), inArray(agentRuns.triggerEventId, row.eventIds)))
    .orderBy(agentRuns.createdAt, agentRuns.id)
  return { eventIds: [...row.eventIds], runIds: runs.map(run => run.id) }
}

/**
 * `GET /api/integrations/webhooks/deliveries`: one integration's or one connection's deliveries,
 * newest first. A caller who may not manage the integration sees an empty page.
 */
export async function listDeliveriesAs(scope: IntegrationsScope, query: IntegrationInboxListQuery) {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const empty = {
    items: [] as IntegrationInboxItem[],
    pagination: paginationMeta(query.page, query.pageSize, 0),
  }
  let integrationId = query.integrationId
  if (query.connectionId) {
    const [connection] = await db
      .select({ integrationId: integrationConnections.integrationId })
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, tenantId),
          eq(integrationConnections.id, query.connectionId)
        )
      )
    if (!connection) return empty
    if (integrationId && integrationId !== connection.integrationId) return empty
    integrationId = connection.integrationId
  }
  if (!integrationId) return empty
  if (!auth.ability.can('update', integrationInstance(tenantId, integrationId))) return empty
  const filter = and(
    eq(integrationInbox.tenantId, tenantId),
    eq(integrationInbox.integrationId, integrationId),
    query.connectionId ? eq(integrationInbox.connectionId, query.connectionId) : undefined,
    query.status ? eq(integrationInbox.status, query.status) : undefined
  )
  const [rows, [total]] = await Promise.all([
    db
      .select(ITEM_COLUMNS)
      .from(integrationInbox)
      .where(filter)
      .orderBy(desc(integrationInbox.receivedAt), desc(integrationInbox.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ n: count() }).from(integrationInbox).where(filter),
  ])
  return {
    items: rows.map(toItem),
    pagination: paginationMeta(query.page, query.pageSize, Number(total?.n ?? 0)),
  }
}

/** The caller's own organisation's delivery, or 404. Another organisation's is never found. */
async function loadDelivery(scope: Pick<IntegrationsScope, 'db' | 'auth'>, id: string) {
  const { db, auth } = scope
  requireUuid(id, 'delivery')
  const [row] = await db
    .select(ITEM_COLUMNS)
    .from(integrationInbox)
    .where(and(eq(integrationInbox.tenantId, tenantOf(auth)), eq(integrationInbox.id, id)))
  if (!row) throw new NotFoundError('Not found: delivery')
  return row
}

/** `GET /api/integrations/webhooks/deliveries/:id`: the delivery, its events and the runs they started. */
export async function getDeliveryAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationInboxDetail> {
  const { auth } = scope
  admitIntegrations(auth)
  const row = await loadDelivery(scope, id)
  // Whoever may not manage the integration cannot tell its deliveries from ones that are not there.
  if (!auth.ability.can('update', integrationInstance(tenantOf(auth), row.integrationId))) {
    throw new NotFoundError('Not found: delivery')
  }
  const thread = await deliveryThread(scope, row.id)
  return { ...toItem(row), eventIds: thread?.eventIds ?? [], runIds: thread?.runIds ?? [] }
}

/**
 * `POST /api/integrations/webhooks/deliveries/:id/replay` → 202. See the file's note: the delivery
 * is claimed once, the job enqueued with a fresh `replayId`, and the audit row written. A claim the
 * queue cannot take is put back as it was.
 */
export async function replayDeliveryAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationInboxItem> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const found = await loadDelivery(scope, id)
  // The matrix says who: `update` on this integration (an admin's; a member has `read` only).
  assertCanOn(auth.ability, 'update', integrationInstance(tenantId, found.integrationId))

  const [claimed] = await db
    .update(integrationInbox)
    .set({ status: 'received', failureReason: null, processedAt: null })
    .where(
      and(
        eq(integrationInbox.tenantId, tenantId),
        eq(integrationInbox.id, found.id),
        inArray(integrationInbox.status, ['processed', 'failed'])
      )
    )
    .returning(ITEM_COLUMNS)
  if (!claimed) {
    throw new ConflictError(
      'The delivery is still being processed. Wait for it to finish or fail.',
      'delivery_in_flight'
    )
  }
  try {
    await enqueueJob(scope.jobs, {
      type: 'integrations.inbox',
      payload: { tenantId, inboxId: found.id, replayId: crypto.randomUUID() },
    })
  } catch (error) {
    await db
      .update(integrationInbox)
      .set({
        status: found.status,
        failureReason: found.failureReason,
        processedAt: found.processedAt,
      })
      .where(and(eq(integrationInbox.tenantId, tenantId), eq(integrationInbox.id, found.id)))
    throw error
  }
  const replayed: IntegrationWebhookReplayed = {
    inboxId: found.id,
    integrationId: found.integrationId,
    connectionId: found.connectionId,
    endpointId: found.endpointId,
    deliveryId: found.deliveryId,
    previousStatus: found.status,
  }
  await recordActivityAs(
    db,
    {
      tenantId,
      userId: auth.user.id,
      type: 'integration.webhook_replayed',
      subjectType: 'Integration',
      subjectId: found.integrationId,
      metadata: replayed as unknown as Record<string, unknown>,
    },
    auth.actor
  )
  return toItem(claimed)
}
