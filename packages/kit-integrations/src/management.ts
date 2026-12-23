/**
 * The two management entry points the installation and connection services do not cover: starting
 * a connection from the screen (`POST /api/integrations/:integrationId/connections`) and running
 * a connection's health probe now (`POST …/connections/:id/test`). Like their neighbours each
 * asserts for itself, in the order `connections.ts` documents: the flag, the integration, then the
 * ability on the INSTANCE (a draft connection to create; the row to change), then the data.
 *
 * **No secret ever leaves.** An API key arrives in the request and is sealed on the way in
 * (`putCredential`); the answer is the connection's wire shape, which has no credential.
 *
 * The probe is the integration's own `health(client)`, run through the client (`probe.ts`) as the
 * person who pressed the button. A scope may hand in `probe` to replace it (a test). OAuth:
 * `startConnectionAs` answers the vendor's URL for a sign-in or an admin consent (`connect.ts`; the
 * vendor returns to `callback.ts`), and connects client credentials at once.
 */
import type {
  IntegrationProblem,
  IntegrationTestResponse,
  StartIntegrationConnectionRequest,
  StartIntegrationConnectionResponse,
} from '@rocketflare/kit-contracts/integrations'
import { isSameOriginPath } from '@rocketflare/kit-contracts/plugins/api'
import { ApiError, BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { actorOfAuth } from '@rocketflare/kit-core/permissions/internal/actor'
import { assertCanOn } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, eq } from 'drizzle-orm'
import { mayRenewOwner } from './access'
import { callbackUrl } from './callback'
import { type ConnectScope, connectClientCredentialsAs, startConnectAs } from './connect'
import {
  admitIntegrations,
  type ConnectionRow,
  createConnectionAs,
  loadConnectionFor,
  tenantOf,
  toConnection,
} from './connections'
import type { IntegrationHealth } from './define'
import { isWebhookProblem } from './health'
import { putCredential } from './internal/credentials'
import { actingOfAuth, probeConnection } from './probe'
import { hasHealthCheck, registeredIntegration } from './registry'
import { integrationConnections } from './schema'
import { reconcileSubscription } from './webhook-subscriptions'

/** Runs the integration's `health` for one connection; supplied by whoever owns the client. */
export type ConnectionProbe = (row: ConnectionRow) => Promise<IntegrationHealth>

/**
 * What these entry points read: a connection scope, the client's seams (`client`: a test's `fetch`
 * and clock), and a `probe` to replace the real one (`probe.ts`, which runs the integration's own
 * `health` through the client). A caller that gives none gets the real probe.
 */
export interface ManagementScope extends ConnectScope {
  readonly probe?: ConnectionProbe
}

/**
 * The probe a scope runs: its own, else the integration's `health` through the real client. A
 * person's test of an AI tool connection also fetches its logo again (`probeMcpConnection`).
 */
function probeOf(scope: ManagementScope): ConnectionProbe {
  return (
    scope.probe ??
    (row =>
      probeConnection(
        { ...scope.client, db: scope.db, cfg: scope.cfg, units: scope.units },
        row,
        actingOfAuth(scope.auth),
        { logo: true }
      ))
  )
}

/** A probe that threw: worded for a person, never the vendor's text. */
const PROBE_FAILED: Omit<IntegrationProblem, 'at'> = {
  code: 'probe_failed',
  message: 'The check could not reach the service. Try again, or reconnect it.',
}

async function runProbe(
  probe: ConnectionProbe,
  row: ConnectionRow
): Promise<{ ok: true } | { ok: false; problem: IntegrationProblem; needsReconnect: boolean }> {
  const at = new Date()
  try {
    const health = await probe(row)
    if (health.ok) return { ok: true }
    return {
      ok: false,
      needsReconnect: health.needsReconnect === true,
      problem: { code: health.code, message: health.message, at },
    }
  } catch {
    return { ok: false, needsReconnect: false, problem: { ...PROBE_FAILED, at } }
  }
}

/**
 * `POST /api/integrations/:integrationId/connections`. An API key connects at once (a new
 * connection, or `connectionId` reconnected with the new key); a connection with no credential
 * likewise; OAuth is not available yet.
 */
