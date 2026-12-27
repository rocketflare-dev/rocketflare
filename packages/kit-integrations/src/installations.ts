/**
 * An organisation's installation of each integration, as its admins manage it, and the overview
 * the screens start from. Every entry point asserts for itself, in the order `connections.ts`
 * documents: the `integrations` flag, then the ability on the INSTANCE (`Integration` with its
 * `integrationId`), then the data. Abilities are the role matrix's, so an app that scopes a role to
 * one integration (`manage Integration { integrationId: 'xero' }`) gets exactly that here, and the
 * overview shows each reader only the integrations they may read.
 *
 * **No secret ever leaves.** The organisation's own app secret is write-only (sealed with the
 * installation's id as AAD); a response says only whether one is set.
 */
import {
  type IntegrationConnection,
  type IntegrationInstallation,
  type IntegrationOverviewResponse,
  type IntegrationPolicy,
  integrationBaseUrlSchema,
  type UpdateIntegrationInstallationRequest,
} from '@rocketflare/kit-contracts/integrations'
import { recordActivityAs } from '@rocketflare/kit-core/activity/activity'
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@rocketflare/kit-core/http/errors'
import { sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { assertCanOn } from '@rocketflare/kit-core/permissions/internal/assert-can'
import { tenantInstance } from '@rocketflare/kit-core/permissions/internal/subjects'
import { and, eq, inArray, ne, or } from 'drizzle-orm'
import { policyOf } from './client/mcp-tools'
import {
  admitIntegrations,
  type ConnectionRow,
  connectionInstance,
  type IntegrationsScope,
  tenantOf,
  toConnection,
  toConnectionStatus,
} from './connections'
import { declaredTools, mergeServerChoices, mergeToolChoices } from './declared-tools'
import type { IntegrationDefinition } from './define'
import { ownAppSecretAad } from './internal/credentials'
import { ownChoiceCounts, ownDeclaredChoices } from './mcp-personal'
import { accountAllowed, declaredListing, permits, productStates, serversOn } from './mcp-servers'
import { hasNativeTools, mergeNativeChoices, nativeDeclaredTools } from './native-tools'
import { describeIntegration, registeredIntegration, registeredIntegrations } from './registry'
import { integrationConnections, integrationCredentials, integrationInstallations } from './schema'

type InstallationRow = typeof integrationInstallations.$inferSelect

/**
 * Every person's own connection of an integration whose address moved: `needs_reconnect`, its
 * sealed credentials deleted. Its owner gave them for the old host; only they may give one for the
 * new host, by reconnecting.
 */
async function holdPersonalConnections(
  tx: IntegrationsScope['db'],
  tenantId: string,
  integrationId: string
): Promise<void> {
  const held = await tx
    .update(integrationConnections)
    .set({
      state: 'needs_reconnect',
      lastProblem: {
        code: 'address_changed',
        message:
          'The address of this integration changed. Reconnect your account to use it at the new address.',
        at: new Date(),
      },
    })
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        eq(integrationConnections.integrationId, integrationId),
        eq(integrationConnections.ownerType, 'user'),
        ne(integrationConnections.state, 'disconnected')
      )
    )
    .returning({ id: integrationConnections.id })
  if (held.length === 0) return
  await tx.delete(integrationCredentials).where(
    and(
      eq(integrationCredentials.tenantId, tenantId),
      inArray(
        integrationCredentials.connectionId,
        held.map(h => h.id)
      )
    )
  )
}

/** An installation on the wire. Never the secret: only whether one is set. */
export function toInstallation(row: InstallationRow, canManage = true): IntegrationInstallation {
  return {
    id: row.id,
    integrationId: row.integrationId,
    enabled: row.enabled,
    appMode: row.appMode,
    hasOwnAppSecret: row.ownAppSecretEnc !== null,
    ownAppClientId: row.ownAppClientId,
    ownAppSecretExpiresAt: row.ownAppSecretExpiresAt,
    externalTenantId: row.externalTenantId,
    // Whoever may not manage the integration sees the host only: a path or query may hold a token.
    baseUrl: row.baseUrl && !canManage ? new URL(row.baseUrl).origin : row.baseUrl,
    policy: row.policy,
    settings: row.settings,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    updatedByUserId: row.updatedByUserId,
  }
}

