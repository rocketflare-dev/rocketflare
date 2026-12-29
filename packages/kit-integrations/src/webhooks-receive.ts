/**
 * Receiving a vendor's webhook delivery: the service behind the public routes
 * `POST /api/hooks/integrations/e/:endpointId` (`endpoint` mode, one URL per connection) and
 * `POST /api/hooks/integrations/a/:integrationId` (`app` mode, one URL per integration). There is
 * no session: the signature is the authentication, and every check lives here, not in the route.
 *
 * The order of work, each step before the next:
 *
 *   1. **Rate limit**, per client IP across every target, then per endpoint (or integration) and
 *      client IP: 429.
 *   2. **The raw body**, read with a cap (`INTEGRATION_WEBHOOK_MAX_BODY_BYTES`): 413 over it.
 *   3. **Who may have signed it**: an endpoint's own secret (and the one before it while a rotation
 *      overlaps, `previous_secret_valid_until`), or in `app` mode the operator's app secret, named by
 *      `appSecretKey` and read from config (a secret, never a toml).
 *   4. **The handshake**, when declared: a vendor's URL validation is answered here and stops.
 *   5. **Verify**: Standard Webhooks with its timestamp tolerance, or the declaration's own `verify`.
 *   6. In `app` mode, `resolveInstallation(payload)` names the vendor's account and ONE cross-tenant
 *      read (`./webhook-routing.ts`) turns it into the organisation's id; from here on every read
 *      is scoped by that id. Then the organisation must have the flag, the declaring unit must be on
 *      there, the installation enabled (and an endpoint's connection not disconnected).
 *   7. **The delivery id**: the declared `deliveryId`, else Standard Webhooks' `webhook-id`, else
 *      the SHA-256 of the body.
 *   8. **The inbox row**, deduplicated by its unique index: a retry is answered 200 and does nothing.
 *   9. **202**, once `integrations.inbox` is enqueued with ids only. Should the enqueue fail, the
 *      row is deleted again and the error answered, so the vendor's retry starts afresh.
 *
 * **Every miss is the same 404** (`webhookMiss`): an unknown endpoint or integration, an integration
 * with no such mode, an app secret not configured, a secret that does not open, a bad or stale
 * signature, an unknown account, the flag off, the unit off, a disabled installation. An unknown
 * target still computes an HMAC over the body, so its timing is close to a bad signature's. A
 * tenant's own state is read only after the signature holds. Logs carry ids and a reason, never
 * the secret, the signature or the body.
 */
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import {
  INTEGRATION_ID_PATTERN,
  type IntegrationWebhookMode,
  integrationWebhookEndpointIdSchema,
} from '@rocketflare/kit-contracts/integrations'
import { tenantDatabase } from '@rocketflare/kit-core/db/client'
import {
  availableInEnvironment,
  tenantFeatures,
} from '@rocketflare/kit-core/features/internal/features'
import { ApiError, BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import {
  enforceRateLimit,
  RATE_LIMITS_PER_MINUTE,
} from '@rocketflare/kit-core/http/middleware/rate-limit'
import { openSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { enqueueJob } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { isUnitOff } from '@rocketflare/kit-core/org/internal/domain-switch'
import type { HostSlice } from '@rocketflare/kit-core/platform/host'
import type { RateLimiter, ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import { and, eq } from 'drizzle-orm'
import type { IntegrationsConfig } from './config'
import { INTEGRATIONS_FEATURE } from './connections'
import type {
  IntegrationWebhookHandshakeAnswer,
  IntegrationWebhookRequest,
  IntegrationWebhooks,
} from './define'
import { webhookSecretAad } from './internal/credentials'
import type { IntegrationsDatabase } from './internal/database'
import { type IntegrationUnit, type RegisteredIntegration, registeredIntegration } from './registry'
import {
  integrationConnections,
  integrationInbox,
  integrationInstallations,
  integrationWebhookEndpoints,
} from './schema'
import { verifyStandardWebhook, webhookHeaders } from './standard-webhooks'
import { accountOwner, endpointOwner } from './webhook-routing'

/** The largest delivery accepted: vendors' notifications are small, and the body is stored for Replay. */
export const INTEGRATION_WEBHOOK_MAX_BODY_BYTES = 256 * 1024

/**
 * Deliveries one client IP may send to one endpoint (or one app-mode integration) a minute. A vendor
 * sends from a pool of addresses, so this bounds what one address can make the route verify, not
 * what the vendor may send in all.
 */
export const INTEGRATION_WEBHOOK_RATE_LIMIT = {
  max: RATE_LIMITS_PER_MINUTE.high,
  windowSeconds: 60,
} as const

/**
 * Deliveries one client IP may send a minute whatever the target: the bucket every delivery counts
 * against before an id is looked up, so ids that resolve to nothing cannot each open a fresh
 * bucket. Generous, because a vendor's address delivers to every organisation's endpoints.
 */
const INTEGRATION_WEBHOOK_IP_RATE_LIMIT = {
  max: RATE_LIMITS_PER_MINUTE.flood,
  windowSeconds: 60,
} as const

/** The largest answer a handshake may give: a token echoed, a challenge, an HMAC. */
export const INTEGRATION_WEBHOOK_HANDSHAKE_MAX_BYTES = 4096

/** A delivery id longer than this is stored as its SHA-256. */
const DELIVERY_ID_MAX = 200

/** Which route a delivery came to, and the id in its path. */
export interface WebhookTarget {
  readonly mode: IntegrationWebhookMode
  readonly id: string
}

export interface ReceiveWebhookEnv {
  readonly db: IntegrationsDatabase
  readonly cfg: IntegrationsConfig
  /** `hostOf(c)`: the units (whose integrations are read) and the contracts (the flag's registry). */
  readonly host: HostSlice<'features'>
  /** The platform's limiter; null where there is none (nothing is limited). */
  readonly limiter: RateLimiter | null
  /** The request's producer; none is refused when the delivery is enqueued. */
  readonly jobs: ValidatedJobs | null
  readonly logger: Pick<Logger, 'info' | 'warn'>
  readonly now?: () => Date
}

/** The request's parts the service reads: the vendor's request, and the client IP. */
export interface WebhookDelivery {
  readonly request: Request
  readonly ip: string
}

/** What the route answers: a handshake's own answer, or 202/200 with no body. */
export interface WebhookAnswer {
  readonly status: number
  readonly contentType: IntegrationWebhookHandshakeAnswer['contentType'] | null
  readonly body: string | null
}

/** The one answer to every miss, whatever missed: same status, same body. */
export function webhookMiss(): NotFoundError {
  return new NotFoundError('Not found', ERROR_CODES.notFound)
}

/** A well-formed `whsec_` secret nobody holds: what an unknown target is verified against. */
const NOBODY = `whsec_${btoa('webhook-receiver-nobody-key-000')}`

/** What a resolved target gives the verifier and the rest of the pipeline. */
interface Resolved {
  readonly entry: RegisteredIntegration
  readonly hooks: IntegrationWebhooks
  readonly secrets: readonly string[]
  /** Known for an endpoint before verifying; for `app` mode only after `resolveInstallation`. */
  readonly endpoint: {
    readonly tenantId: string
    readonly id: string
    readonly connectionId: string
    readonly connectionState: string
    readonly installationEnabled: boolean
  } | null
}

/**
 * Receive one delivery. Throws `webhookMiss()` for every miss, 429 over the rate limit, 413 over the
 * cap, 400 for a verified body that is not JSON; answers the handshake's answer, 202 for a new
 * delivery, 200 for one already received.
 */
export async function receiveWebhook(
  env: ReceiveWebhookEnv,
  target: WebhookTarget,
  delivery: WebhookDelivery
): Promise<WebhookAnswer> {
  const now = env.now?.() ?? new Date()
  const known = wellFormed(target)

  // 1. Rate limit: per IP across every target first, so ids that resolve to nothing share one
  // bound; then per target and IP. A malformed id shares one bucket, so it cannot grow the keys.
  await enforceRateLimit(
    env.limiter,
    `rl:hooks:integrations:ip:${delivery.ip}`,
    INTEGRATION_WEBHOOK_IP_RATE_LIMIT
  )
  await enforceRateLimit(
    env.limiter,
    `rl:hooks:integrations:${target.mode}:${known ? target.id : '-'}:${delivery.ip}`,
    INTEGRATION_WEBHOOK_RATE_LIMIT
  )

  // 2. The raw body, capped: the bytes the signature covers.
  const rawBody = await readCappedBody(delivery.request, INTEGRATION_WEBHOOK_MAX_BODY_BYTES)
  const request: IntegrationWebhookRequest = {
    method: delivery.request.method,
    url: new URL(delivery.request.url),
    headers: delivery.request.headers,
  }

  // 3. Who may have signed it.
  const resolved = known ? await resolveTarget(env, target, now) : null
  if (!resolved) return missAfterWork(env, target, request, rawBody, 'unknown target')
  const { entry, hooks, secrets } = resolved

  // 4. The handshake answers by itself. An endpoint's organisation must admit it first.
  if (hooks.handshake) {
    const answer = await hooks.handshake(request, rawBody, secrets)
    if (answer) {
      if (
        resolved.endpoint &&
        !(await admitted(env, entry, resolved.endpoint.tenantId, resolved))
      ) {
        return miss(env, target, 'handshake refused: not admitted')
      }
      return handshakeAnswer(answer)
    }
  }

  // 5. Verify, before anything about an organisation's own state is read.
  const verdict = await verify(hooks, request, rawBody, secrets, now)
  if (!verdict.ok) return miss(env, target, `signature refused: ${verdict.reason}`)

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    throw new BadRequestError('The body is not JSON', 'invalid_body')
  }

  // 6. The organisation: the endpoint's, or the one bound to the account the payload names.
  let tenantId: string
  if (resolved.endpoint) {
    tenantId = resolved.endpoint.tenantId
  } else {
    const account = hooks.resolveInstallation?.(payload) ?? null
    const owner = account ? await accountOwner(env.db, entry.definition.id, account) : null
    if (!owner) return miss(env, target, 'unknown account')
    tenantId = owner
  }
  if (!(await admitted(env, entry, tenantId, resolved))) return miss(env, target, 'not admitted')

  // The organisation is known and has admitted the delivery: what follows is written as it.
  const db = tenantDatabase(env.db, tenantId)

  // 7. The delivery id.
  const deliveryId = await deliveryIdOf(hooks, request, payload, rawBody)

  // 8. The inbox row; a retry of a delivery hits the unique index and is the same row.
  const [row] = await db
    .insert(integrationInbox)
    .values({
      tenantId,
      integrationId: entry.definition.id,
      endpointId: resolved.endpoint?.id ?? null,
      connectionId: resolved.endpoint?.connectionId ?? null,
      deliveryId,
      payload,
    })
    .onConflictDoNothing()
    .returning({ id: integrationInbox.id })
  if (!row) {
    env.logger.info(
      { mode: target.mode, target: target.id, tenantId },
      'integrations webhook: a delivery already received, ignored'
    )
    return { status: 200, contentType: null, body: null }
  }

  // 9. Enqueue (ids only) after the row is written; answer 202.
  try {
    await enqueueJob(env.jobs, {
      type: 'integrations.inbox',
      payload: { tenantId, inboxId: row.id },
    })
  } catch (err) {
    await db
      .delete(integrationInbox)
      .where(and(eq(integrationInbox.tenantId, tenantId), eq(integrationInbox.id, row.id)))
    throw err
  }
  env.logger.info(
    { mode: target.mode, target: target.id, tenantId, inboxId: row.id },
    'integrations webhook: delivery received'
  )
  return { status: 202, contentType: null, body: null }
}

/** Whether the path's id could name anything: a uuid, or an integration id. */
function wellFormed(target: WebhookTarget): boolean {
  return target.mode === 'endpoint'
    ? integrationWebhookEndpointIdSchema.safeParse(target.id).success
    : INTEGRATION_ID_PATTERN.test(target.id)
}

/** The integration, its slot and the secrets that may have signed; null for anything unknown. */
async function resolveTarget(
  env: ReceiveWebhookEnv,
  target: WebhookTarget,
  now: Date
): Promise<Resolved | null> {
  const units = env.host.units as readonly IntegrationUnit[]
  if (target.mode === 'app') {
    const entry = registeredIntegration(units, target.id)
    const hooks = entry?.definition.webhooks
    if (!entry || hooks?.mode !== 'app' || !hooks.appSecretKey) return null
    const secret = (env.cfg as unknown as Record<string, unknown>)[hooks.appSecretKey]
    if (typeof secret !== 'string' || secret === '') return null
    return { entry, hooks, secrets: [secret], endpoint: null }
  }

  const owner = await endpointOwner(env.db, target.id)
  if (!owner) return null
  // Everything else about the endpoint is read under the organisation it belongs to.
  const [row] = await env.db
    .select({
      id: integrationWebhookEndpoints.id,
      tenantId: integrationWebhookEndpoints.tenantId,
      integrationId: integrationWebhookEndpoints.integrationId,
      connectionId: integrationWebhookEndpoints.connectionId,
      secretEnc: integrationWebhookEndpoints.secretEnc,
      previousSecretEnc: integrationWebhookEndpoints.previousSecretEnc,
      previousSecretValidUntil: integrationWebhookEndpoints.previousSecretValidUntil,
      connectionState: integrationConnections.state,
      installationEnabled: integrationInstallations.enabled,
    })
    .from(integrationWebhookEndpoints)
    .innerJoin(
      integrationConnections,
      and(
        eq(integrationConnections.tenantId, integrationWebhookEndpoints.tenantId),
        eq(integrationConnections.id, integrationWebhookEndpoints.connectionId)
      )
    )
    .innerJoin(
      integrationInstallations,
      and(
        eq(integrationInstallations.tenantId, integrationConnections.tenantId),
        eq(integrationInstallations.id, integrationConnections.installationId)
      )
    )
    .where(
      and(
        eq(integrationWebhookEndpoints.tenantId, owner),
        eq(integrationWebhookEndpoints.id, target.id)
      )
    )
    .limit(1)
  if (!row) return null
  const entry = registeredIntegration(units, row.integrationId)
  const hooks = entry?.definition.webhooks
  if (!entry || hooks?.mode !== 'endpoint') return null

  const aad = webhookSecretAad(row.id)
  const secrets: string[] = []
  try {
    secrets.push(await openSecret(env.cfg, row.secretEnc, { aad }))
    // The secret before a rotation verifies until its cut-over, never after.
    if (
      row.previousSecretEnc &&
      row.previousSecretValidUntil &&
      row.previousSecretValidUntil > now
    ) {
      secrets.push(await openSecret(env.cfg, row.previousSecretEnc, { aad }))
    }
  } catch {
    env.logger.warn(
      { endpointId: row.id, tenantId: row.tenantId },
      'integrations webhook: an endpoint secret does not open with the current keys'
    )
    return null
  }
  return {
    entry,
    hooks,
    secrets,
    endpoint: {
      tenantId: row.tenantId,
      id: row.id,
      connectionId: row.connectionId,
      connectionState: row.connectionState,
      installationEnabled: row.installationEnabled,
    },
  }
}

/** Standard Webhooks against each secret, or the declaration's own check. */
async function verify(
  hooks: IntegrationWebhooks,
  request: IntegrationWebhookRequest,
  rawBody: string,
  secrets: readonly string[],
  now: Date
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (hooks.verify) {
    try {
      return await hooks.verify(request, rawBody, secrets)
    } catch {
      return { ok: false, reason: 'the verifier threw' }
    }
  }
  const headers = webhookHeaders(name => request.headers.get(name) ?? undefined)
  if (!headers) return { ok: false, reason: 'no webhook-* headers' }
  for (const secret of secrets) {
    if (await verifyStandardWebhook(secret, headers, rawBody, now)) return { ok: true }
  }
  return { ok: false, reason: 'no secret verifies it, or its timestamp is stale' }
}

/**
 * Whether the organisation takes the delivery: the flag, the declaring unit on there, the
 * installation enabled, and an endpoint's connection not disconnected.
 */
async function admitted(
  env: ReceiveWebhookEnv,
  entry: RegisteredIntegration,
  tenantId: string,
  resolved: Resolved
): Promise<boolean> {
  const features = await tenantFeatures(env.db, env.cfg, env.host, tenantId)
  if (!features.includes(INTEGRATIONS_FEATURE)) return false
  if (await isUnitOff(env.db, tenantId, entry.unit)) return false
  if (resolved.endpoint) {
    return (
      resolved.endpoint.installationEnabled && resolved.endpoint.connectionState !== 'disconnected'
    )
  }
  const [installation] = await env.db
    .select({ enabled: integrationInstallations.enabled })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, entry.definition.id)
      )
    )
    .limit(1)
  return installation?.enabled === true
}

