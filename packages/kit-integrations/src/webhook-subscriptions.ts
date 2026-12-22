/**
 * An endpoint's life with the vendor: made when a connection connects, subscribed, renewed before
 * it lapses, ended when the connection goes. The receiving side is `webhooks-receive.ts`; the
 * admin's list and rotation are `webhook-endpoints.ts`.
 *
 * - **Made on connect** (`endpoint` mode): `ensureEndpoint` gives the connection one endpoint, an
 *   unguessable id (the URL's last segment) and a fresh secret, sealed to the row. A reconnect
 *   finds it again; the unique index on the connection makes two impossible.
 * - **Subscribed after the connection exists**, deferred behind the connect's answer: the
 *   integration's `subscribe` is given the connection's client, the endpoint's URL and its secret,
 *   and what it answers (the vendor's subscription id and expiry) is stored. **A failed subscribe
 *   never undoes the connection**: it is `degraded` with words a person can act on, and Test (or the
 *   hourly task) subscribes again.
 * - **Renewed ahead of its expiry** by the hourly task (`renewDueSubscriptions`): when the time left
 *   is under the larger of a quarter of the subscription's lifetime and 24 hours. A failed renewal
 *   is `degraded` the same way; data that the integration also syncs arrives late, not never.
 * - **Single-flight per endpoint**: subscribe, renew and a rotation's re-subscribe each take a
 *   claim on the endpoint row (`claimed_by`, `claim_expires_at`: one conditional update, so of two
 *   callers exactly one wins, and a holder that died stops blocking). Never a `Map`.
 * - **Ended best effort** (`unsubscribeAtVendor`, called first by `revokeAtVendor`, while the
 *   credential still exists): under the revocation timeout, a failure logged and never blocking.
 *
 * The endpoint's secret is never shown for an integration that declares `subscribe`: the vendor gets
 * it through `subscribe` and `renew` (`secret`). See `webhook-endpoints.ts` for the one case a
 * person is shown it, once.
 *
 * A vendor's failure is never logged or stored as the vendor said it: a name and a code only.
 */
import { integrationWebhookEndpointPath } from '@rocketflare/kit-contracts/integrations'
import {
  openSecret,
  sealedKeyId,
  sealSecret,
} from '@rocketflare/kit-core/identity/providers/internal/keyring'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm'
import { installationBaseUrl } from './base-url'
import { type ActingParty, createIntegrationClient } from './client/client'
import type { ClientEnv, ConnectionStateChange } from './client/env'
import { REVOKE_TIMEOUT_MS } from './client/oauth'
import type { IntegrationsConfig } from './config'
import { toConnection } from './connection-view'
import type { ConnectionRow } from './connections'
import type { IntegrationWebhooks } from './define'
import {
  type HealthEnv,
  isWebhookProblem,
  moveToState,
  WEBHOOK_RENEW_FAILED_CODE,
  WEBHOOK_SUBSCRIBE_FAILED_CODE,
} from './health'
import { webhookSecretAad } from './internal/credentials'
import type { IntegrationsDatabase } from './internal/database'
import {
  type IntegrationUnit,
  integrationTitle,
  type RegisteredIntegration,
  registeredIntegration,
} from './registry'
import {
  type IntegrationWebhookEndpointRow,
  integrationConnections,
  integrationInstallations,
  integrationWebhookEndpoints,
} from './schema'
import { newStandardWebhookSecret } from './standard-webhooks'

/** How long one holder's claim on an endpoint lasts if it never lets go. */
export const ENDPOINT_CLAIM_MS = 2 * 60 * 1000
/** Renew when this much, at least, is left of a subscription's life: the larger of this and a quarter. */
export const RENEW_MARGIN_MS = 24 * 60 * 60 * 1000

/** What these functions read: the database, config, units, the client's seams and who the work is recorded as. */
export interface SubscriptionEnv {
  readonly db: IntegrationsDatabase
  readonly cfg: IntegrationsConfig
  readonly units: readonly IntegrationUnit[]
  /** The request's person or the schedule's system actor, as the record shows it. */
  readonly actor: Actor
  readonly client?: Partial<ClientEnv>
  readonly logger?: Pick<Logger, 'warn'>
  /** Tells whoever can act when a state moves; the hourly task passes the notifier, a request none. */
  readonly onStateChange?: (change: ConnectionStateChange) => void | Promise<void>
  readonly now?: () => Date
}

