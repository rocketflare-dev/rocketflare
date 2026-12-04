/**
 * Drive one agent run to its end in-process — the Workflow's claim and execute steps, called
 * directly — and return the settled row. For a test that wants a real run of a real agent (its
 * tools built from every unit, bound to the requester) without the Workflow harness. A model-free
 * agent needs nothing else; an agent that calls a model needs a scripted client
 * (`scriptPlatformChat`).
 */

import type { AgentDirectory, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import type { AgentsDatabase } from '@rocketflare/kit-agents/internal/database'
import { enqueueRun, getRun } from '@rocketflare/kit-agents/runs/internal/runs'
import { announceRunSettled } from '@rocketflare/kit-agents/runs/internal/settled'
import { claimStep, executeRun } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import type { RunSubject } from '@rocketflare/kit-contracts/registry/agents'
import { loggerFor } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import type { TestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testRuns } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { testPlatform } from '../fixtures/platform'
import { testHost } from '../fixtures/entry-points'

export interface RunAgentOptions {
  /** The agents to run against. Default: the app's, as its agents unit carries them. */
  agents?: AgentDirectory
  tenantId: string
  agentKey: string
  input: unknown
  /** Who the run is for; its tools answer what this person may read. Null = a system run. */
  userId?: string | null
  /** The record the run is about (`{ type: '<unit id>:<name>', id }`); none by default. */
  subject?: RunSubject | null
  /**
   * Announce the settle as the Workflow's `finish` does (`kit.agent-run.settled`): its deliveries
   * are queued on `stubs(env).queue`, for `deliverEvents` to run. Off by default.
   */
  announce?: boolean
}

export async function runAgent(env: TestEnv, db: AgentsDatabase, options: RunAgentOptions) {
  const cfg = testHost.config(env)
  const logger = loggerFor(cfg, { test: 'runAgent' })
  // The app's directory (or a test's own) holds full definitions: the runtime calls `run`.
  const agents = (options.agents ??
    agentDirectoryOf(testHost.units)) as AgentDirectory<AnyAgentDefinition>
  const { run } = await enqueueRun(db, cfg, testRuns(env), {
    agents,
    units: testHost.units,
    tenantId: options.tenantId,
    agentKey: options.agentKey as never,
    input: options.input,
    userId: options.userId ?? null,
    subject: options.subject ?? null,
  })
  const params = { runId: run.id, tenantId: options.tenantId }
  await claimStep(db, testPlatform(env), logger, params, { roles: kitRoles })
  const outcome = await executeRun(db, cfg, env, logger, params, {
    platform: testPlatform(env),
    agents,
    units: testHost.units,
    contracts: testHost.contracts,
  })
  if (options.announce) {
    const platform = testPlatform(env)
    await announceRunSettled(db, { jobs: platform.jobs, units: testHost.units, logger }, params)
  }
  const row = await getRun(db, options.tenantId, run.id)
  if (!row) throw new Error('runAgent: the run vanished')
  return { outcome, run: row }
}