export async function startConnectionAs(
  scope: ManagementScope,
  integrationId: string,
  request: StartIntegrationConnectionRequest
): Promise<StartIntegrationConnectionResponse> {
  const { db, cfg, units, auth } = scope
  const probe = probeOf(scope)
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const registered = registeredIntegration(units, integrationId)
  if (!registered) throw new NotFoundError('Not found: integration')
  const { definition } = registered
  const ownerUserId = request.owner === 'user' ? auth.user.id : null
  // A reader who may not even read the integration cannot tell it from one that is not there.
  const integration = tenantInstance('Integration', { tenantId, integrationId }, tenantId)
  if (!auth.ability.can('read', integration)) throw new NotFoundError('Not found: integration')
  assertCanOn(
    auth.ability,
    'create',
    tenantInstance(
      'IntegrationConnection',
      { tenantId, integrationId, ownerType: request.owner, ownerUserId },
      tenantId
    )
  )
  if (!definition.auth.some(a => a.kind === request.method)) {
    throw new BadRequestError(
      `${definition.title} cannot be connected with ${request.method}`,
      'invalid_method'
    )
  }
  if (request.method === 'oauth2') {
    const oauth = definition.auth.find(a => a.kind === 'oauth2')
    const flows = oauth?.kind === 'oauth2' ? oauth.flows : []
    const flow =
      request.flow ??
      (flows.includes('auth_code')
        ? 'auth_code'
        : flows.includes('admin_consent')
          ? 'admin_consent'
          : 'client_credentials')
    if (flow === 'client_credentials') {
      // The app's own identity: nobody to send anywhere, so it connects at once.
      return {
        kind: 'connected',
        connection: await connectClientCredentialsAs(scope, {
          integrationId,
          ...(request.label ? { label: request.label } : {}),
          ...(request.connectionId ? { reconnectId: request.connectionId } : {}),
        }),
      }
    }
    const { url } = await startConnectAs(scope, {
      integrationId,
      owner: request.owner,
      flow,
      redirectUri: callbackUrl(cfg),
      ...(request.label ? { label: request.label } : {}),
      ...(request.connectionId ? { reconnectId: request.connectionId } : {}),
      ...(request.returnTo && isSameOriginPath(request.returnTo)
        ? { returnTo: request.returnTo }
        : {}),
    })
    return { kind: 'redirect', url }
  }

  const label = request.label ?? definition.title
  if (request.method === 'none') {
    return {
      kind: 'connected',
      connection: await createConnectionAs(scope, {
        integrationId,
        owner: request.owner,
        label,
      }),
    }
  }

  // An API key: exactly the declared fields, every one filled in.
  const apiKey = definition.auth.find(a => a.kind === 'api_key')
  const declared = new Set((apiKey?.kind === 'api_key' ? apiKey.fields : []).map(f => f.name))
  const unknown = Object.keys(request.fields).filter(name => !declared.has(name))
  const missing = [...declared].filter(name => !request.fields[name]?.trim())
  if (unknown.length > 0 || missing.length > 0) {
    throw new BadRequestError(
      missing.length > 0
        ? `Fill in: ${missing.join(', ')}`
        : `${unknown.join(', ')} is not a field of ${definition.title}`,
      'invalid_credentials',
      { missing, unknown }
    )
  }
  const credentials = [...declared].map(name => ({
    name,
    value: request.fields[name] as string,
    expiresAt: request.expiresAt ?? null,
  }))

  if (request.connectionId) {
    const row = await loadConnectionFor(scope, request.connectionId, 'update')
    if (
      row.integrationId !== integrationId ||
      row.ownerType !== request.owner ||
      !mayRenewOwner(row, scope.auth.user.id)
    ) {
      throw new NotFoundError('Not found: connection')
    }
    for (const credential of credentials) {
      await putCredential(db, cfg, { tenantId, connectionId: row.id }, credential)
    }
    const [updated] = await db
      .update(integrationConnections)
      .set({
        state: 'healthy',
        lastProblem: null,
        credentialExpiresAt: request.expiresAt ?? null,
        ...(request.label && { label: request.label }),
      })
      .where(
        and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
      )
      .returning()
    const after = updated ?? row
    if (definition.health) {
      const verdict = await runProbe(probe, after)
      if (!verdict.ok) {
        await db
          .update(integrationConnections)
          .set({ state: 'needs_reconnect', lastProblem: verdict.problem })
          .where(
            and(
              eq(integrationConnections.tenantId, tenantId),
              eq(integrationConnections.id, row.id)
            )
          )
        throw new ApiError(422, 'The service refused that key', 'credential_refused')
      }
    }
    return { kind: 'connected', connection: toConnection(after) }
  }

  const connection = await createConnectionAs(scope, {
    integrationId,
    owner: request.owner,
    label,
    credentialExpiresAt: request.expiresAt ?? null,
    credentials,
  })
  if (definition.health) {
    const [row] = await db
      .select()
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, tenantId),
          eq(integrationConnections.id, connection.id)
        )
      )
    const verdict = row ? await runProbe(probe, row) : { ok: true as const }
    if (!verdict.ok) {
      // A key the vendor refuses never becomes a connection: nothing to clean up by hand.
      await db
        .delete(integrationConnections)
        .where(
          and(
            eq(integrationConnections.tenantId, tenantId),
            eq(integrationConnections.id, connection.id)
          )
        )
      throw new ApiError(422, 'The service refused that key', 'credential_refused')
    }
  }
  return { kind: 'connected', connection }
}

