/**
 * kit-mcp as a unit of the app's `host.units` (`api/units.ts`): the MCP server's nightly retention.
 */
import type { ScheduledTask } from '../../scheduled'
import { type CoreUnit, KIT_UNIT_IDS } from '../../units'
import { runPruneMcp } from './retention'

/** Nightly retention for the MCP server: the call log, expired tokens, spent OAuth requests. */
export const pruneMcp: ScheduledTask = {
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
} as const satisfies CoreUnit
