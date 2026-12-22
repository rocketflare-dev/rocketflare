/**
 * What an admin sees and does with the outbound webhooks the developer declared: which are on, the
 * delivery log and Replay. **There is no way to add one or to name an address**: the integration
 * declares each (`outbound`, `./define.ts`), and an admin only turns it on or off. Each entry point
 * asserts for itself, in the order `connections.ts` documents: the flag, then the ability on the
 * INSTANCE (the `Integration` the webhook belongs to, `update`: an admin's, never a member's), then
 * the data. A caller who may not manage the integration sees an empty list, and cannot switch or
 * replay anything (403).
 *
 * - **A webhook is off until an admin turns it on.** A key with no row is off; turning it on writes
 *   the row, clears the failure count and the reason it was turned off, and is audited as
 *   `integration.outbound_toggled` (who, which, and the switch before). One that sends to the
 *   address an admin enters cannot be turned on before there is one (409 `address_missing`).
 * - **Never what was sent.** A delivery row says that it went, when, and what the target answered; a
 *   digest stays on the row and in no response.
 * - **Replay** sends one delivery again, afresh on the same row: it claims the row (`failed` or `sent`
 *   to `pending`, once: a second press finds it in flight and answers 409), then enqueues the job,
 *   which runs the handler again on the event, so what goes out is what the handler makes now. A
 *   `pending` row nothing has touched for {@link STALE_PENDING_MS} is one a lost message left, and
 *   Replay takes it too. The gates still apply: a webhook that is off sends nothing.
 */
import { recordAudit } from '@rocketflare/kit-agents/governance/audit'
import type {
  IntegrationOutbound,
  IntegrationOutboundDelivery,
  IntegrationOutboundDeliveryListQuery,
  IntegrationOutboundListQuery,
  IntegrationOutboundToggled,
  UpdateIntegrationOutboundRequest,
} from '@rocketflare/kit-contracts/integrations'
import { paginationMeta } from '@rocketflare/kit-contracts/pagination'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, count, desc, eq, inArray, isNotNull, lt, or } from 'drizzle-orm'
import { admitIntegrations, type IntegrationsScope, tenantOf } from './connections'
import type { IntegrationOutboundWebhook } from './define'
import {
  type RegisteredIntegration,
  registeredIntegration,
  registeredIntegrations,
} from './registry'
import { integrationDeliveries, integrationInstallations, integrationOutboundState } from './schema'

/** A `pending` delivery nothing has touched for this long was left by a lost message. */
export const STALE_PENDING_MS = 60 * 60 * 1000

const integrationInstance = (tenantId: string, integrationId: string) =>
  tenantInstance('Integration', { tenantId, integrationId }, tenantId)

type DeliveryRow = typeof integrationDeliveries.$inferSelect

/** A delivery as the log shows it: everything but the tenant and the digest. */
export function toDelivery(row: DeliveryRow): IntegrationOutboundDelivery {
  return {
    id: row.id,
    integrationId: row.integrationId,
    key: row.key,
    connectionId: row.connectionId,
    eventId: row.eventId,
    status: row.status,
    attempts: row.attempts,
    lastStatusCode: row.lastStatusCode,
    lastError: row.lastError,
    nextRetryAt: row.nextRetryAt,
    sentAt: row.sentAt,
    createdAt: row.createdAt,
  }
}

