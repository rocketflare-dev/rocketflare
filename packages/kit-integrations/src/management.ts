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
 * The probe is a seam, not a dependency: the HTTP client that builds an `IntegrationClient` and
 * runs `health` belongs to the client of this package, so a caller hands in `probe` when it has
 * one. With none, an integration that declares `health` cannot be tested (501) and an API key
 * connects without the first check; one that declares none answers with the stored state.
 * OAuth connect flows are not here either: they answer 501 `oauth_not_available` until they are.
 */
import type {
  IntegrationProblem,
  IntegrationTestResponse,
  StartIntegrationConnectionRequest,
  StartIntegrationConnectionResponse,
} from '@rocketflare/kit-contracts/integrations'
import { ApiError, BadRequestError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import { assertCanOn } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, eq } from 'drizzle-orm'
import {
  admitIntegrations,
  type ConnectionRow,
  createConnectionAs,
  type IntegrationsScope,
  loadConnectionFor,
  tenantOf,
  toConnection,
} from './connections'
import { putCredential } from './credentials'
import type { IntegrationHealth } from './define'
import { registeredIntegration } from './registry'
import { integrationConnections } from './schema'

/** Runs the integration's `health` for one connection; supplied by whoever owns the client. */
export type ConnectionProbe = (row: ConnectionRow) => Promise<IntegrationHealth>

/** What these entry points read: a connection scope, and the probe when there is one. */
export interface ManagementScope extends IntegrationsScope {
  readonly probe?: ConnectionProbe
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
  const { db, cfg, units, auth, probe } = scope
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
    throw new ApiError(501, 'Connecting with a sign-in is not available yet', 'oauth_not_available')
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
    if (row.integrationId !== integrationId || row.ownerType !== request.owner) {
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
    if (probe && definition.health) {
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
  if (probe && definition.health) {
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
  const { db, units, auth, probe } = scope
  admitIntegrations(auth)
  const row = await loadConnectionFor(scope, id, 'update')
  const tenantId = tenantOf(auth)
  const checkedAt = new Date()
  if (row.state === 'disconnected') {
    return { state: 'disconnected', checkedAt, problem: row.lastProblem }
  }
  const definition = registeredIntegration(units, row.integrationId)?.definition
  if (!definition?.health) return { state: row.state, checkedAt, problem: row.lastProblem }
  if (!probe) {
    throw new ApiError(501, 'Testing this connection is not available yet', 'test_not_available')
  }
  const verdict = await runProbe(probe, row)
  const next = verdict.ok
    ? ({ state: 'healthy', lastProblem: null } as const)
    : ({
        state: verdict.needsReconnect ? 'needs_reconnect' : 'error',
        lastProblem: verdict.problem,
      } as const)
  await db
    .update(integrationConnections)
    .set({ ...next, healthCheckedAt: checkedAt })
    .where(
      and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
    )
  return { state: next.state, checkedAt, problem: next.lastProblem }
}