const nowOf = (env: Pick<SubscriptionEnv, 'now'>) => (env.now ?? (() => new Date()))()

/** The words a person reads when the vendor is not sending updates. */
export function webhookProblemWords(title: string, code: string): string {
  return code === WEBHOOK_RENEW_FAILED_CODE
    ? `${title} may stop sending updates soon. Test the connection to try again.`
    : `${title} is not sending updates yet. Test the connection to try again.`
}

/** The endpoint-mode slot of an integration, with the one registered; null for anything else. */
function endpointHooks(
  units: readonly IntegrationUnit[],
  integrationId: string
): { registered: RegisteredIntegration; hooks: IntegrationWebhooks } | null {
  const registered = registeredIntegration(units, integrationId)
  const hooks = registered?.definition.webhooks
  if (!registered || !hooks || hooks.mode !== 'endpoint') return null
  return { registered, hooks }
}

/** The endpoint's public URL: what the vendor is given. */
export function endpointUrl(cfg: Pick<IntegrationsConfig, 'APP_URL'>, endpointId: string): string {
  return new URL(integrationWebhookEndpointPath(endpointId), cfg.APP_URL).toString()
}

/** The connection's endpoint of its organisation, or null. */
export async function endpointOf(
  db: IntegrationsDatabase,
  row: Pick<ConnectionRow, 'tenantId' | 'id'>
): Promise<IntegrationWebhookEndpointRow | null> {
  const [endpoint] = await db
    .select()
    .from(integrationWebhookEndpoints)
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, row.tenantId),
        eq(integrationWebhookEndpoints.connectionId, row.id)
      )
    )
    .limit(1)
  return endpoint ?? null
}

/**
 * The connection's endpoint, made if it has none: an unguessable id (a v4 uuid, 122 random bits),
 * and a fresh secret sealed to the row. Null for an integration that declares no `endpoint`-mode
 * `webhooks`. Safe to call again: the unique index makes a concurrent second call find the first.
 */
export async function ensureEndpoint(
  env: Pick<SubscriptionEnv, 'db' | 'cfg' | 'units'>,
  row: ConnectionRow
): Promise<IntegrationWebhookEndpointRow | null> {
  if (!endpointHooks(env.units, row.integrationId)) return null
  const existing = await endpointOf(env.db, row)
  if (existing) return existing
  const id = crypto.randomUUID()
  const aad = webhookSecretAad(id)
  const secretEnc = await sealSecret(env.cfg, newStandardWebhookSecret(), { aad })
  await env.db
    .insert(integrationWebhookEndpoints)
    .values({
      id,
      tenantId: row.tenantId,
      integrationId: row.integrationId,
      connectionId: row.id,
      secretEnc,
      secretKid: sealedKeyId(secretEnc),
    })
    .onConflictDoNothing()
  return endpointOf(env.db, row)
}

/** Take the claim on an endpoint: its holder's token, or null when a live claim holds it. */
export async function claimEndpoint(
  db: IntegrationsDatabase,
  endpoint: Pick<IntegrationWebhookEndpointRow, 'tenantId' | 'id'>,
  now: Date
): Promise<string | null> {
  const claimedBy = crypto.randomUUID()
  const taken = await db
    .update(integrationWebhookEndpoints)
    .set({ claimedBy, claimExpiresAt: new Date(now.getTime() + ENDPOINT_CLAIM_MS) })
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, endpoint.tenantId),
        eq(integrationWebhookEndpoints.id, endpoint.id),
        or(
          isNull(integrationWebhookEndpoints.claimExpiresAt),
          lt(integrationWebhookEndpoints.claimExpiresAt, now)
        )
      )
    )
    .returning({ id: integrationWebhookEndpoints.id })
  return taken.length > 0 ? claimedBy : null
}

/** Let go of a claim; one someone else took over after it lapsed is left alone. */
export async function releaseEndpoint(
  db: IntegrationsDatabase,
  endpoint: Pick<IntegrationWebhookEndpointRow, 'tenantId' | 'id'>,
  claimedBy: string
): Promise<void> {
  await db
    .update(integrationWebhookEndpoints)
    .set({ claimedBy: null, claimExpiresAt: null })
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, endpoint.tenantId),
        eq(integrationWebhookEndpoints.id, endpoint.id),
        eq(integrationWebhookEndpoints.claimedBy, claimedBy)
      )
    )
}

