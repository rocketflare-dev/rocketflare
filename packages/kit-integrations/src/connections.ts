/**
 * Connections as people manage them: the organisation's accounts and each person's own. Every
 * entry point is an `…As` function a route calls, and **each asserts its ability for itself**, in
 * this order, so a router remounted without its gate exposes nothing:
 *
 * 1. the tenant's `integrations` flag (`auth.features`, never the ability): off → 404
 *    `feature_disabled` for every caller, a global admin included;
 * 2. the raw id (`requireUuid`), so a malformed id is a 404 before the database;
 * 3. the row, by the auth context's tenant and the id: absent → 404;
 * 4. **the ability on the INSTANCE** (`IntegrationConnection` with its `integrationId`,
 *    `ownerType` and `ownerUserId`): a connection the caller may not even `read` answers the same
 *    404 as an absent one; one they may read but not change is a 403.
 *
 * A list is built with `rulesToSql` from the same rules, never a role name, so a matrix an app
 * changes (`withCells`) changes what a role sees here with no edit to this file. The installation's
 * policy (`allowUserConnections`) narrows what the matrix allows and never grants a power.
 */

import type { AgentToolContext } from '@rocketflare/kit-ai/tool-loop/internal/context'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import type {
  IntegrationConnection,
  IntegrationConnectionListQuery,
} from '@rocketflare/kit-contracts/integrations'
import { paginationMeta } from '@rocketflare/kit-contracts/pagination'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import { hasFeature } from '@rocketflare/kit-core/features/internal/flags'
import {
  ConflictError,
  ForbiddenError,
  isUniqueViolation,
  NotFoundError,
} from '@rocketflare/kit-core/http/errors'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { assertCanOn, requireUuid } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { rulesToSql } from '@rocketflare/kit-core/permissions/internal/rules-sql'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import type { Defer, ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import { and, count, desc, eq, type SQL } from 'drizzle-orm'
import type { ClientEnv } from './client/env'
import type { IntegrationsConfig } from './config'
import { toConnection } from './connection-view'
import type { IntegrationDefinition } from './define'
import { deleteCredentials, putCredential } from './internal/credentials'
import type { IntegrationsDatabase } from './internal/database'
import {
  chosenKeySetting,
  configuredEnvironment,
  type Placement,
  placedDefinition,
  settingOwed,
} from './placement'
import { type IntegrationUnit, type RegisteredIntegration, registeredIntegration } from './registry'
import { REVOKE_FAILED_CODE, revokeAtVendor } from './revoke'
import { integrationConnections, integrationInstallations } from './schema'

/** The row a connection is stored as. */
export type ConnectionRow = typeof integrationConnections.$inferSelect

/** What a connection service reads: the request's database, config, units and caller. */
export interface IntegrationsScope {
  readonly db: IntegrationsDatabase
  readonly cfg: IntegrationsConfig
  readonly units: readonly IntegrationUnit[]
  readonly auth: AuthContext
  readonly defer: Defer
  /** The request's jobs producer (`platformOf(c).jobs`), for `onConnected`'s `enqueue`. */
  readonly jobs?: ValidatedJobs | null
  /** Where a failed revocation is logged (no secret ever is). Absent: not logged. */
  readonly logger?: Pick<Logger, 'warn'>
  /**
   * What an integration's tool builder is handed when Settings lists its tools (`native-tools.ts`):
   * `c.env`, `platformOf(c)` and the app's contracts. Absent: empty ones, enough for a builder that
   * only reads them when a tool runs.
   */
  readonly tools?: Pick<AgentToolContext, 'env' | 'platform' | 'contracts'>
  /** The seams a test replaces (`fetch`, `now`); what the vendor calls go through. */
  readonly client?: Partial<ClientEnv>
}

export const INTEGRATIONS_FEATURE = 'integrations'

/** The columns a condition on `IntegrationConnection` may name, as the SQL translator reads them. */
export const CONNECTION_COLUMNS = {
  integrationId: integrationConnections.integrationId,
  ownerType: integrationConnections.ownerType,
  ownerUserId: integrationConnections.ownerUserId,
} as const

/** The same, for `Integration` (an installation). */
export const INSTALLATION_COLUMNS = {
  integrationId: integrationInstallations.integrationId,
} as const

/** 404 `feature_disabled` unless the caller's organisation has the `integrations` flag. */
export function admitIntegrations(auth: Pick<AuthContext, 'features'>): void {
  if (!hasFeature(auth, INTEGRATIONS_FEATURE)) {
    throw new NotFoundError('Not found', ERROR_CODES.featureDisabled)
  }
}

/** The organisation the caller acts in; a caller with none is refused. */
export function tenantOf(auth: Pick<AuthContext, 'tenantId'>): string {
  if (!auth.tenantId) throw new ForbiddenError('No organisation selected')
  return auth.tenantId
}

/** A connection as the ability asks about it: the instance a cell's condition reads. */
export function connectionInstance(row: ConnectionRow, tenantId: string) {
  return tenantInstance(
    'IntegrationConnection',
    {
      tenantId: row.tenantId,
      integrationId: row.integrationId,
      ownerType: row.ownerType,
      ownerUserId: row.ownerUserId,
    },
    tenantId
  )
}

export { toConnection }

/**
 * What a reader who may see an integration's status but not manage its accounts learns of an
 * organisation connection: that it exists and its state. Everything else is blanked.
 */
export function toConnectionStatus(row: ConnectionRow): IntegrationConnection {
  return {
    ...toConnection(row),
    ownerUserId: null,
    label: '',
    externalAccountId: null,
    scopes: [],
    lastProblem: null,
    credentialExpiresAt: null,
    createdByUserId: null,
  }
}

/**
 * The connection `id` of the caller's organisation, for `action`. 404 when absent or when the
 * caller may not `read` it (a hidden row answers as an absent one), 403 when they may read it but
 * not `action` it.
 */
export async function loadConnectionFor(
  scope: Pick<IntegrationsScope, 'db' | 'auth'>,
  id: string,
  action: 'read' | 'update' | 'delete'
): Promise<ConnectionRow> {
  const { db, auth } = scope
  const tenantId = tenantOf(auth)
  requireUuid(id, 'connection')
  const [row] = await db
    .select()
    .from(integrationConnections)
    .where(and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, id)))
  if (!row) throw new NotFoundError('Not found: connection')
  const instance = connectionInstance(row, tenantId)
  if (!auth.ability.can('read', instance)) throw new NotFoundError('Not found: connection')
  if (action !== 'read') assertCanOn(auth.ability, action, instance)
  return row
}

