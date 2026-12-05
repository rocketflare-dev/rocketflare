/**
 * Drive one agent run to its end in-process — the Workflow's claim and execute steps, called
 * directly — and return the settled row. For a test that wants a real run of a real agent (its
 * tools built from every unit, bound to the requester) without the Workflow harness. A model-free
 * agent needs nothing else; an agent that calls a model needs a scripted client
 * (`scriptPlatformChat`).
 */
import type { RunSubject } from '@rocketflare/shared/kit/agents'
import type { AgentDirectory, AnyAgentDefinition } from '@/api/services/agents/definition'
import { agentDirectoryOf } from '@/api/services/agents/kit-unit'
import { enqueueRun, getRun } from '@/api/services/agents/runs'
import { claimStep, executeRun } from '@/api/services/agents/runtime'
import { announceRunSettled } from '@/api/services/agents/settled'
import { loggerFor } from '@/api/utils/core/logger'
import type { AgentsDatabase } from '@/db/schema/pkg/agents-database'
import { kitRoles } from '@/permissions/roles'
import { testPlatform } from '../helpers/platform'
import type { TestEnv } from '../mocks/bindings'
import { testRuns } from '../mocks/bindings'
import { testHost } from './entry-points'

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