/** What an installation's policy is until an admin changes it: personal accounts allowed where the integration has them. */
export function defaultPolicy(ownership: 'org' | 'user' | 'both'): IntegrationPolicy {
  return { allowUserConnections: ownership !== 'org', extraScopes: [] }
}

/** The installation of `integrationId` in the caller's organisation, or null. Private: a public function over a database and a tenant takes an actor. */
async function findInstallation(
  db: IntegrationsScope['db'],
  tenantId: string,
  integrationId: string
): Promise<InstallationRow | null> {
  const [row] = await db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.integrationId, integrationId)
      )
    )
  return row ?? null
}

/**
 * `GET /api/integrations`: one card per integration the caller may read, with the installation,
 * the organisation's connections (full for a reader who may read them, the state alone for one
 * who may only read the integration) and the caller's own.
 */
export async function integrationOverviewAs(
  scope: IntegrationsScope
): Promise<IntegrationOverviewResponse> {
  const { db, cfg, units, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const visible = registeredIntegrations(units).filter(({ definition }) =>
    auth.ability.can(
      'read',
      tenantInstance('Integration', { tenantId, integrationId: definition.id }, tenantId)
    )
  )
  if (visible.length === 0) return { items: [] }
  const ids = visible.map(v => v.definition.id)
  const [installations, connections] = await Promise.all([
    db
      .select()
      .from(integrationInstallations)
      .where(
        and(
          eq(integrationInstallations.tenantId, tenantId),
          inArray(integrationInstallations.integrationId, ids)
        )
      ),
    db
      .select()
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, tenantId),
          inArray(integrationConnections.integrationId, ids),
          // Other people's accounts are never listed here, whatever the matrix says: the overview
          // is the organisation's and the caller's own.
          or(
            eq(integrationConnections.ownerType, 'org'),
            eq(integrationConnections.ownerUserId, auth.user.id)
          )
        )
      ),
  ])
  const mcpPolicy = visible.some(v => v.definition.mcp)
    ? await policyOf({ db, cfg } as Parameters<typeof policyOf>[0], tenantId)
    : 'off'
  const installationOf = new Map(installations.map(i => [i.integrationId, i]))
  // What stands between a connection and its use, for a reader who may see the connection itself.
  const full = (row: ConnectionRow, definition: IntegrationDefinition): IntegrationConnection => {
    const policy = installationOf.get(row.integrationId)?.policy
    const lacking = serversOn(definition, policy).filter(s => !permits(row, s))
    return {
      ...toConnection(row),
      ...(lacking.length > 0 && { needsPermission: lacking.map(s => s.name) }),
      ...(!accountAllowed(policy, row) && { accountNotAllowed: true as const }),
    }
  }
  const wire = (row: ConnectionRow, definition: IntegrationDefinition): IntegrationConnection =>
    auth.ability.can('read', connectionInstance(row, tenantId))
      ? full(row, definition)
      : toConnectionStatus(row)
  const ownChoices = new Map(
    await Promise.all(
      visible
        .filter(({ definition: d }) =>
          connections.some(c => c.integrationId === d.id && c.ownerUserId === auth.user.id)
            ? d.mcp || hasNativeTools(d)
            : false
        )
        .map(
          async ({ definition: { id } }) =>
            [id, await ownDeclaredChoices(db, tenantId, auth.user.id, id)] as const
        )
    )
  )
  const mayManage = (integrationId: string) =>
    auth.ability.can('update', tenantInstance('Integration', { tenantId, integrationId }, tenantId))
  const nativeTools = new Map(
    await Promise.all(
      visible
        .filter(
          ({ definition: d }) => hasNativeTools(d) && (mayManage(d.id) || ownChoices.get(d.id))
        )
        .map(async ({ definition }) => {
          const choices = installationOf.get(definition.id)?.policy.tools
          // One provider's builder that fails leaves its own page with no tools, never the others'.
          const tools = await nativeDeclaredTools(scope, definition, choices).catch(
            (err: unknown) => {
              scope.logger?.warn(
                { err, integration: definition.id },
                'integration tools could not be listed'
              )
              return undefined
            }
          )
          return [definition.id, tools] as const
        })
    )
  )
  return {
    items: visible.map(entry => {
      const installation = installationOf.get(entry.definition.id)
      const mine = connections.filter(
        c => c.integrationId === entry.definition.id && c.ownerUserId === auth.user.id
      )
      const canManage = mayManage(entry.definition.id)
      const tools =
        nativeTools.get(entry.definition.id) ??
        declaredTools(
          entry.definition,
          declaredListing(entry.definition, installation?.mcpTools ?? null),
          installation?.policy.tools,
          mcpPolicy
        )
      const own = ownChoices.get(entry.definition.id)
      const products = productStates(
        entry.definition,
        installation?.policy,
        installation?.mcpTools ?? null
      )
      return {
        integration: describeIntegration(
          entry,
          cfg as unknown as Record<string, unknown>,
          installation ?? null
        ),
        installation: installation ? toInstallation(installation, canManage) : null,
        organisationConnections: connections
          .filter(c => c.integrationId === entry.definition.id && c.ownerType === 'org')
          .map(row => wire(row, entry.definition)),
        myConnections: mine.map(row => full(row, entry.definition)),
        ...(products && { products }),
        // Whoever connected their account sees what is done with it, and their own choices.
        ...((canManage || own) &&
          tools && {
            declaredTools: own
              ? {
                  ...tools,
                  tools: tools.tools.map(t => {
                    const chose = own.get(t.name)
                    return { ...t, mine: chose && ownChoiceCounts(t, chose) ? chose : null }
                  }),
                }
              : tools,
          }),
      }
    }),
  }
}