/** Open an endpoint's current secret. */
export async function openEndpointSecret(
  cfg: IntegrationsConfig,
  endpoint: Pick<IntegrationWebhookEndpointRow, 'id' | 'secretEnc'>
): Promise<string> {
  return openSecret(cfg, endpoint.secretEnc, { aad: webhookSecretAad(endpoint.id) })
}

/** The scheduled actor's party for a registered integration: its unit, never a person. */
export function scheduledParty(actor: Actor, registered: RegisteredIntegration): ActingParty {
  return { actor, userId: null, actingAs: `system:${registered.unit}` }
}

async function clientFor(
  env: SubscriptionEnv,
  registered: RegisteredIntegration,
  row: ConnectionRow,
  acting: ActingParty
) {
  const clientEnv: ClientEnv = {
    ...env.client,
    db: env.db,
    cfg: env.cfg,
    units: env.units,
    ...(env.onStateChange && { onStateChange: env.onStateChange }),
  }
  return createIntegrationClient(clientEnv, {
    registered,
    row,
    acting,
    baseUrl: await installationBaseUrl(env.db, row),
  })
}

/** What a vendor call answered: its subscription, or that it did not work (never why, in words). */
export type SubscribeOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'busy' | 'failed' }

/**
 * Call the integration's `subscribe` or `renew` for `endpoint` under its claim, and store the
 * subscription id and expiry. `secret` overrides the stored one (a rotation hands the new one over
 * before it is stored). Never throws for a vendor's failure.
 */
export async function callVendor(
  env: SubscriptionEnv,
  endpoint: IntegrationWebhookEndpointRow,
  row: ConnectionRow,
  acting: ActingParty,
  call: 'subscribe' | 'renew',
  options: { readonly secret?: string; readonly heldClaim?: string } = {}
): Promise<SubscribeOutcome> {
  const found = endpointHooks(env.units, row.integrationId)
  const run = call === 'renew' ? found?.hooks.renew : found?.hooks.subscribe
  if (!found || !run) return { ok: false, reason: 'failed' }
  const now = nowOf(env)
  const claim = options.heldClaim ?? (await claimEndpoint(env.db, endpoint, now))
  if (!claim) return { ok: false, reason: 'busy' }
  try {
    // Read again under the claim: another caller may have finished while we waited.
    const [fresh] = await env.db
      .select()
      .from(integrationWebhookEndpoints)
      .where(
        and(
          eq(integrationWebhookEndpoints.tenantId, endpoint.tenantId),
          eq(integrationWebhookEndpoints.id, endpoint.id)
        )
      )
    if (!fresh) return { ok: false, reason: 'failed' }
    const secret = options.secret ?? (await openEndpointSecret(env.cfg, fresh))
    const client = await clientFor(env, found.registered, row, acting)
    const context = {
      client,
      connection: toConnection(row),
      url: endpointUrl(env.cfg, endpoint.id),
      secret,
    }
    const answered =
      call === 'renew' && found.hooks.renew
        ? await found.hooks.renew({ ...context, subscriptionId: fresh.subscriptionId ?? '' })
        : await (found.hooks.subscribe as NonNullable<typeof found.hooks.subscribe>)(context)
    if (
      !answered ||
      typeof answered.subscriptionId !== 'string' ||
      answered.subscriptionId === ''
    ) {
      throw new Error('no subscription id')
    }
    await env.db
      .update(integrationWebhookEndpoints)
      .set({
        subscriptionId: answered.subscriptionId,
        subscriptionExpiresAt: answered.expiresAt ?? null,
        subscriptionStartedAt: nowOf(env),
      })
      .where(
        and(
          eq(integrationWebhookEndpoints.tenantId, endpoint.tenantId),
          eq(integrationWebhookEndpoints.id, endpoint.id)
        )
      )
    // A fresh subscription in place of one the vendor may still hold: end the old one.
    if (
      call === 'subscribe' &&
      fresh.subscriptionId &&
      fresh.subscriptionId !== answered.subscriptionId &&
      found.hooks.unsubscribe
    ) {
      await found.hooks
        .unsubscribe({ client, subscriptionId: fresh.subscriptionId })
        .catch(() => undefined)
    }
    return { ok: true }
  } catch (error) {
    env.logger?.warn(
      {
        tenantId: endpoint.tenantId,
        connectionId: row.id,
        integrationId: row.integrationId,
        call,
        name: (error as Error | undefined)?.name,
        code: (error as { code?: string } | undefined)?.code,
      },
      'integrations: the vendor did not take the webhook subscription; the connection stands'
    )
    return { ok: false, reason: 'failed' }
  } finally {
    if (!options.heldClaim) await releaseEndpoint(env.db, endpoint, claim)
  }
}

