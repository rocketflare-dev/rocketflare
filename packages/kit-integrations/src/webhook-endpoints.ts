/**
 * What an admin sees and does with an organisation's webhook endpoints: the list (each endpoint's
 * URL and subscription, never a secret) and **rotating an endpoint's secret**. Each asserts for
 * itself, in the order `webhook-deliveries.ts` documents: the flag, the ability on the INSTANCE
 * (the `Integration`, `update`: an admin's, never a member's), then the data under the caller's
 * organisation. An endpoint of another organisation is a 404, whoever asks.
 *
 * **Who is shown the secret.** An endpoint's secret is not shown when the integration declares
 * `subscribe`: the vendor gets it from `subscribe` and `renew` (`secret`), so nobody needs to hold
 * it, and the response says `secret: null`. Only an integration with no `subscribe`, whose vendor
 * has a person paste the secret into its console, gets it shown: **once**, in the rotation's own
 * answer, and never again (no list, no read, no log). The first rotation of such an endpoint, whose
 * made-at-connect secret nobody saw, keeps no overlap: there is no vendor holding the old one.
 *
 * **Rotation.** The new secret is current at once; the one before it still verifies until the
 * cut-over (`overlapMinutes`, default a day, at most a week: `webhooks-receive.ts` reads both),
 * then only the new one. With `subscribe` declared the vendor is told under the endpoint's claim
 * (`renew`, else `subscribe`, handed the new secret); if it will not take it the rotation is
 * undone and the answer is a 409, so the secret the vendor holds is always one that verifies.
 * Audited as `integration.webhook_secret_rotated`, naming the admin; never a secret.
 */
import type {
  IntegrationWebhookEndpoint,
  IntegrationWebhookEndpointListQuery,
  IntegrationWebhookSecretRotated,
  RotateIntegrationWebhookSecretRequest,
  RotateIntegrationWebhookSecretResponse,
} from '@rocketflare/kit-contracts/integrations'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { sealedKeyId, sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, desc, eq } from 'drizzle-orm'
import { admitIntegrations, type IntegrationsScope, tenantOf } from './connections'
import { webhookSecretAad } from './internal/credentials'
import { registeredIntegration } from './registry'
import {
  type IntegrationWebhookEndpointRow,
  integrationConnections,
  integrationWebhookEndpoints,
} from './schema'
import { newStandardWebhookSecret } from './standard-webhooks'
import { callVendor, claimEndpoint, endpointUrl, releaseEndpoint } from './webhook-subscriptions'

const DEFAULT_OVERLAP_MINUTES = 24 * 60

const integrationInstance = (tenantId: string, integrationId: string) =>
  tenantInstance('Integration', { tenantId, integrationId }, tenantId)

function toEndpoint(
  scope: Pick<IntegrationsScope, 'cfg'>,
  row: IntegrationWebhookEndpointRow,
  now: Date
): IntegrationWebhookEndpoint {
  return {
    id: row.id,
    integrationId: row.integrationId,
    connectionId: row.connectionId,
    url: endpointUrl(scope.cfg, row.id),
    subscriptionId: row.subscriptionId,
    subscriptionExpiresAt: row.subscriptionExpiresAt,
    previousSecretValidUntil:
      row.previousSecretValidUntil && row.previousSecretValidUntil > now
        ? row.previousSecretValidUntil
        : null,
    createdAt: row.createdAt,
    rotatedAt: row.rotatedAt,
  }
}

/**
 * `GET /api/integrations/webhooks/endpoints`: one integration's or one connection's endpoints of the
 * caller's organisation. A caller who may not manage the integration sees an empty list.
 */
export async function listEndpointsAs(
  scope: IntegrationsScope,
  query: IntegrationWebhookEndpointListQuery
): Promise<{ items: IntegrationWebhookEndpoint[] }> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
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
    if (!connection) return { items: [] }
    if (integrationId && integrationId !== connection.integrationId) return { items: [] }
    integrationId = connection.integrationId
  }
  if (!integrationId) return { items: [] }
  if (!auth.ability.can('update', integrationInstance(tenantId, integrationId)))
    return { items: [] }
  const rows = await db
    .select()
    .from(integrationWebhookEndpoints)
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, tenantId),
        eq(integrationWebhookEndpoints.integrationId, integrationId),
        query.connectionId
          ? eq(integrationWebhookEndpoints.connectionId, query.connectionId)
          : undefined
      )
    )
    .orderBy(desc(integrationWebhookEndpoints.createdAt), desc(integrationWebhookEndpoints.id))
  const now = new Date()
  return { items: rows.map(row => toEndpoint(scope, row, now)) }
}

/**
 * `POST /api/integrations/webhooks/endpoints/:id/rotate`. See the file's note. 404 for an endpoint
 * the organisation does not have, 403 for a caller who may not manage the integration, 409
 * `endpoint_busy` while the vendor is being told something else about it, 409 `vendor_unavailable`
 * when the vendor would not take the new secret (nothing changed).
 */
