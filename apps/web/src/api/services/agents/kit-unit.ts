/**
 * kit-agents as a unit of the app's `kit.units` (`api/units.ts`): the agents' cron tasks, the
 * agents part of Home, one event subscriber per agent trigger, and what suspending an organisation
 * does to its runs. A factory, because the sweep, the reminders, Home and the triggers read the
 * app's agents, which only the app assembles (`services/agents/registry.ts`'s `agentDirectory`);
 * `src/kit.ts` calls it once.
 */
import type { ScheduledTask } from '../../scheduled'
import { type CoreUnit, KIT_UNIT_IDS } from '../../units'
import type { AgentDirectory } from './definition'
import { homeAgents } from './home'
import { cancelIdleRuns } from './runs'
import {
  runPruneAgentTurns,
  runPruneAuditEvents,
  runSendReminders,
  runSweepLostRuns,
} from './sweeps'
import { agentTriggerSubscribers } from './triggers'

/** Nightly retention for the tool-loop journal. */
export const pruneAgentTurns: ScheduledTask = {
  name: 'pruneAgentTurns',
  allTenants: true,
  async run({ db, config, logger }) {
    const result = await runPruneAgentTurns(db, config.AGENT_TRANSCRIPT_RETENTION_DAYS)
    logger.info(result, 'pruneAgentTurns: removed expired tool-loop journals')
  },
}

/** Nightly retention for the agent audit record. */
export const pruneAuditEvents: ScheduledTask = {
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
export function sendRemindersTask(agents: AgentDirectory): ScheduledTask {
  return {
    name: 'sendReminders',
    allTenants: true,
    async run({ db, logger }) {
      const result = await runSendReminders(db, agents, logger)
      if (result.due > 0) logger.info(result, 'sendReminders: reminded pending asks')
    },
  }
}

/** The unit over the app's agents. */
export function createKitAgentsUnit(agents: AgentDirectory) {
  return {
    id: KIT_UNIT_IDS.agents,
    kind: 'kit',
    scheduledTasks: {
      '0 4 * * *': [pruneAgentTurns, pruneAuditEvents],
      '16 * * * *': [sweepLostRunsTask(agents), sendRemindersTask(agents)],
    },
    homeSections: {
      agents: ({ db, auth, now }) => homeAgents(db, agents, auth, now),
    },
    eventSubscribers: () => agentTriggerSubscribers(agents),
    hooks: {
      // A suspended organisation runs no agents: what is queued or parked ends now.
      onTenantSuspended: (db, tenantId, { platform, realtime, logger }) =>
        cancelIdleRuns(db, tenantId, { runs: platform.runs, realtime, logger }),
    },
  } as const satisfies CoreUnit
}