const healthEnv = (env: SubscriptionEnv): HealthEnv => ({
  db: env.db,
  units: env.units,
  actor: env.actor,
  ...(env.onStateChange && { onStateChange: env.onStateChange }),
  ...(env.now && { now: env.now }),
})

async function freshRow(
  db: IntegrationsDatabase,
  row: ConnectionRow
): Promise<ConnectionRow | null> {
  const [fresh] = await db
    .select()
    .from(integrationConnections)
    .where(
      and(eq(integrationConnections.tenantId, row.tenantId), eq(integrationConnections.id, row.id))
    )
  return fresh ?? null
}

/**
 * The vendor is not sending updates: a healthy connection becomes `degraded` with the words, and
 * keeps being connected. A connection already worse is left as it is; one `degraded` for another
 * reason takes the words too.
 */
export async function flagWebhookProblem(
  env: SubscriptionEnv,
  row: ConnectionRow,
  code: typeof WEBHOOK_SUBSCRIBE_FAILED_CODE | typeof WEBHOOK_RENEW_FAILED_CODE
): Promise<void> {
  const current = await freshRow(env.db, row)
  if (!current) return
  const problem = {
    code,
    message: webhookProblemWords(integrationTitle(env.units, row.integrationId), code),
  }
  if (current.state === 'healthy') {
    await moveToState(healthEnv(env), current, 'degraded', 'webhook', problem)
  } else if (current.state === 'degraded' && current.lastProblem?.code !== code) {
    await env.db
      .update(integrationConnections)
      .set({ lastProblem: { ...problem, at: nowOf(env) } })
      .where(
        and(
          eq(integrationConnections.tenantId, row.tenantId),
          eq(integrationConnections.id, row.id),
          eq(integrationConnections.state, 'degraded')
        )
      )
  }
}

/** The subscription works again: clear a problem it caused, and only that. */
export async function clearWebhookProblem(env: SubscriptionEnv, row: ConnectionRow): Promise<void> {
  const current = await freshRow(env.db, row)
  if (current?.state === 'degraded' && isWebhookProblem(current.lastProblem?.code)) {
    await moveToState(healthEnv(env), current, 'healthy', 'webhook')
  }
}

/** Whether a subscription is due for renewal: under the larger of a quarter of its life and 24 hours left. */
export function renewalDue(
  endpoint: Pick<IntegrationWebhookEndpointRow, 'subscriptionExpiresAt' | 'subscriptionStartedAt'>,
  now: Date
): boolean {
  const expires = endpoint.subscriptionExpiresAt
  if (!expires) return false
  const life = endpoint.subscriptionStartedAt
    ? expires.getTime() - endpoint.subscriptionStartedAt.getTime()
    : 0
  const margin = Math.max(life / 4, RENEW_MARGIN_MS)
  return expires.getTime() - now.getTime() <= margin
}

/** What a reconcile did. `skipped`: nothing to do, or the connection is not in a state to ask the vendor. */
export type ReconcileResult = 'ok' | 'failed' | 'busy' | 'skipped'

/**
 * Bring one connection's subscription up to date: subscribe if it has none (a first attempt that
 * failed), else renew when `due` says so (or when `force` retries a failed renewal). An expired
 * subscription is subscribed afresh: the vendor has dropped it. Records the outcome on the
 * connection. `subscribe` absent: nothing to do.
 */
export async function reconcileSubscription(
  env: SubscriptionEnv,
  row: ConnectionRow,
  acting: ActingParty,
  options: { readonly force?: boolean } = {}
): Promise<ReconcileResult> {
  const found = endpointHooks(env.units, row.integrationId)
  if (!found?.hooks.subscribe) return 'skipped'
  if (row.state === 'disconnected') return 'skipped'
  const endpoint = await ensureEndpoint(env, row)
  if (!endpoint) return 'skipped'
  const now = nowOf(env)
  const expired = endpoint.subscriptionExpiresAt !== null && endpoint.subscriptionExpiresAt <= now
  let call: 'subscribe' | 'renew'
  let failure: typeof WEBHOOK_SUBSCRIBE_FAILED_CODE | typeof WEBHOOK_RENEW_FAILED_CODE
  if (!endpoint.subscriptionId || expired) {
    call = 'subscribe'
    failure = endpoint.subscriptionId ? WEBHOOK_RENEW_FAILED_CODE : WEBHOOK_SUBSCRIBE_FAILED_CODE
  } else if (renewalDue(endpoint, now) || options.force) {
    call = found.hooks.renew ? 'renew' : 'subscribe'
    failure = WEBHOOK_RENEW_FAILED_CODE
  } else {
    return 'skipped'
  }
  const outcome = await callVendor(env, endpoint, row, acting, call)
  if (outcome.ok) {
    await clearWebhookProblem(env, row)
    return 'ok'
  }
  if (outcome.reason === 'busy') return 'busy'
  await flagWebhookProblem(env, row, failure)
  return 'failed'
}