/**
 * `PUT /api/integrations/:integrationId/installation`: any subset of enabled, app mode, the
 * organisation's own app, policy and settings; the first call creates the installation. 403 unless
 * the matrix lets the caller `update` this integration.
 */
export async function updateInstallationAs(
  scope: IntegrationsScope,
  integrationId: string,
  request: UpdateIntegrationInstallationRequest
): Promise<IntegrationInstallation> {
  const { db, cfg, units, auth, defer } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const registered = registeredIntegration(units, integrationId)
  if (!registered) throw new NotFoundError('Not found: integration')
  const instance = tenantInstance('Integration', { tenantId, integrationId }, tenantId)
  if (!auth.ability.can('read', instance)) throw new NotFoundError('Not found: integration')
  assertCanOn(auth.ability, 'update', instance)

  const { definition } = registered
  const existing = await findInstallation(db, tenantId, integrationId)

  let settings = existing?.settings ?? {}
  if (request.settings !== undefined) {
    if (!definition.settings) {
      if (Object.keys(request.settings).length > 0) {
        throw new BadRequestError(`${definition.title} has no settings`, 'invalid_settings')
      }
    } else {
      const parsed = definition.settings.safeParse(request.settings)
      if (!parsed.success) throw new ValidationError(parsed.error.issues)
      settings = parsed.data as Record<string, unknown>
    }
  }

  // The address is checked here, not only by the route's schema: a service called any other way
  // holds the same rule, and what is stored is always a public https URL, its path and query kept.
  let baseUrl: string | null | undefined
  if (request.baseUrl !== undefined && request.baseUrl !== null) {
    if (!definition.baseUrl) {
      throw new BadRequestError(`${definition.title} takes no address`, 'invalid_base_url')
    }
    const parsed = integrationBaseUrlSchema.safeParse(request.baseUrl)
    if (!parsed.success) throw new ValidationError(parsed.error.issues)
    baseUrl = parsed.data
  } else if (request.baseUrl === null) {
    baseUrl = null
  }
  // Changing the address re-pins the organisation's connections to the new host. A person's own
  // connection is not carried over: its credential was given for the old host, so it is held for
  // reconnect and its credentials are deleted in the same transaction as the change.
  const addressChanged = baseUrl !== undefined && baseUrl !== (existing?.baseUrl ?? null)

  const id = existing?.id ?? crypto.randomUUID()
  const policy: IntegrationPolicy = {
    ...(existing?.policy ?? defaultPolicy(definition.ownership)),
    ...request.policy,
  }
  if (request.policy?.tools) {
    policy.tools = hasNativeTools(definition)
      ? await mergeNativeChoices(scope, definition, existing?.policy.tools, request.policy.tools)
      : mergeToolChoices(
          definition,
          declaredListing(definition, existing?.mcpTools ?? null),
          existing?.policy.tools,
          request.policy.tools
        )
  }
  if (request.policy?.servers) {
    policy.servers = mergeServerChoices(
      definition,
      existing?.policy.servers,
      request.policy.servers
    )
  }
  if (request.policy?.allowedDomains?.length && !definition.account) {
    throw new BadRequestError(
      `${definition.title} does not say whose account is connected`,
      'accounts_not_named'
    )
  }
  if (request.policy?.shareOrganisationAccount && definition.ownership !== 'both') {
    throw new BadRequestError(
      `${definition.title} takes one kind of account, so there is nothing to share`,
      'nothing_to_share'
    )
  }
  const own: Partial<typeof integrationInstallations.$inferInsert> = {}
  if (request.ownApp) {
    own.ownAppClientId = request.ownApp.clientId
    if (request.ownApp.clientSecret === null) own.ownAppSecretEnc = null
    else {
      own.ownAppSecretEnc = await sealSecret(cfg, request.ownApp.clientSecret, {
        aad: ownAppSecretAad(id),
      })
    }
    if (request.ownApp.secretExpiresAt !== undefined) {
      own.ownAppSecretExpiresAt = request.ownApp.secretExpiresAt
    }
  }
  const appMode = request.appMode ?? existing?.appMode ?? 'operator'
  if (appMode === 'operator' && request.appMode === 'operator') {
    // Back to the operator's app: the organisation's secret and its expiry are deleted, not kept.
    own.ownAppSecretEnc = null
    own.ownAppSecretExpiresAt = null
  }
  const enabled = request.enabled ?? existing?.enabled ?? false
  const hasSecret =
    own.ownAppSecretEnc !== undefined
      ? own.ownAppSecretEnc !== null
      : existing?.ownAppSecretEnc != null
  const clientId = own.ownAppClientId ?? existing?.ownAppClientId ?? null
  if (enabled && appMode === 'own_app' && (!clientId || !hasSecret)) {
    throw new BadRequestError(
      'Your own app needs a client id and a secret before the integration can be turned on',
      'own_app_incomplete'
    )
  }
  const values = {
    enabled,
    appMode,
    policy,
    settings,
    updatedByUserId: auth.user.id,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...own,
  }
  const [row] = await db.transaction(async tx => {
    const saved = await tx
      .insert(integrationInstallations)
      .values({ id, tenantId, integrationId, ...values })
      .onConflictDoUpdate({
        target: [integrationInstallations.tenantId, integrationInstallations.integrationId],
        set: values,
      })
      .returning()
    if (addressChanged) await holdPersonalConnections(tx, tenantId, integrationId)
    return saved
  })
  if (!row) throw new Error('integration installation upsert returned no row')
  if (row.id !== id && own.ownAppSecretEnc) {
    // Two admins created the installation at once and the other's row won: the secret was sealed
    // for an id this row does not have, so it would never open. Drop it and ask for a retry.
    await db
      .update(integrationInstallations)
      .set({ ownAppSecretEnc: null })
      .where(
        and(
          eq(integrationInstallations.id, row.id),
          eq(integrationInstallations.tenantId, tenantId)
        )
      )
    throw new ConflictError('The installation changed at the same moment; try again')
  }

  defer(() =>
    recordActivityAs(
      db,
      {
        tenantId,
        userId: auth.user.id,
        type: existing ? 'integration.updated' : 'integration.installed',
        subjectType: 'Integration',
        subjectId: row.id,
        // Which parts changed; never a value (a secret, a setting).
        metadata: {
          integrationId,
          changed: Object.keys(request),
          ...(request.policy?.tools && { tools: request.policy.tools }),
          ...(request.policy?.servers && { servers: request.policy.servers }),
          ...(request.policy?.allowedDomains && {
            allowedDomains: request.policy.allowedDomains,
          }),
          ...(request.policy?.shareOrganisationAccount !== undefined && {
            shareOrganisationAccount: request.policy.shareOrganisationAccount,
          }),
          // Which host it moved from and to; never the path or query, which may hold a token.
          ...(addressChanged && {
            baseUrlFrom: existing?.baseUrl ? new URL(existing.baseUrl).origin : null,
            baseUrlTo: baseUrl ? new URL(baseUrl).origin : null,
          }),
        },
      },
      auth.actor
    )
  )
  return toInstallation(row)
}
