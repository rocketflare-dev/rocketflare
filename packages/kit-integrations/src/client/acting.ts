/**
 * Whose credential acts. The rules, settled in the design and each tested:
 *
 * - **A run or chat with a requester.** The person's own connection is used when `ownership` allows
 *   a personal one and they have one. Otherwise the organisation's connection, but only where the
 *   integration is `org` or `both`: a `user`-only integration has no fallback, and the call
 *   answers `{ error: 'not_connected', hint }` so chat can show a Connect card.
 * - **No requester** (an event, a schedule, a system actor): the organisation's connection only.
 *   A person's token is never borrowed silently.
 * - **`actAs`**: a trigger that must act as a person names them, and acts only when that person's
 *   own recorded consent (`integration_act_as_consents`) covers it. Without it, `not_connected`.
 *
 * Every resolution says whom the call ran as (`person`, `system:<unit>` or `act_as:<id>`); that
 * value is on the span and on the `tool.called` row (`client.ts`, `tools.ts`).
 */

import { recordAudit } from '@rocketflare/kit-agents/governance/audit'
import { ConflictError, NotFoundError } from '@rocketflare/kit-core/http/errors'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import { and, asc, eq, inArray } from 'drizzle-orm'
import {
  admitIntegrations,
  type ConnectionRow,
  type IntegrationsScope,
  tenantOf,
} from '../connections'
import { accountAllowed, declaredServers, permits, serverOn } from '../mcp-servers'
import { type RegisteredIntegration, registeredIntegration } from '../registry'
import {
  integrationActAsConsents,
  integrationConnections,
  integrationInstallations,
} from '../schema'
import type { ActingParty } from './client'
import type { ClientEnv } from './env'

export interface ActingRequest {
  /** Who is asking: the request's, the run's or the unit's actor. */
  readonly actor: Actor
  readonly tenantId: string
  readonly integrationId: string
  /** The person behind the request: the chat or MCP caller, a run's requester. Null: nobody. */
  readonly requesterUserId: string | null
  /** A trigger acting as a person; needs that person's consent. */
  readonly actAs?: { readonly userId: string; readonly triggerKey?: string }
  /** One of several connections of the owner (`many`); absent: the oldest usable one. */
  readonly connectionId?: string
  /** One product of an integration that has several (`servers`): the account must permit it. */
  readonly server?: string
  readonly runId?: string | null
}

export type Resolution =
  | {
      readonly ok: true
      readonly registered: RegisteredIntegration
      readonly row: ConnectionRow
      readonly acting: ActingParty
      /** The installation's address, for the client; null for an integration that takes none. */
      readonly baseUrl: string | null
    }
  | { readonly ok: false; readonly error: 'not_connected'; readonly hint: string }

const refuse = (hint: string): Resolution => ({ ok: false, error: 'not_connected', hint })

/** A connection that may carry a call: not disconnected, not waiting for a reconnect. */
const usable = (row: ConnectionRow) =>
  row.state !== 'disconnected' && row.state !== 'needs_reconnect'