/** What the hourly task did for one organisation. */
export interface RenewalReport {
  readonly checked: number
  readonly renewed: number
  readonly failed: number
}

/**
 * The hourly task's part for one organisation: every endpoint-mode connection that is not
 * `disconnected` or in a state the vendor refused (`needs_reconnect`, `error`), whose installation
 * is on, is brought up to date: a missing subscription retried, a lapsing one renewed. It runs as
 * the integration's unit, never a person, and every endpoint is scoped by `tenantId`.
 */
export async function renewDueSubscriptions(
  env: SubscriptionEnv,
  tenantId: string
): Promise<RenewalReport> {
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
    .innerJoin(
      integrationWebhookEndpoints,
      and(
        eq(integrationWebhookEndpoints.connectionId, integrationConnections.id),
        eq(integrationWebhookEndpoints.tenantId, integrationConnections.tenantId)
      )
    )
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationInstallations.enabled, true),
        inArray(integrationConnections.state, ['healthy', 'degraded']),
        or(
          isNull(integrationWebhookEndpoints.subscriptionId),
          isNotNull(integrationWebhookEndpoints.subscriptionExpiresAt)
        )
      )
    )
  let checked = 0
  let renewed = 0
  let failed = 0
  for (const { connection } of rows) {
    const found = endpointHooks(env.units, connection.integrationId)
    if (!found?.hooks.subscribe) continue
    checked++
    const result = await reconcileSubscription(
      env,
      connection,
      scheduledParty(env.actor, found.registered)
    )
    if (result === 'ok') renewed++
    else if (result === 'failed') failed++
  }
  return { checked, renewed, failed }
}

/**
 * End the connection's subscription at the vendor, before its credential is revoked or deleted
 * (the vendor call needs it). **Best effort and never blocking**: under the revocation timeout, a
 * failure logged by name and code only. The subscription is forgotten here either way: the
 * connection is going, and a retry has no credential to use. The endpoint row stays on a
 * disconnect (its deliveries are history); a removal cascades it away.
 */
export async function unsubscribeAtVendor(
  env: SubscriptionEnv,
  row: ConnectionRow,
  acting: ActingParty
): Promise<void> {
  const found = endpointHooks(env.units, row.integrationId)
  if (!found) return
  let endpoint: IntegrationWebhookEndpointRow | null = null
  try {
    endpoint = await endpointOf(env.db, row)
    if (!endpoint?.subscriptionId) return
    const { unsubscribe } = found.hooks
    if (unsubscribe) {
      const client = await clientFor(env, found.registered, row, acting)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), REVOKE_TIMEOUT_MS)
      })
      try {
        await Promise.race([
          unsubscribe({ client, subscriptionId: endpoint.subscriptionId }),
          timeout,
        ])
      } finally {
        clearTimeout(timer)
      }
    }
  } catch (error) {
    env.logger?.warn(
      {
        tenantId: row.tenantId,
        connectionId: row.id,
        integrationId: row.integrationId,
        name: (error as Error | undefined)?.name,
        code: (error as { code?: string } | undefined)?.code,
      },
      'integrations: could not end a webhook subscription at the vendor; disconnecting anyway'
    )
  }
  try {
    if (endpoint?.subscriptionId) {
      await env.db
        .update(integrationWebhookEndpoints)
        .set({ subscriptionId: null, subscriptionExpiresAt: null, subscriptionStartedAt: null })
        .where(
          and(
            eq(integrationWebhookEndpoints.tenantId, row.tenantId),
            eq(integrationWebhookEndpoints.id, endpoint.id)
          )
        )
    }
  } catch {
    // Forgetting it is housekeeping: the disconnect goes on.
  }
}