/** The declared id, else Standard Webhooks' `webhook-id`, else the SHA-256 of the body. */
async function deliveryIdOf(
  hooks: IntegrationWebhooks,
  request: IntegrationWebhookRequest,
  payload: unknown,
  rawBody: string
): Promise<string> {
  const given = hooks.deliveryId
    ? hooks.deliveryId(request, payload)
    : hooks.verify
      ? null
      : request.headers.get('webhook-id')
  if (!given) return `sha256:${await sha256Hex(rawBody)}`
  return given.length > DELIVERY_ID_MAX ? `sha256:${await sha256Hex(given)}` : given
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  )
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}

/** The body as text, refused with 413 once it passes `max` bytes (declared or streamed). */
async function readCappedBody(request: Request, max: number): Promise<string> {
  const tooLarge = () => new ApiError(413, 'Request body too large', 'payload_too_large')
  const declared = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > max) throw tooLarge()
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      throw tooLarge()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/** A handshake's answer as the vendor asked for it, capped. */
function handshakeAnswer(answer: IntegrationWebhookHandshakeAnswer): WebhookAnswer {
  if (new TextEncoder().encode(answer.body).byteLength > INTEGRATION_WEBHOOK_HANDSHAKE_MAX_BYTES) {
    throw new Error('A webhook handshake answered more than the cap')
  }
  const status = answer.status ?? 200
  return {
    status: status >= 200 && status < 300 ? status : 200,
    contentType: answer.contentType,
    body: answer.body,
  }
}