export async function resolveConnection(
  env: Pick<ClientEnv, 'db' | 'units'>,
  req: ActingRequest
): Promise<Resolution> {
  const { db } = env
  const registered = registeredIntegration(env.units, req.integrationId)
  if (!registered) return refuse('That integration is not available.')
  const { definition } = registered
  const [installation] = await db
    .select({
      enabled: integrationInstallations.enabled,
      policy: integrationInstallations.policy,
      baseUrl: integrationInstallations.baseUrl,
    })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, req.tenantId),
        eq(integrationInstallations.integrationId, req.integrationId)
      )
    )
  if (!installation?.enabled) {
    return refuse(
      `${definition.title} is turned off for this organisation. Ask an admin to turn it on.`
    )
  }
  // An integration that asks for an address calls nowhere until an admin has entered one.
  if (definition.baseUrl && !installation.baseUrl) {
    return refuse(
      `Enter the address first: an admin sets "${definition.baseUrl.label}" in the ${definition.title} settings.`
    )
  }
  const rows = await db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, req.tenantId),
        eq(integrationConnections.integrationId, req.integrationId)
      )
    )
    .orderBy(asc(integrationConnections.createdAt), asc(integrationConnections.id))
  const server = req.server
    ? declaredServers(definition).find(s => s.key === req.server)
    : undefined
  if (req.server && !(server && serverOn(server, installation.policy))) {
    return refuse(
      `${server?.title ?? 'That'} is turned off for this organisation. Ask an admin to turn it on.`
    )
  }
  const allowed = (row: ConnectionRow) => accountAllowed(installation.policy, row)
  const pick = (candidates: ConnectionRow[]) => {
    const live = candidates.filter(r => usable(r) && allowed(r))
    if (req.connectionId) return live.find(r => r.id === req.connectionId)
    return (server && live.find(r => permits(r, server))) ?? live[0]
  }
  const personal = (userId: string) =>
    definition.ownership === 'org' || !installation.policy.allowUserConnections
      ? undefined
      : pick(rows.filter(r => r.ownerType === 'user' && r.ownerUserId === userId))
  const organisation = () =>
    definition.ownership === 'user' ? undefined : pick(rows.filter(r => r.ownerType === 'org'))
  const done = (row: ConnectionRow, acting: Omit<ActingParty, 'actor' | 'runId'>): Resolution => {
    if (server && !permits(row, server)) {
      return refuse(
        row.ownerType === 'user'
          ? `Their ${definition.title} account has not given permission for ${server.title}; the rest of it works. A button to reconnect and allow it is shown with this answer: point them to it, and do not send them anywhere else.`
          : `The organisation's ${definition.title} account has not given permission for ${server.title}. Ask an admin to reconnect it.`
      )
    }
    return {
      ok: true,
      registered,
      row,
      acting: { ...acting, actor: req.actor, runId: req.runId ?? null },
      baseUrl: installation.baseUrl,
    }
  }
  const person = req.actAs?.userId ?? req.requesterUserId
  const barred = rows.some(
    r => usable(r) && !allowed(r) && (r.ownerType === 'org' || r.ownerUserId === person)
  )
  const needsReconnect = rows.some(r => r.state === 'needs_reconnect')
  const connectHint = (whose: 'own' | 'org') =>
    barred
      ? `The organisation only allows ${definition.title} accounts from ${installation.policy.allowedDomains?.join(', ')}, and the one connected is not. It must be connected again with one that is.`
      : needsReconnect
        ? `The ${definition.title} connection needs to be reconnected.`
        : whose === 'own'
          ? `They have not connected their own ${definition.title} account. A Connect button for it is shown with this answer: point them to it, and do not send them anywhere else.`
          : `${definition.title} is not connected for your organisation. Ask an admin to connect it.`

  if (req.actAs) {
    const consented = await db
      .select({ id: integrationActAsConsents.id })
      .from(integrationActAsConsents)
      .where(
        and(
          eq(integrationActAsConsents.tenantId, req.tenantId),
          eq(integrationActAsConsents.userId, req.actAs.userId),
          eq(integrationActAsConsents.integrationId, req.integrationId),
          inArray(
            integrationActAsConsents.triggerKey,
            req.actAs.triggerKey ? [req.actAs.triggerKey, '*'] : ['*']
          )
        )
      )
    if (consented.length === 0) {
      return refuse(
        `This needs permission to act as a person on ${definition.title}, and they have not given it.`
      )
    }
    const row = personal(req.actAs.userId) ?? organisation()
    return row
      ? done(row, { userId: req.actAs.userId, actingAs: `act_as:${req.actAs.userId}` })
      : refuse(connectHint('own'))
  }
  if (req.requesterUserId) {
    const row = personal(req.requesterUserId) ?? organisation()
    return row
      ? done(row, { userId: req.requesterUserId, actingAs: 'person' })
      : refuse(connectHint(definition.ownership === 'user' ? 'own' : 'org'))
  }
  // Nobody asked: the organisation's own connection, and never a person's.
  const row = organisation()
  return row
    ? done(row, { userId: null, actingAs: `system:${registered.unit}` })
    : refuse(connectHint('org'))
}

/**
 * A person lets a trigger act as them on an integration. Their own consent, whatever their role:
 * no ability is asked, only that the caller is the person. Audited (`integration.act_as_set`).
 */
export async function grantActAsAs(
  scope: IntegrationsScope,
  input: { integrationId: string; triggerKey?: string }
): Promise<void> {
  const { db, auth, units } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  if (!registeredIntegration(units, input.integrationId))
    throw new NotFoundError('Not found: integration')
  const triggerKey = input.triggerKey ?? '*'
  const inserted = await db
    .insert(integrationActAsConsents)
    .values({ tenantId, userId: auth.user.id, integrationId: input.integrationId, triggerKey })
    .onConflictDoNothing()
    .returning({ id: integrationActAsConsents.id })
  if (inserted.length === 0) throw new ConflictError('Already allowed', 'already_allowed')
  await recordAudit(db as never, {
    tenantId,
    type: 'integration.act_as_set',
    actorUserId: auth.user.id,
    actor: auth.actor,
    data: { integrationId: input.integrationId, triggerKey, granted: true },
  })
}

/** Withdraw a consent the caller gave. */
export async function revokeActAsAs(
  scope: IntegrationsScope,
  input: { integrationId: string; triggerKey?: string }
): Promise<void> {
  const { db, auth } = scope
  admitIntegrations(auth)
  const tenantId = tenantOf(auth)
  const triggerKey = input.triggerKey ?? '*'
  const removed = await db
    .delete(integrationActAsConsents)
    .where(
      and(
        eq(integrationActAsConsents.tenantId, tenantId),
        eq(integrationActAsConsents.userId, auth.user.id),
        eq(integrationActAsConsents.integrationId, input.integrationId),
        eq(integrationActAsConsents.triggerKey, triggerKey)
      )
    )
    .returning({ id: integrationActAsConsents.id })
  if (removed.length === 0) throw new NotFoundError('Not found: consent')
  await recordAudit(db as never, {
    tenantId,
    type: 'integration.act_as_set',
    actorUserId: auth.user.id,
    actor: auth.actor,
    data: { integrationId: input.integrationId, triggerKey, granted: false },
  })
}