/** One declared webhook with this organisation's switch, its last send and its last error. */
async function viewOf(
  scope: Pick<IntegrationsScope, 'db'>,
  tenantId: string,
  entry: RegisteredIntegration,
  key: string,
  hook: IntegrationOutboundWebhook
): Promise<IntegrationOutbound> {
  const { db } = scope
  const integrationId = entry.definition.id
  const mine = and(
    eq(integrationDeliveries.tenantId, tenantId),
    eq(integrationDeliveries.integrationId, integrationId),
    eq(integrationDeliveries.key, key)
  )
  const [[state], [lastSent], [latest]] = await Promise.all([
    db
      .select()
      .from(integrationOutboundState)
      .where(
        and(
          eq(integrationOutboundState.tenantId, tenantId),
          eq(integrationOutboundState.integrationId, integrationId),
          eq(integrationOutboundState.key, key)
        )
      ),
    db
      .select({ sentAt: integrationDeliveries.sentAt })
      .from(integrationDeliveries)
      .where(and(mine, isNotNull(integrationDeliveries.sentAt)))
      .orderBy(desc(integrationDeliveries.sentAt))
      .limit(1),
    db
      .select({ status: integrationDeliveries.status, lastError: integrationDeliveries.lastError })
      .from(integrationDeliveries)
      .where(mine)
      .orderBy(desc(integrationDeliveries.updatedAt))
      .limit(1),
  ])
  return {
    integrationId,
    key,
    title: hook.title,
    event: hook.on,
    target: hook.target ?? 'hosts',
    enabled: state?.enabled ?? false,
    consecutiveFailures: state?.consecutiveFailures ?? 0,
    disabledReason: state?.disabledReason ?? null,
    disabledAt: state?.disabledAt ?? null,
    lastSentAt: lastSent?.sentAt ?? null,
    // The latest delivery's trouble; a delivery that went through says nothing is wrong.
    lastError: latest && latest.status !== 'sent' ? latest.lastError : null,
  }
}

/** The integrations (of `only`, when named) the caller may manage: the ones whose webhooks they see. */
function manageable(scope: IntegrationsScope, tenantId: string, only?: string) {
  return registeredIntegrations(scope.units).filter(
    ({ definition }) =>
      (only === undefined || definition.id === only) &&
      scope.auth.ability.can('update', integrationInstance(tenantId, definition.id))
  )
}

/**
 * `GET /api/integrations/outbound`: the declared webhooks of the integrations the caller manages,
 * with their switches. A caller who manages none gets an empty list.
 */
export async function listOutboundAs(
  scope: IntegrationsScope,
  query: IntegrationOutboundListQuery
): Promise<{ items: IntegrationOutbound[] }> {
  admitIntegrations(scope.auth)
  const tenantId = tenantOf(scope.auth)
  if (query.integrationId && !registeredIntegration(scope.units, query.integrationId)) {
    throw new NotFoundError('Not found: integration')
  }
  const items: IntegrationOutbound[] = []
  for (const entry of manageable(scope, tenantId, query.integrationId)) {
    for (const [key, hook] of Object.entries(entry.definition.outbound ?? {})) {
      items.push(await viewOf(scope, tenantId, entry, key, hook))
    }
  }
  return { items }
}

/**
 * `PUT /api/integrations/outbound/:integrationId/:key`: turn one declared webhook on or off. 403
 * unless the matrix lets the caller `update` the integration.
 */
export async function updateOutboundAs(
  scope: IntegrationsScope,
  integrationId: string,
  key: string,
  request: UpdateIntegrationOutboundRequest
): Promise<IntegrationOutbound> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const entry = registeredIntegration(scope.units, integrationId)
  if (!entry) throw new NotFoundError('Not found: integration')
  const instance = integrationInstance(tenantId, integrationId)
  if (!auth.ability.can('read', instance)) throw new NotFoundError('Not found: integration')
  assertCanOn(auth.ability, 'update', instance)
  const hook = entry.definition.outbound?.[key]
  if (!hook) throw new NotFoundError('Not found: webhook')

  if (request.enabled && (hook.target ?? 'hosts') !== 'hosts') {
    const [installation] = await db
      .select({ baseUrl: integrationInstallations.baseUrl })
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, tenantId),
          eq(integrationInstallations.integrationId, integrationId)
        )
      )
    if (!installation?.baseUrl) {
      throw new ConflictError(
        `Enter the address first: an admin sets it in the ${entry.definition.title} settings.`,
        'address_missing'
      )
    }
  }

  const [before] = await db
    .select({ enabled: integrationOutboundState.enabled })
    .from(integrationOutboundState)
    .where(
      and(
        eq(integrationOutboundState.tenantId, tenantId),
        eq(integrationOutboundState.integrationId, integrationId),
        eq(integrationOutboundState.key, key)
      )
    )
  const previousEnabled = before?.enabled ?? false
  // Either way it is now an admin's choice: the count and the kit's own reason are cleared.
  const values = {
    enabled: request.enabled,
    consecutiveFailures: 0,
    disabledReason: null,
    disabledAt: null,
    updatedByUserId: auth.user.id,
  }
  await db
    .insert(integrationOutboundState)
    .values({ tenantId, integrationId, key, ...values })
    .onConflictDoUpdate({
      target: [
        integrationOutboundState.tenantId,
        integrationOutboundState.integrationId,
        integrationOutboundState.key,
      ],
      set: values,
    })
  if (previousEnabled !== request.enabled) {
    const toggled: IntegrationOutboundToggled = {
      integrationId,
      key,
      enabled: request.enabled,
      previousEnabled,
    }
    await recordAudit(db as never, {
      tenantId,
      type: 'integration.outbound_toggled',
      actorUserId: auth.user.id,
      actor: auth.actor,
      data: toggled as unknown as Record<string, unknown>,
    })
  }
  return viewOf(scope, tenantId, entry, key, hook)
}

