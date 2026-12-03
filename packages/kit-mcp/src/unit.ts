/**
 * kit-mcp as a unit of the app's `kit.units` (`@rocketflare/kit-core/units/units`): the MCP
 * server's nightly retention, and the rule that a person's AI-client connections end with their
 * membership (or everywhere, with a block), in the transaction that ended it.
 */
import type { ScheduledTask } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { revokeMcpGrantsOf } from './connections'
import { runPruneMcp } from './retention'

/** Nightly retention for the MCP server: the call log, expired tokens, spent OAuth requests. */
const pruneMcp: ScheduledTask = {
  name: 'pruneMcp',
  allTenants: true,
  async run({ db, config, logger }) {
    const result = await runPruneMcp(db, config.MCP_CALL_RETENTION_DAYS)
    logger.info(result, 'pruneMcp: removed expired MCP calls and tokens')
  },
}

export const kitMcpUnit = {
  id: KIT_UNIT_IDS.mcp,
  kind: 'kit',
  scheduledTasks: { '0 4 * * *': [pruneMcp] },
  hooks: {
    async onMembershipEnded(tx, event) {
      await revokeMcpGrantsOf(tx, {
        userId: event.userId,
        ...(event.tenantId !== undefined && { tenantId: event.tenantId }),
        reason: event.reason,
        ...(event.actorUserId !== undefined && { actorUserId: event.actorUserId }),
      })
    },
  },
} as const satisfies CoreUnit