/** `GET /api/integrations/connections`: the connections the caller may read, a page at a time. */
export async function listConnectionsAs(
  scope: IntegrationsScope,
  query: IntegrationConnectionListQuery
) {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const where: (SQL | undefined)[] = [
    eq(integrationConnections.tenantId, tenantId),
    rulesToSql(auth.ability, 'read', 'IntegrationConnection', CONNECTION_COLUMNS),
  ]
  if (query.integrationId) where.push(eq(integrationConnections.integrationId, query.integrationId))
  if (query.owner === 'org') where.push(eq(integrationConnections.ownerType, 'org'))
  if (query.owner === 'mine') where.push(eq(integrationConnections.ownerUserId, auth.user.id))
  const filter = and(...where)
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(integrationConnections)
      .where(filter)
      .orderBy(desc(integrationConnections.createdAt), desc(integrationConnections.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ n: count() }).from(integrationConnections).where(filter),
  ])
  return {
    items: rows.map(toConnection),
    pagination: paginationMeta(query.page, query.pageSize, Number(total?.n ?? 0)),
  }
}

/**
 * May the caller make a connection of `owner` kind to `integrationId` now? The flag, the
 * integration, the ability to `create` on the draft instance (a member only their own, by
 * default), the integration's ownership and the installation's policy. Returns what it loaded.
 * The connect flows ask it twice, when they start and again when the vendor calls back.
 */
export async function assertMayConnect(
  scope: Pick<IntegrationsScope, 'db' | 'units' | 'auth'>,
  integrationId: string,
  owner: 'org' | 'user'
) {
  const { db, units, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const registered = registeredIntegration(units, integrationId)
  if (!registered) throw new NotFoundError('Not found: integration')
  const ownerUserId = owner === 'user' ? auth.user.id : null
  const draft = tenantInstance(
    'IntegrationConnection',
    { tenantId, integrationId, ownerType: owner, ownerUserId },
    tenantId
  )
  assertCanOn(auth.ability, 'create', draft)
  const { ownership } = registered.definition
  if (ownership !== 'both' && ownership !== owner) {
    throw new ForbiddenError(
      `${registered.definition.title} does not allow ${owner === 'user' ? 'personal' : 'organisation'} connections`,
      'user_connections_off'
    )
  }
  const [installation] = await db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, integrationId)
      )
    )
  if (!installation?.enabled) {
    throw new ConflictError(
      'The integration is turned off for this organisation',
      'integration_unavailable'
    )
  }
  if (owner === 'user' && !installation.policy.allowUserConnections) {
    throw new ForbiddenError('Personal connections are turned off', 'user_connections_off')
  }
  return { tenantId, installation, registered }
}

/**
 * Where a connection made now belongs (`placement.ts`): the environment the config picks, or the
 * one its sign-in was started in, and the provider the admin chose. The definition is the
 * integration's as that connection will see it. 409 while either is still owed.
 */
export function placeNewConnection(
  scope: Pick<IntegrationsScope, 'cfg'>,
  registered: RegisteredIntegration,
  installation: Pick<typeof integrationInstallations.$inferSelect, 'settings'>,
  startedIn?: string
): { placement: Placement; definition: IntegrationDefinition } {
  const { definition } = registered
  const placement: Placement = {
    environment: startedIn ?? configuredEnvironment(definition, scope.cfg as never),
    keySetting: chosenKeySetting(definition, installation.settings),
  }
  const placed = placedDefinition(definition, placement)
  if (placed) return { placement, definition: placed }
  const owed = settingOwed(definition, installation.settings)
  throw new ConflictError(
    owed
      ? `Choose "${owed}" in the ${definition.title} settings first`
      : `${definition.title} is not set up yet`,
    'integration_unavailable'
  )
}

