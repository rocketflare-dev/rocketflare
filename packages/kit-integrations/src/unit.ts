/**
 * kit-integrations as a unit of the app's `kit.units` (`@rocketflare/kit-core/units/units`): the
 * nightly re-seal of integration secrets under the current encryption key, and the rule that a
 * person's connections end with their membership (or everywhere, with a block), in the
 * transaction that ended it, and the `integrations.inbox` job a received webhook delivery
 * enqueues (`./inbox-job.ts`). An app leaves it out by removing its line in `src/kit.ts` AND
 * turning the `integrations` flag off in both tomls (`FEATURES_DISABLED`): the scaffold's routes
 * are mounted behind the flag alone, and the gate's `kit-units` check fails on a shipped flag
 * without its unit.
 *
 * Its `tools` builder is the one place integrations reach the tool list: it builds the tools of
 * every integration the other units declare, so a provider's tools are offered like any unit's,
 * and those of the remote MCP servers the organisation added (never on the app's own `/mcp`).
 *
 * The integrations themselves are declared by plugins and domains (`integrations: [...]`,
 * `./define.ts`); this unit declares none.
 */

import type { ToolSourceUnit } from '@rocketflare/kit-ai/tool-loop/internal/context'
import type { CoreJobType } from '@rocketflare/kit-contracts/registry/jobs'
import { notificationAnnouncer } from '@rocketflare/kit-core/events/internal/notification-events'
import type { JobHandler } from '@rocketflare/kit-core/jobs/internal/consumer'
import { KIT_HOURLY_CRON } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { iterateTenants } from '@rocketflare/kit-core/jobs/internal/tenant-tasks'
import { withActiveSpan } from '@rocketflare/kit-core/observability/internal/context'
import { tracerFor } from '@rocketflare/kit-core/observability/internal/tracing'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal'
import { collectingRealtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { eq } from 'drizzle-orm'
import { integrationTools } from './client/tools'
import { type HealthProbe, probeIdleConnections, settleAllFromCounters } from './health'
import { homeIntegrations } from './home'
import { homeConnections } from './home-connections'
import { handleIntegrationsInbox } from './inbox-job'
import { endConnectionsOf, revokeConnectionsOf } from './lifecycle'
import { handleIntegrationsListTools } from './list-tools-job'
import { sendExpiryNotices, stateChangeNotifier } from './notices'
import { handleIntegrationsOutbound, outboundSubscribers } from './outbound-job'
import { probeConnection } from './probe'
import type { IntegrationUnit } from './registry'
import { pruneOperational } from './retention'
import { rotateSecrets } from './rotation'
import { integrationConnections } from './schema'
import {
  tenantsWithConnections,
  tenantsWithOperationalRows,
  tenantsWithSecrets,
} from './tenants-with-work'
import { renewDueSubscriptions } from './webhook-subscriptions'

/**
 * Re-seal each organisation's integration secrets under the current key. Per organisation, behind
 * the `integrations` flag, so an organisation without it is never read, and only those holding a
 * sealed secret (`./tenants-with-work.ts`). Runs on the nightly cron
 * the kit already has; a row that cannot be opened is counted and logged, never fatal.
 */
const rotateIntegrationSecrets = iterateTenants(
  'rotateIntegrationSecrets',
  async ({ db, config, logger, tenantId }) => {
    const report = await rotateSecrets(db, config, tenantId)
    if (report.resealed > 0 || report.failed > 0) {
      logger.info(
        { tenantId, ...report },
        'rotateIntegrationSecrets: re-sealed integration secrets'
      )
    }
    if (report.failed > 0) {
      logger.warn(
        { tenantId, failed: report.failed },
        'rotateIntegrationSecrets: secrets that neither encryption key opens; keep OAUTH_ENCRYPTION_KEY_PREVIOUS until they are reconnected'
      )
    }
  },
  { feature: 'integrations', candidates: ({ db }) => tenantsWithSecrets(db as never) }
)

/**
 * Hourly, per organisation with a connection or an installation (`./tenants-with-work.ts`): settle each connection's state from its counters, probe the ones with
 * no traffic, renew the webhook subscriptions about to lapse, and send the expiry reminders. Every move tells whoever can act (`notices.ts`) and is
 * an activity event naming the system actor it ran as.
 */
export const integrationsHealthTask = iterateTenants(
  'integrationsHealth',
  async ({ db, config, logger, tenantId, units, platform, actor }) => {
    const roles = roleMatrixOf(units)
    const integrationUnits = units as unknown as readonly IntegrationUnit[]
    const realtime = collectingRealtime(
      platform.realtime,
      notificationAnnouncer(() => ({ db, platform, units, logger }))
    )
    const notices = {
      db,
      cfg: config,
      units: integrationUnits,
      roles,
      jobs: platform.jobs,
      realtime,
      logger,
    }
    const onStateChange = stateChangeNotifier(notices)
    const env = { db, units: integrationUnits, actor, logger, onStateChange }
    // One trace a workspace, so its requests to the services say what its queries were for.
    const tracer = tracerFor(config, {
      logger,
      telemetry: platform.telemetry,
      db: () => db,
      origin: { kind: 'job' },
    })
    const trace = tracer.startTrace({ name: 'integrations.health', tenantId, kind: 'job' })
    // The integration's own `health(client)`, run as the integration's unit (`system:<unit>`).
    const runHealth: HealthProbe = row =>
      probeConnection({ db, cfg: config, units: integrationUnits, onStateChange, tracer }, row, {
        scheduled: actor,
      })
    try {
      const open = await db
        .select()
        .from(integrationConnections)
        .where(eq(integrationConnections.tenantId, tenantId))
      const moved = await settleAllFromCounters(env, tenantId, open)
      const probe = await withActiveSpan(trace, () =>
        probeIdleConnections(env, tenantId, runHealth)
      )
      // The vendor's webhook subscriptions: a lapsing one renewed, a failed first one tried again.
      const subscriptions = await renewDueSubscriptions(
        { db, cfg: config, units: integrationUnits, actor, logger, onStateChange },
        tenantId
      )
      const reminders = await sendExpiryNotices(notices, tenantId)
      if (moved + probe.changed + reminders + subscriptions.renewed + subscriptions.failed > 0) {
        logger.info(
          {
            tenantId,
            settled: moved,
            probed: probe.probed,
            changed: probe.changed,
            reminders,
            renewed: subscriptions.renewed,
            renewalsFailed: subscriptions.failed,
          },
          'integrationsHealth: connections moved or people reminded'
        )
      }
    } catch (error) {
      trace.end({ error })
      throw error
    } finally {
      trace.end()
      await tracer.flush()
      await realtime.flush()
    }
  },
  { feature: 'integrations', candidates: ({ db }) => tenantsWithConnections(db as never) }
)

/** Nightly, per organisation holding any (`./tenants-with-work.ts`): delete counters and deliveries older than `INTEGRATIONS_RETENTION_DAYS`. */
const pruneIntegrationData = iterateTenants(
  'pruneIntegrationData',
  async ({ db, config, tenantId, logger }) => {
    const report = await pruneOperational(db, tenantId, config.INTEGRATIONS_RETENTION_DAYS)
    if (report.counters + report.claims + report.inbox > 0) {
      logger.info({ tenantId, ...report }, 'pruneIntegrationData: deleted old operational rows')
    }
  },
  { feature: 'integrations', candidates: ({ db }) => tenantsWithOperationalRows(db as never) }
)

/** The core job types this unit handles: a received webhook delivery, and one send of an outbound webhook. */
type KitIntegrationsJobType = Extract<
  CoreJobType,
  'integrations.inbox' | 'integrations.outbound' | 'integrations.list-tools'
>

const jobHandlers: { [T in KitIntegrationsJobType]: JobHandler<T> } = {
  'integrations.inbox': handleIntegrationsInbox,
  'integrations.outbound': handleIntegrationsOutbound,
  'integrations.list-tools': handleIntegrationsListTools,
}

export const kitIntegrationsUnit = {
  id: KIT_UNIT_IDS.integrations,
  kind: 'kit',
  jobHandlers,
  /** One subscriber per outbound webhook the other units' integrations declare (`./outbound-job.ts`). */
  eventSubscribers: (units: readonly CoreUnit[]) => outboundSubscribers(units),
  scheduledTasks: {
    '0 4 * * *': [rotateIntegrationSecrets, pruneIntegrationData],
    // Shares the hourly tick the agent sweep already has (both tomls): one wake, not two. An app
    // that moved the sweep (`sweepCron`) moves this with it (`kitHourlyCron`).
    [KIT_HOURLY_CRON]: [integrationsHealthTask],
  },
  /** The tools every declared integration gives chat, agent runs and MCP (`./client/tools`). */
  tools: ctx => integrationTools(ctx),
  homeSections: { integrations: homeIntegrations, connections: homeConnections },
  hooks: {
    async beforeMembershipEnded(db, event, ctx) {
      await revokeConnectionsOf(db as never, ctx, event)
    },
    async onMembershipEnded(tx, event) {
      await endConnectionsOf(tx, event)
    },
  },
} as const satisfies CoreUnit & Pick<ToolSourceUnit, 'tools'>