export async function rotateEndpointSecretAs(
  scope: IntegrationsScope,
  id: string,
  request: Partial<RotateIntegrationWebhookSecretRequest> = {}
): Promise<RotateIntegrationWebhookSecretResponse> {
  const { db, auth, cfg, units } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  requireUuid(id, 'webhook endpoint')
  const [found] = await db
    .select()
    .from(integrationWebhookEndpoints)
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, tenantId),
        eq(integrationWebhookEndpoints.id, id)
      )
    )
  if (!found) throw new NotFoundError('Not found: webhook endpoint')
  // The matrix says who: `update` on this integration (an admin's; a member has `read` only).
  assertCanOn(auth.ability, 'update', integrationInstance(tenantId, found.integrationId))
  const [connection] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.id, found.connectionId)
      )
    )
  if (!connection) throw new NotFoundError('Not found: webhook endpoint')
  const hooks = registeredIntegration(units, found.integrationId)?.definition.webhooks
  const tellsVendor = hooks?.subscribe !== undefined
  const now = new Date()

  const claim = await claimEndpoint(db, found, now)
  if (!claim) {
    throw new ConflictError(
      'The service is being updated right now. Try again in a moment.',
      'endpoint_busy'
    )
  }
  const overlapMinutes = request.overlapMinutes ?? DEFAULT_OVERLAP_MINUTES
  const secret = newStandardWebhookSecret()
  try {
    const aad = webhookSecretAad(found.id)
    const secretEnc = await sealSecret(cfg, secret, { aad })
    // The vendor holds the old secret only if it was ever given one: through `subscribe`, or shown
    // by an earlier rotation. A secret nobody saw has nothing to overlap with.
    const keepsPrevious = overlapMinutes > 0 && (tellsVendor || found.rotatedAt !== null)
    const cutOver = new Date(now.getTime() + overlapMinutes * 60 * 1000)
    const [rotated] = await db
      .update(integrationWebhookEndpoints)
      .set({
        secretEnc,
        secretKid: sealedKeyId(secretEnc),
        previousSecretEnc: keepsPrevious ? found.secretEnc : null,
        previousSecretKid: keepsPrevious ? found.secretKid : null,
        previousSecretValidUntil: keepsPrevious ? cutOver : null,
        rotatedAt: now,
      })
      .where(
        and(
          eq(integrationWebhookEndpoints.tenantId, tenantId),
          eq(integrationWebhookEndpoints.id, found.id),
          eq(integrationWebhookEndpoints.claimedBy, claim)
        )
      )
      .returning()
    if (!rotated) {
      throw new ConflictError(
        'The service is being updated right now. Try again in a moment.',
        'endpoint_busy'
      )
    }
    if (tellsVendor && connection.state !== 'disconnected') {
      const call = found.subscriptionId && hooks?.renew ? 'renew' : 'subscribe'
      const outcome = await callVendor(
        {
          db,
          cfg,
          units,
          actor: actorOfAuth(auth),
          ...(scope.client && { client: scope.client }),
          ...(scope.logger && { logger: scope.logger }),
        },
        rotated,
        connection,
        { actor: actorOfAuth(auth), userId: auth.user.id, actingAs: 'person' },
        call,
        { secret, heldClaim: claim }
      )
      if (!outcome.ok) {
        // Put the old secret back: the vendor still signs with it.
        await db
          .update(integrationWebhookEndpoints)
          .set({
            secretEnc: found.secretEnc,
            secretKid: found.secretKid,
            previousSecretEnc: found.previousSecretEnc,
            previousSecretKid: found.previousSecretKid,
            previousSecretValidUntil: found.previousSecretValidUntil,
            rotatedAt: found.rotatedAt,
          })
          .where(
            and(
              eq(integrationWebhookEndpoints.tenantId, tenantId),
              eq(integrationWebhookEndpoints.id, found.id),
              eq(integrationWebhookEndpoints.secretEnc, secretEnc)
            )
          )
        throw new ConflictError(
          'The service did not accept the new secret, so nothing changed. Try again in a moment.',
          'vendor_unavailable'
        )
      }
    }
    const [after] = await db
      .select()
      .from(integrationWebhookEndpoints)
      .where(
        and(
          eq(integrationWebhookEndpoints.tenantId, tenantId),
          eq(integrationWebhookEndpoints.id, found.id)
        )
      )
    const row = after ?? rotated
    const data: IntegrationWebhookSecretRotated = {
      endpointId: row.id,
      integrationId: row.integrationId,
      connectionId: row.connectionId,
      previousSecretValidUntil: row.previousSecretValidUntil,
    }
    await recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: 'integration.webhook_secret_rotated',
        subjectType: 'Integration',
        subjectId: row.integrationId,
        metadata: data as unknown as Record<string, unknown>,
      },
      auth.actor
    )
    return { endpoint: toEndpoint(scope, row, now), secret: tellsVendor ? null : secret }
  } finally {
    await releaseEndpoint(db, found, claim)
  }
}