/** Log the miss (ids and a reason only) and throw the one 404. */
function miss(env: ReceiveWebhookEnv, target: WebhookTarget, reason: string): never {
  env.logger.info(
    { mode: target.mode, target: wellFormed(target) ? target.id : null, reason },
    'integrations webhook: refused'
  )
  throw webhookMiss()
}

/** A miss on an unknown target, after the same HMAC work a known one does. */
async function missAfterWork(
  env: ReceiveWebhookEnv,
  target: WebhookTarget,
  request: IntegrationWebhookRequest,
  rawBody: string,
  reason: string
): Promise<never> {
  const headers = webhookHeaders(name => request.headers.get(name) ?? undefined) ?? {
    id: 'none',
    timestamp: String(Math.floor(Date.now() / 1000)),
    signature: 'v1,AAAA',
  }
  await verifyStandardWebhook(NOBODY, headers, rawBody)
  return miss(env, target, reason)
}

/**
 * Whether this deployment ships `integrations` at all: the receiving routes' gate, the public
 * counterpart of `requireFeature('integrations')` (which reads a session's features, and there is
 * none here). Off, every delivery is `webhookMiss()`; on, each organisation's own flag is read once
 * its delivery has verified.
 */
export function webhooksShipped(cfg: IntegrationsConfig, host: HostSlice<'features'>): boolean {
  return availableInEnvironment(cfg, host, INTEGRATIONS_FEATURE)
}
