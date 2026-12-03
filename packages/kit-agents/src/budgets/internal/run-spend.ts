/**
 * Which runs a spend read sums, said by the package that owns `agent_runs`. kit-ai's ledger
 * (`@rocketflare/kit-ai/spend/usage`) sums whatever runs it is handed, as a subquery of run ids;
 * the runs themselves are this package's to know, so the subqueries are built here and handed down,
 * and each read stays one statement.
 *
 * - **A run's tree**: the run and every run it spawned, and theirs (`agent_runs.parent_run_id`),
 *   inside its tenant. The run budget meters the tree (a child's budget is carved from its
 *   parent's, so a child's spend must not escape the parent's cap) and the run timeline shows its
 *   spend beside the run's own.
 * - **An agent's runs** in a tenant: the agent's daily cap (children it spawned are runs of THEIR
 *   agent).
 */

import { type RunSpend, runSpend, runsSpendToday } from '@rocketflare/kit-ai/spend/usage'
import { type SQL, sql } from 'drizzle-orm'
import type { AgentsDatabase } from '../../internal/database'

/** The ids of `runId` and every run below it in `tenantId`, as a subquery. */
export function runTreeIds(tenantId: string, runId: string): SQL {
  return sql`WITH RECURSIVE tree(id) AS (SELECT ${runId}::uuid UNION ALL SELECT r.id FROM agent_runs r JOIN tree t ON r.parent_run_id = t.id WHERE r.tenant_id = ${tenantId}) SELECT id FROM tree`
}

/** The ids of every run of `agentKey` in `tenantId`, as a subquery. */
export function agentRunIds(tenantId: string, agentKey: string): SQL {
  return sql`SELECT r.id FROM agent_runs r WHERE r.tenant_id = ${tenantId} AND r.agent_key = ${agentKey}`
}

/** What a run and every run below it have spent, every attempt included. */
export function runTreeSpend(
  db: AgentsDatabase,
  tenantId: string,
  runId: string
): Promise<RunSpend> {
  return runSpend(db, tenantId, runTreeIds(tenantId, runId))
}

/**
 * What one agent's runs have spent in a tenant today (UTC), in microcents — the agent's daily cap.
 * Priced rows only, every run of the agent.
 */
export function agentSpendToday(
  db: AgentsDatabase,
  tenantId: string,
  agentKey: string,
  now: Date = new Date()
): Promise<number> {
  return runsSpendToday(db, tenantId, agentRunIds(tenantId, agentKey), now)
}