/** What a new connection is made from (the connect flows, next ticket, call `createConnectionAs`). */
export interface NewConnection {
  readonly integrationId: string
  readonly owner: 'org' | 'user'
  readonly label: string
  readonly externalAccountId?: string | null
  readonly scopes?: readonly string[]
  readonly credentialExpiresAt?: Date | null
  /** Where its credential was given (`placeNewConnection`); absent: where one made now belongs. */
  readonly placement?: Placement
  /** Sealed values to store with it: `{ name, value, expiresAt? }`. */
  readonly credentials?: readonly { name: string; value: string; expiresAt?: Date | null }[]
}

/**
 * Make a connection: a row and its sealed credentials. Asserts `create` on the instance first
 * (a member may create only their own, by default), then the installation's policy: the
 * integration allows this owner, an installation exists and is on, and a person's own account is
 * allowed (`allowUserConnections`). The unique `(integration, owner, slot)` index refuses a second
 * connection for an integration that allows one (409 `already_connected`).
 */
export async function createConnectionAs(
  scope: IntegrationsScope,
  input: NewConnection
): Promise<IntegrationConnection> {
  const { db, cfg, auth } = scope
  const { tenantId, installation, registered } = await assertMayConnect(
    scope,
    input.integrationId,
    input.owner
  )
  const ownerUserId = input.owner === 'user' ? auth.user.id : null
  const { many } = registered.definition
  const { environment, keySetting } =
    input.placement ?? placeNewConnection(scope, registered, installation).placement
  let row: ConnectionRow | undefined
  try {
    ;[row] = await db
      .insert(integrationConnections)
      .values({
        tenantId,
        installationId: installation.id,
        integrationId: input.integrationId,
        ownerType: input.owner,
        ownerUserId,
        slot: many ? crypto.randomUUID() : 'default',
        label: input.label,
        externalAccountId: input.externalAccountId ?? null,
        scopes: [...(input.scopes ?? [])],
        credentialExpiresAt: input.credentialExpiresAt ?? null,
        createdByUserId: auth.user.id,
        environment,
        keySetting,
      })
      .returning()
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('This owner already has a connection', 'already_connected')
    }
    throw error
  }
  if (!row) throw new Error('integration connection insert returned no row')
  for (const credential of input.credentials ?? []) {
    await putCredential(db, cfg, { tenantId, connectionId: row.id }, credential)
  }
  recordConnectionActivity(scope, 'integration.connected', row)
  return toConnection(row)
}

/**
 * `POST /api/integrations/connections/:id/disconnect`: revoke the credential at the vendor (best
 * effort, `./revoke.ts`), delete it, keep the row and whatever the integration mirrored for it, and
 * mark it `disconnected`. A revocation that failed is noted on the row and never blocks this.
 */
export async function disconnectConnectionAs(
  scope: IntegrationsScope,
  id: string
): Promise<IntegrationConnection> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const row = await loadConnectionFor(scope, id, 'update')
  const tenantId = tenantOf(auth)
  const note = await revokeAtVendor(scope, row)
  await deleteCredentials(db, { tenantId, connectionId: row.id })
  const [updated] = await db
    .update(integrationConnections)
    .set({
      state: 'disconnected',
      lastProblem: note ? { code: REVOKE_FAILED_CODE, message: note, at: new Date() } : null,
    })
    .where(
      and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
    )
    .returning()
  recordConnectionActivity(scope, 'integration.disconnected', row)
  return toConnection(updated ?? row)
}

/**
 * `DELETE /api/integrations/connections/:id`: revoke at the vendor (best effort), remove the row, its credentials (cascade) and what a
 * plugin keeps for it behind a `(tenant_id, connection_id)` foreign key with `onDelete: 'cascade'`.
 */
export async function removeConnectionAs(scope: IntegrationsScope, id: string): Promise<void> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const row = await loadConnectionFor(scope, id, 'delete')
  const tenantId = tenantOf(auth)
  await revokeAtVendor(scope, row)
  await db
    .delete(integrationConnections)
    .where(
      and(eq(integrationConnections.tenantId, tenantId), eq(integrationConnections.id, row.id))
    )
  recordConnectionActivity(scope, 'integration.removed', row)
}

export function recordConnectionActivity(
  scope: Pick<IntegrationsScope, 'db' | 'auth' | 'defer'>,
  type: string,
  row: ConnectionRow
): void {
  const { db, auth, defer } = scope
  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId: row.tenantId,
        userId: auth.user.id,
        type,
        subjectType: 'IntegrationConnection',
        subjectId: row.id,
        metadata: { integrationId: row.integrationId, ownerType: row.ownerType },
      },
      auth.actor
    )
  )
}
