/**
 * kit-agents as a unit of the app's `kit.units` (`@rocketflare/kit-core/units/units`): the agents'
 * cron tasks, the agents part of Home, one event subscriber per agent trigger, what suspending an
 * organisation does to its runs, and the prompts of the app's own agents. A factory, because the
 * sweep, the reminders, Home and the triggers read the app's agents, which only the app assembles
 * (`services/agents/registry.ts`'s `agentDirectory` and `AGENT_PROMPTS`); `src/kit.ts` calls it
 * once. An app without the agent runtime leaves the call out of its unit list.
 *
 * The unit also CARRIES that directory (`agentDirectory`), so kit code that has the unit list and
 * no directory of its own — the Workflow body, a plugin context's `startAgentRun` — reads the
 * app's agents back with `agentDirectoryOf(units)` instead of importing the app's registry.
 */
import type { PromptDefinition } from '@rocketflare/kit-contracts/ai/prompts'
import { notificationAnnouncer } from '@rocketflare/kit-core/events/internal/notification-events'
import { KIT_HOURLY_CRON, type ScheduledTask } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal'
import { collectingRealtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import type { AgentDirectory, AnyAgentDefinition } from './definition'
import { runPruneAuditEvents } from './governance/audit-retention'
import { agentSearchList } from './runs/agent-search'
import { homeAgents } from './runs/home'
import { cancelIdleRuns } from './runs/internal/runs'
import { agentTriggerSubscribers } from './runs/internal/triggers'
import { runPruneAgentTurns, runSendReminders, runSweepLostRuns } from './runs/sweeps'

/** Nightly retention for the tool-loop journal. */
const pruneAgentTurns: ScheduledTask = {
  name: 'pruneAgentTurns',
  allTenants: true,
  async run({ db, config, logger }) {
    const result = await runPruneAgentTurns(db, config.AGENT_TRANSCRIPT_RETENTION_DAYS)
    logger.info(result, 'pruneAgentTurns: removed expired tool-loop journals')
  },
}

/** Nightly retention for the agent audit record. */
const pruneAuditEvents: ScheduledTask = {
  name: 'pruneAuditEvents',
  allTenants: true,
  async run({ db, config, logger }) {
    const result = await runPruneAuditEvents(db, config.AGENT_AUDIT_RETENTION_DAYS)
    logger.info(result, 'pruneAuditEvents: removed expired audit events')
  },
}

/** Hourly (:16): settle agent runs whose Workflow instance ended without settling them. */
export function sweepLostRunsTask(agents: AgentDirectory): ScheduledTask {
  return {
    name: 'sweepLostRuns',
    allTenants: true,
    async run({ db, platform, logger, units }) {
      const settled = { jobs: platform.jobs, units, logger }
      const result = await runSweepLostRuns(db, platform.runs, agents, logger, settled)
      if (result.checked > 0) logger.info(result, 'sweepLostRuns: checked stale active runs')
    },
  }
}

/** Hourly (:16): remind the people an agent is still waiting on. */
function sendRemindersTask(agents: AgentDirectory): ScheduledTask {
  return {
    name: 'sendReminders',
    allTenants: true,
    async run({ db, platform, logger, units }) {
      const realtime = collectingRealtime(
        platform.realtime,
        notificationAnnouncer(() => ({ db, platform, units, logger }))
      )
      const matrix = roleMatrixOf(units)
      try {
        const result = await runSendReminders(db, agents, matrix, logger, new Date(), realtime)
        if (result.due > 0) logger.info(result, 'sendReminders: reminded pending asks')
      } finally {
        await realtime.flush()
      }
    },
  }
}

/** The agents unit: a kit unit that also carries the app's agent directory. */
interface KitAgentsUnit extends CoreUnit {
  /** The app's agents, as `src/kit.ts` handed them to {@link createKitAgentsUnit}. */
  readonly agentDirectory: AgentDirectory<AnyAgentDefinition>
  /**
   * The system prompts of the app's own agents (those no plugin or domain owns), keyed by prompt
   * key: merged into the prompt registry after the kit's own, as a unit's `prompts` are.
   */
  readonly prompts: Readonly<Record<string, PromptDefinition>>
}

/** The sweep's default: the kit's hourly trigger (:16, so a database compute can suspend). */
export const DEFAULT_AGENT_SWEEP_CRON = KIT_HOURLY_CRON

/** What an app may choose about the agents unit beyond its agents and prompts. */
export interface KitAgentsUnitOptions {
  /**
   * When lost runs are settled and pending asks reminded (`sweepLostRuns`, `sendReminders`), as a
   * cron expression both tomls carry. Default {@link DEFAULT_AGENT_SWEEP_CRON}. An app that wants
   * a lost run settled, or an approver reminded, sooner names a tighter one (`'*\/10 * * * *'`),
   * accepting that a sub-hourly trigger keeps the database compute awake. The other kit units'
   * hourly tasks (the integrations health probe) move with it (`kitHourlyCron`), so the tomls
   * need only this expression.
   */
  readonly sweepCron?: string
}

/**
 * The unit over the app's agents, and the prompts the app's own agents run with (a plugin's or a
 * domain's agents bring theirs in their own unit's `prompts`).
 */
export function createKitAgentsUnit(
  agents: AgentDirectory<AnyAgentDefinition>,
  prompts: Readonly<Record<string, PromptDefinition>> = {},
  options: KitAgentsUnitOptions = {}
) {
  const sweepCron = options.sweepCron ?? DEFAULT_AGENT_SWEEP_CRON
  const sweep = [sweepLostRunsTask(agents), sendRemindersTask(agents)]
  return {
    id: KIT_UNIT_IDS.agents,
    kind: 'kit',
    agentDirectory: agents,
    prompts,
    // Where the kit's other hourly tasks run: with the sweep (`scheduledEntries`).
    kitHourlyCron: sweepCron,
    // One expression may carry both the nightly prunes and the sweep: an app's choice of
    // `'0 4 * * *'` runs all four there rather than dropping either pair.
    scheduledTasks:
      sweepCron === '0 4 * * *'
        ? { '0 4 * * *': [pruneAgentTurns, pruneAuditEvents, ...sweep] }
        : { '0 4 * * *': [pruneAgentTurns, pruneAuditEvents], [sweepCron]: sweep },
    homeSections: {
      agents: ({ db, auth, now }) => homeAgents(db, agents, auth, now),
    },
    searchLists: [agentSearchList(agents)],
    eventSubscribers: () => agentTriggerSubscribers(agents),
    hooks: {
      // A suspended organisation runs no agents: what is queued or parked ends now.
      onTenantSuspended: (db, tenantId, { platform, realtime, logger, units }) =>
        cancelIdleRuns(db, tenantId, {
          runs: platform.runs,
          realtime,
          logger,
          roles: roleMatrixOf(units),
        }),
    },
  } as const satisfies KitAgentsUnit
}

/**
 * A unit list with no agents unit in it was asked for the app's agents: a context or a host built
 * with a list of its own (a test's `[]`, or only its fixture units) and then used to start or run
 * an agent. Pass the app's list (`kit.units`; in a test, `testHost.units`, which the `@testkit`
 * builders use), or hand the agents in directly where the function takes them.
 */
export class AgentDirectoryMissingError extends Error {
  override readonly name = 'AgentDirectoryMissingError'
  constructor() {
    super(
      `No agents unit (${KIT_UNIT_IDS.agents}) in this unit list, so it has no agents to start or ` +
        'run: pass the app’s units (`kit.units`; in a test, `testHost.units`).'
    )
  }
}

/** Is this the agents unit, carrying its directory. */
function isKitAgentsUnit(unit: CoreUnit): unit is KitAgentsUnit {
  return (
    unit.id === KIT_UNIT_IDS.agents && (unit as Partial<KitAgentsUnit>).agentDirectory !== undefined
  )
}

/**
 * The app's agents, read back from the agents unit in `units` — the directory `src/kit.ts` handed
 * to {@link createKitAgentsUnit}. Throws {@link AgentDirectoryMissingError} when the list has no
 * agents unit, rather than answering an empty directory that would refuse every key as unknown.
 */
export function agentDirectoryOf(units: readonly CoreUnit[]): AgentDirectory<AnyAgentDefinition> {
  const unit = units.find(isKitAgentsUnit)
  if (!unit) throw new AgentDirectoryMissingError()
  return unit.agentDirectory
}