/**
 * `POST /api/integrations/connections/:id/test`: run the integration's health probe now and store
 * its verdict. 403 for a reader who may see the connection but not change it (a test writes
 * its state). A disconnected connection answers `disconnected` without a call.
 */
export async function testConnectionAs(
  scope: ManagementScope,
  id: string
): Promise<IntegrationTestResponse> {
  const { db, units, auth } = scope
  const probe = probeOf(scope)
  admitIntegrations(auth)
  const row = await loadConnectionFor(scope, id, 'update')
  const tenantId = tenantOf(auth)
  const checkedAt = new Date()
  if (row.state === 'disconnected') {
    return { state: 'disconnected', checkedAt, problem: row.lastProblem }
  }
  let durationMs: number | undefined
  let verdictOk = true
  if (hasHealthCheck(units, row.integrationId)) {
    const startedAt = Date.now()
    const verdict = await runProbe(probe, row)
    durationMs = Math.max(0, Date.now() - startedAt)
    verdictOk = verdict.ok
    // A probe that works does not clear a subscription problem: the retry below decides.
    const keepsWebhookProblem = verdict.ok && isWebhookProblem(row.lastProblem?.code)
    const next = verdict.ok
      ? ({ state: 'healthy', lastProblem: null } as const)
      : ({
          state: verdict.needsReconnect ? 'needs_reconnect' : 'error',
          lastProblem: verdict.problem,
        } as const)
    await db
      .update(integrationConnections)
      .set(
        keepsWebhookProblem
          ? { healthCheckedAt: checkedAt }
          : { ...next, healthCheckedAt: checkedAt }
      )
      .where(
        and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
      )
  }
  // The vendor's updates: a subscription that failed or lapsed is made again (`webhook-subscriptions.ts`).
  const registered = registeredIntegration(units, row.integrationId)
  if (verdictOk && registered?.definition.webhooks?.subscribe) {
    const current = await loadConnectionFor(scope, row.id, 'read')
    await reconcileSubscription(
      {
        db,
        cfg: scope.cfg,
        units,
        actor: actorOfAuth(auth),
        ...(scope.client && { client: scope.client }),
        ...(scope.logger && { logger: scope.logger }),
      },
      current,
      actingOfAuth(auth),
      { force: isWebhookProblem(current.lastProblem?.code) }
    )
  }
  const after = await loadConnectionFor(scope, row.id, 'read')
  return {
    state: after.state,
    checkedAt,
    problem: after.lastProblem,
    ...(durationMs !== undefined && { durationMs }),
  }
}
