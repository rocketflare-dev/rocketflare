/**
 * What people are told, in plain words: a connection that stopped working (an in-app notification
 * and one email), and a sign-in detail that is about to expire (14 and 3 days before).
 *
 * - **Who** is told is the matrix's, never a role name: the roles that can manage connections
 *   (`rolesThatCan(matrix, 'manage', 'IntegrationConnection')`) for an organisation's connection,
 *   the owner for a person's own. An expiring own-app secret goes to those who manage installations.
 * - **A cooldown** keeps a flapping connection from filling an inbox: once told, nobody is told again
 *   inside {@link NOTICE_COOLDOWN_MS} unless the state is worse than the one they were told about.
 *   A recovery marks the open notifications read and clears the memory, so a later failure tells again.
 * - **Words** say what happened and what to do, and never name the machinery (no "OAuth", "token",
 *   "scope", "webhook", "endpoint", "tenant" or "payload"). `plainWords` is the one place they live.
 * - Email needs a jobs queue; without one the in-app notification still goes and the skip is logged.
 */
import type { IntegrationConnectionState } from '@rocketflare/kit-contracts/integrations'
import type { MembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import { emailButton, emailShell, escapeHtml } from '@rocketflare/kit-core/email/internal/layout'
import { queueEmail } from '@rocketflare/kit-core/email/internal/outbox'
import {
  markNotificationsReadByData,
  notifyMany,
} from '@rocketflare/kit-core/notifications/notifications'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { type RoleMatrix, rolesThatCan } from '@rocketflare/kit-core/permissions/internal'
import type { Actor } from '@rocketflare/kit-core/permissions/internal/actor'
import type { ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { tenantUsers, users } from '@rocketflare/kit-core/schema'
import { and, eq, gt, inArray, isNotNull, ne } from 'drizzle-orm'
import type { ConnectionStateChange } from './client/env'
import { isWebhookProblem } from './health'
import type { IntegrationsDatabase } from './internal/database'
import { type IntegrationUnit, integrationTitle, registeredIntegration } from './registry'
import { integrationConnections, integrationInstallations, integrationNotices } from './schema'

/** In-app notification types: what the bell groups by, and what a recovery marks read. */
export const NOTICE_TYPES = {
  attention: 'integration_attention',
  expiring: 'integration_expiring',
  outboundOff: 'integration_outbound_off',
} as const

/** Once told, nobody is told again for this long (unless it got worse). */
export const NOTICE_COOLDOWN_MS = 24 * 60 * 60 * 1000
/** Days before expiry that a reminder goes out, nearest last. */
export const EXPIRY_NOTICE_DAYS = [14, 3] as const

const SEVERITY: Record<IntegrationConnectionState, number> = {
  healthy: 0,
  disconnected: 0,
  degraded: 1,
  error: 2,
  needs_reconnect: 3,
}

/** Where the person goes to act: the integrations page. */
export const INTEGRATIONS_PAGE = '/settings/integrations'

export interface Words {
  readonly title: string
  readonly body: string
  /** The button's label, in the email. */
  readonly action: string
}

/** What a problem says: what happened, what to do. Every notification and email is made of these. */
export function plainWords(
  integrationTitle: string,
  kind:
    | 'needs_reconnect'
    | 'error'
    | 'degraded'
    | 'updates_stopped'
    | 'expiring_key'
    | 'expiring_app',
  daysLeft = 0
): Words {
  const name = integrationTitle
  const when =
    daysLeft <= 0
      ? 'has expired'
      : daysLeft === 1
        ? 'expires tomorrow'
        : `expires in ${daysLeft} days`
  switch (kind) {
    case 'needs_reconnect':
      return {
        title: `${name}: reconnect needed`,
        body: `${name} stopped accepting our sign-in, so it cannot update right now. Reconnect it to keep things up to date.`,
        action: 'Reconnect',
      }
    case 'error':
      return {
        title: `${name} needs attention`,
        body: `${name} reported a problem that waiting will not fix. Open Integrations and choose Test connection to see what happened.`,
        action: 'Open Integrations',
      }
    case 'degraded':
      return {
        title: `${name} needs attention`,
        body: `Many recent requests to ${name} did not go through. This is often temporary. If it lasts, open Integrations and choose Test connection.`,
        action: 'Open Integrations',
      }
    case 'updates_stopped':
      return {
        title: `${name} is not sending updates`,
        body: `${name} is not sending updates, or may stop soon. Open Integrations and choose Test connection to try again.`,
        action: 'Open Integrations',
      }
    case 'expiring_key':
      return {
        title: `${name}: your sign-in details ${when}`,
        body: `The details you gave us for ${name} ${when}. Add new ones in Integrations before then so ${name} keeps working.`,
        action: 'Add new details',
      }
    case 'expiring_app':
      return {
        title: `${name}: your app's sign-in details ${when}`,
        body: `The sign-in details for your own ${name} app ${when}. Add new ones in Integrations before then so ${name} keeps working.`,
        action: 'Add new details',
      }
  }
}

/**
 * What the admins are told once, when the kit turns an outbound webhook off after it kept failing:
 * what stopped, and that they turn it on again once it is fixed.
 */
export function outboundOffWords(vendor: string, appName: string, webhookTitle: string): Words {
  return {
    title: `${vendor} stopped accepting updates`,
    body: `${vendor} stopped accepting updates from ${appName}: ${webhookTitle} is turned off. Turn it on again once it's fixed.`,
    action: 'Open Integrations',
  }
}

export interface NoticeDeps {
  readonly db: IntegrationsDatabase
  readonly cfg: Pick<CoreConfig, 'APP_NAME' | 'APP_URL'>
  readonly units: readonly IntegrationUnit[]
  /** The role matrix (`roleMatrixOf(units)`): who may manage connections is read from it. */
  readonly roles: RoleMatrix<string>
  /** The jobs queue for the email; absent means in-app only. */
  readonly jobs?: ValidatedJobs | null
  readonly realtime?: Realtime
  readonly logger?: Pick<Logger, 'warn'>
  readonly now?: () => Date
}

async function managersOf(deps: NoticeDeps, tenantId: string): Promise<string[]> {
  const roles = rolesThatCan(deps.roles, 'manage', 'IntegrationConnection')
  if (roles.length === 0) return []
  const rows = await deps.db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(
      and(eq(tenantUsers.tenantId, tenantId), inArray(tenantUsers.role, roles as MembershipRole[]))
    )
  return rows.map(r => r.userId)
}

/** In-app for each, and one email each (when there is a queue). */
async function tell(
  deps: NoticeDeps,
  tenantId: string,
  recipients: string[],
  type: string,
  words: Words,
  data: Record<string, string>
): Promise<void> {
  const unique = [...new Set(recipients)]
  if (unique.length === 0) return
  await notifyMany(
    deps.db,
    unique,
    {
      tenantId,
      type,
      title: words.title,
      body: words.body,
      data: { ...data, href: INTEGRATIONS_PAGE },
    },
    deps.realtime
  )
  const link = new URL(INTEGRATIONS_PAGE, deps.cfg.APP_URL).toString()
  const people = await deps.db
    .select({ email: users.email })
    .from(users)
    .where(inArray(users.id, unique))
  for (const { email } of people) {
    if (!email) continue
    try {
      await queueEmail(deps.db, deps.jobs, {
        to: email,
        subject: words.title,
        html: emailShell(
          deps.cfg,
          words.title,
          `<p>${escapeHtml(words.body)}</p>${emailButton(link, words.action)}`
        ),
        text: `${words.body}\n\n${words.action}: ${link}`,
        link,
        reason: 'integrations.notice',
        tenantId,
      })
    } catch (error) {
      // No queue (a local run) or a full one: the in-app notice already went.
      deps.logger?.warn({ err: error, tenantId }, 'integrations: could not queue a notice email')
    }
  }
}

/**
 * The function a caller hands the client as `onStateChange`: tells whoever can act when a connection
 * gets worse, and quiets the open notices when it recovers.
 */
export function stateChangeNotifier(deps: NoticeDeps) {
  return async (change: ConnectionStateChange): Promise<void> => {
    const now = (deps.now ?? (() => new Date()))()
    const [row] = await deps.db
      .select()
      .from(integrationConnections)
      .where(
        and(
          eq(integrationConnections.tenantId, change.tenantId),
          eq(integrationConnections.id, change.connectionId)
        )
      )
    if (!row) return
    if (change.state === 'healthy') {
      await markNotificationsReadByData(
        deps.db,
        change.tenantId,
        NOTICE_TYPES.attention,
        'connectionId',
        [row.id],
        deps.realtime
      )
      await remember(deps.db, row.tenantId, connectionSubject(row.id), {
        notifiedState: null,
        notifiedAt: null,
      })
      return
    }
    const memory = await memoryOf(deps.db, row.tenantId, connectionSubject(row.id))
    const told =
      memory.notifiedAt && now.getTime() - memory.notifiedAt.getTime() < NOTICE_COOLDOWN_MS
    if (told && SEVERITY[change.state] <= SEVERITY[memory.notifiedState ?? 'healthy']) return
    const title =
      registeredIntegration(deps.units, row.integrationId)?.definition.title ?? row.integrationId
    const words = plainWords(
      title,
      isWebhookProblem(change.code) ? 'updates_stopped' : change.state
    )
    const recipients =
      row.ownerType === 'user'
        ? row.ownerUserId
          ? [row.ownerUserId]
          : []
        : await managersOf(deps, row.tenantId)
    await remember(deps.db, row.tenantId, connectionSubject(row.id), {
      notifiedState: change.state,
      notifiedAt: now,
    })
    await tell(deps, row.tenantId, recipients, NOTICE_TYPES.attention, words, {
      connectionId: row.id,
      integrationId: row.integrationId,
      state: change.state,
    })
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The reminder due for an expiry `at`, given the last one sent: 14, 3, or none. */
export function expiryNoticeDue(
  expiresAt: Date,
  lastSent: number | null,
  now: Date
): { days: 14 | 3; daysLeft: number } | null {
  const daysLeft = Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS)
  if (daysLeft <= 3 && (lastSent === null || lastSent > 3)) return { days: 3, daysLeft }
  if (daysLeft <= 14 && daysLeft > 3 && lastSent === null) return { days: 14, daysLeft }
  return null
}

type NoticeMemory = {
  notifiedState: IntegrationConnectionState | null
  notifiedAt: Date | null
  expiryNoticeDays: number | null
}

const connectionSubject = (id: string) => `connection:${id}`
const installationSubject = (id: string) => `installation:${id}`

/** What people were last told about one subject (`integrationNotices`); nothing yet reads as all null. */
async function memoryOf(
  db: IntegrationsDatabase,
  tenantId: string,
  subject: string
): Promise<NoticeMemory> {
  const [row] = await db
    .select()
    .from(integrationNotices)
    .where(and(eq(integrationNotices.tenantId, tenantId), eq(integrationNotices.subject, subject)))
  return {
    notifiedState: row?.notifiedState ?? null,
    notifiedAt: row?.notifiedAt ?? null,
    expiryNoticeDays: row?.expiryNoticeDays ?? null,
  }
}

async function remember(
  db: IntegrationsDatabase,
  tenantId: string,
  subject: string,
  patch: Partial<NoticeMemory>
): Promise<void> {
  await db
    .insert(integrationNotices)
    .values({ tenantId, subject, ...patch })
    .onConflictDoUpdate({
      target: [integrationNotices.tenantId, integrationNotices.subject],
      set: { ...patch, updatedAt: new Date() },
    })
}

/**
 * Send the 14- and 3-day reminders for one organisation: each connection's `credentialExpiresAt`
 * (to its owner, or the managers) and each installation's own-app secret expiry (to the managers).
 * Each stage goes once per expiry; moving the expiry out of reach resets it. Answers how many went.
 */
export async function sendExpiryNotices(deps: NoticeDeps, tenantId: string): Promise<number> {
  const now = (deps.now ?? (() => new Date()))()
  const horizon = new Date(now.getTime() + 15 * DAY_MS)
  let sent = 0

  const connections = await deps.db
    .select()
    .from(integrationConnections)
    .where(
      and(
        eq(integrationConnections.tenantId, tenantId),
        ne(integrationConnections.state, 'disconnected'),
        isNotNull(integrationConnections.credentialExpiresAt)
      )
    )
  for (const row of connections) {
    const expiresAt = row.credentialExpiresAt
    if (!expiresAt) continue
    const subject = connectionSubject(row.id)
    const last = (await memoryOf(deps.db, tenantId, subject)).expiryNoticeDays
    if (expiresAt > horizon) {
      if (last !== null) await remember(deps.db, tenantId, subject, { expiryNoticeDays: null })
      continue
    }
    const due = expiryNoticeDue(expiresAt, last, now)
    if (!due) continue
    const title =
      registeredIntegration(deps.units, row.integrationId)?.definition.title ?? row.integrationId
    const recipients =
      row.ownerType === 'user'
        ? row.ownerUserId
          ? [row.ownerUserId]
          : []
        : await managersOf(deps, tenantId)
    await remember(deps.db, tenantId, subject, { expiryNoticeDays: due.days })
    await tell(
      deps,
      tenantId,
      recipients,
      NOTICE_TYPES.expiring,
      plainWords(title, 'expiring_key', due.daysLeft),
      {
        connectionId: row.id,
        integrationId: row.integrationId,
        stage: String(due.days),
      }
    )
    sent++
  }

  const installations = await deps.db
    .select()
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.tenantId, tenantId),
        eq(integrationInstallations.enabled, true),
        isNotNull(integrationInstallations.ownAppSecretExpiresAt),
        gt(integrationInstallations.ownAppSecretExpiresAt, new Date(0))
      )
    )
  for (const inst of installations) {
    const expiresAt = inst.ownAppSecretExpiresAt
    if (!expiresAt) continue
    const subject = installationSubject(inst.id)
    const last = (await memoryOf(deps.db, tenantId, subject)).expiryNoticeDays
    if (expiresAt > horizon) {
      if (last !== null) await remember(deps.db, tenantId, subject, { expiryNoticeDays: null })
      continue
    }
    const due = expiryNoticeDue(expiresAt, last, now)
    if (!due) continue
    const title =
      registeredIntegration(deps.units, inst.integrationId)?.definition.title ?? inst.integrationId
    await remember(deps.db, tenantId, subject, { expiryNoticeDays: due.days })
    await tell(
      deps,
      tenantId,
      await managersOf(deps, tenantId),
      NOTICE_TYPES.expiring,
      plainWords(title, 'expiring_app', due.daysLeft),
      {
        integrationId: inst.integrationId,
        stage: String(due.days),
      }
    )
    sent++
  }
  return sent
}

/**
 * Tell the people who may turn integrations on and off (the roles that can `update` `Integration`)
 * that the kit turned one of an integration's outbound webhooks off. The caller calls it once, for the
 * one failure that turned it off.
 */
export async function notifyOutboundOff(
  deps: NoticeDeps & { readonly actor: Actor },
  tenantId: string,
  input: { integrationId: string; key: string; webhookTitle: string }
): Promise<void> {
  const roles = rolesThatCan(deps.roles, 'update', 'Integration')
  if (roles.length === 0) return
  const rows = await deps.db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(
      and(eq(tenantUsers.tenantId, tenantId), inArray(tenantUsers.role, roles as MembershipRole[]))
    )
  const vendor = integrationTitle(deps.units, input.integrationId)
  await tell(
    deps,
    tenantId,
    rows.map(r => r.userId),
    NOTICE_TYPES.outboundOff,
    outboundOffWords(vendor, deps.cfg.APP_NAME, input.webhookTitle),
    { integrationId: input.integrationId, key: input.key }
  )
}