/** `GET /api/integrations/outbound/deliveries`: the log of the integrations the caller manages, newest first. */
export async function listOutboundDeliveriesAs(
  scope: IntegrationsScope,
  query: IntegrationOutboundDeliveryListQuery
) {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const ids = manageable(scope, tenantId, query.integrationId).map(e => e.definition.id)
  if (ids.length === 0) {
    return { items: [], pagination: paginationMeta(query.page, query.pageSize, 0) }
  }
  const filter = and(
    eq(integrationDeliveries.tenantId, tenantId),
    inArray(integrationDeliveries.integrationId, ids),
    query.key ? eq(integrationDeliveries.key, query.key) : undefined,
    query.connectionId ? eq(integrationDeliveries.connectionId, query.connectionId) : undefined,
    query.status ? eq(integrationDeliveries.status, query.status) : undefined
  )
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(integrationDeliveries)
      .where(filter)
      .orderBy(desc(integrationDeliveries.createdAt), desc(integrationDeliveries.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ n: count() }).from(integrationDeliveries).where(filter),
  ])
  return {
    items: rows.map(toDelivery),
    pagination: paginationMeta(query.page, query.pageSize, Number(total?.n ?? 0)),
  }
}

/**
 * `POST /api/integrations/outbound/deliveries/:id/replay` -> 202. See the file's note: the row is
 * claimed once, the job enqueued, and a claim the queue cannot take is put back as it was.
 */
export async function replayOutboundDeliveryAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationOutboundDelivery> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  requireUuid(id, 'delivery')
  const [found] = await db
    .select()
    .from(integrationDeliveries)
    .where(and(eq(integrationDeliveries.tenantId, tenantId), eq(integrationDeliveries.id, id)))
  if (!found) throw new NotFoundError('Not found: delivery')
  // The matrix says who: `update` on this integration (an admin's; a member has `read` only).
  assertCanOn(auth.ability, 'update', integrationInstance(tenantId, found.integrationId))

  const stale = new Date(Date.now() - STALE_PENDING_MS)
  const [claimed] = await db
    .update(integrationDeliveries)
    .set({ status: 'pending', attempts: 0, lastError: null, nextRetryAt: null, sentAt: null })
    .where(
      and(
        eq(integrationDeliveries.tenantId, tenantId),
        eq(integrationDeliveries.id, found.id),
        or(
          inArray(integrationDeliveries.status, ['failed', 'sent']),
          and(
            eq(integrationDeliveries.status, 'pending'),
            lt(integrationDeliveries.updatedAt, stale)
          )
        )
      )
    )
    .returning()
  if (!claimed) {
    throw new ConflictError(
      'The delivery is still being sent. Wait for it to finish or fail.',
      'delivery_in_flight'
    )
  }
  try {
    await enqueueJob(scope.jobs, {
      type: 'integrations.outbound',
      payload: {
        tenantId,
        integrationId: found.integrationId,
        key: found.key,
        eventId: found.eventId,
        connectionId: found.connectionId,
      },
    })
  } catch (error) {
    await db
      .update(integrationDeliveries)
      .set({
        status: found.status,
        attempts: found.attempts,
        lastError: found.lastError,
        nextRetryAt: found.nextRetryAt,
        sentAt: found.sentAt,
      })
      .where(
        and(eq(integrationDeliveries.tenantId, tenantId), eq(integrationDeliveries.id, found.id))
      )
    throw error
  }
  return toDelivery(claimed)
}
