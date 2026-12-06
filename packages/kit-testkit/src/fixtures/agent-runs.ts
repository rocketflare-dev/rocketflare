/**
 * A run of a real agent, step by step, in-process: the Workflow's claim and execute steps called
 * directly, a person's answer to what the run asks, and the record it leaves. For a test that
 * stops between steps — a run parked on an approval, answered, then continued; a run executed
 * twice to prove a step is not repeated. A test that only wants a run's end uses `runAgent`
 * (`@rocketflare/kit-testkit/integration`). The model the run calls is scripted with
 * `scriptChatClient` / `scriptDecisions` (`fixtures/ai`).
 */
import type { AgentDirectory, AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import type { AgentsDatabase } from '@rocketflare/kit-agents/internal/database'
import {
  listInterrupts,
  requestInterrupt,
  resolveInterrupt,
} from '@rocketflare/kit-agents/interrupts/internal/interrupts'
import { listArtifacts } from '@rocketflare/kit-agents/runs/internal/artifacts'
import {
  agentVersionOf,
  enqueueRun,
  getRun,
  listEvents,
  parkRun,
  resumeRun,
} from '@rocketflare/kit-agents/runs/internal/runs'
import { decideWithShapes, listDecisions } from '@rocketflare/kit-agents/runtime/internal/decisions'
import {
  listReplayableRuns,
  liveReplayWarnings,
  parseRunRecording,
  recordingRunRow,
  replayRun,
  versionBumpNeeded,
} from '@rocketflare/kit-agents/runtime/internal/replay'
import {
  claimStep,
  executeRun,
  type RuntimeEnv,
} from '@rocketflare/kit-agents/runtime/internal/runtime'
import { agentRuns } from '@rocketflare/kit-agents/schema'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import type { RunSubject } from '@rocketflare/kit-contracts/registry/agents'
import { type Logger, loggerFor } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { eq } from 'drizzle-orm'
import { createTestTenantWithUser } from './auth'
import { testHost } from './entry-points'
import { testPlatform } from './platform'

export type {
  ReplayMode,
  ReplayOptions,
  ReplayResult,
} from '@rocketflare/kit-agents/runtime/internal/replay'
/**
 * The replay engine, for an app's own replay test of its agents (today's code over a recorded run,
 * `pnpm web agent:replay`'s engine): `replayRun` replays one run, `listReplayableRuns` lists the
 * runs it can, `liveReplayWarnings` says what a live replay would lose, and `decideWithShapes`
 * puts `sift` and `pick` on a rewritten `ctx.decide`. Re-exported here so the engine itself stays
 * kit-internal: this is the public door, as the steps below are the run engine's.
 */
export { decideWithShapes, listReplayableRuns, liveReplayWarnings, replayRun }

/** A run's two ids: what every step after the first takes. */
export interface RunRef {
  runId: string
  tenantId: string
}

export interface StartRunOptions {
  /** The agents to run against. Default: the app's, as its agents unit carries them. */
  agents?: AgentDirectory
  tenantId: string
  agentKey: string
  input: unknown
  /** Who the run is for; its tools answer what this person may read. Null = a system run. */
  userId?: string | null
  /** The record the run is about (`{ type: '<unit id>:<name>', id }`); none by default. */
  subject?: RunSubject | null
  /** The steps' logger, for a test asserting what a step logs. Default: the app's own. */
  logger?: Logger
  /**
   * Claim it too, as the Workflow's first step does. Default true; false leaves it queued, for a
   * test that drives the app's Workflow class itself.
   */
  claim?: boolean
}

export interface ContinueRunOptions {
  /** The agents the run was started against (the default is the app's, as for `startRun`). */
  agents?: AgentDirectory
  logger?: Logger
}

const directory = (agents?: AgentDirectory) =>
  (agents ?? agentDirectoryOf(testHost.units)) as AgentDirectory<AnyAgentDefinition>
const stepLogger = (env: TestEnv, logger?: Logger) =>
  logger ?? loggerFor(testHost.config(env), { test: 'agent-runs' })

/**
 * Queue a run as the start route does and claim it as the Workflow's first step does (unless
 * `claim: false`). Returns the queued row and the run's ids; nothing has executed yet. Throws when
 * the claim is refused.
 */
export async function startRun(env: TestEnv, db: AgentsDatabase, options: StartRunOptions) {
  const { run } = await enqueueRun(db, testHost.config(env), testRuns(env), {
    agents: directory(options.agents),
    units: testHost.units,
    tenantId: options.tenantId,
    agentKey: options.agentKey as never,
    input: options.input,
    userId: options.userId ?? null,
    subject: options.subject ?? null,
  })
  const ref: RunRef = { runId: run.id, tenantId: options.tenantId }
  if (options.claim === false) return { run, ref }
  const claimed = await claimStep(db, testPlatform(env), stepLogger(env, options.logger), ref, {
    roles: kitRoles,
  })
  if (!claimed) throw new Error(`startRun: the claim of ${run.id} was refused`)
  return { run, ref }
}

/**
 * The Workflow's execute step, once, over a claimed run: to its end, or until it parks on an ask
 * (`status: 'awaiting_input'`). Call it again after `answerRun` to continue. A step that should be
 * retried rejects, as it does for the Workflow.
 */
export function continueRun(
  env: TestEnv,
  db: AgentsDatabase,
  ref: RunRef,
  options: ContinueRunOptions = {}
) {
  return executeRun(db, testHost.config(env), env, stepLogger(env, options.logger), ref, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: directory(options.agents),
  })
}

export interface AnswerRunOptions extends RunRef {
  /** The person answering. */
  userId: string
  /** The answer (an approval's `{ approved: true }`, a form's values). */
  payload?: unknown
  /** `cancelled` declines. Default `resolved`. */
  status?: 'resolved' | 'cancelled'
  /** Answer only this ask. Default: every one the run is waiting on. */
  interruptId?: string
}

/**
 * Answer what a parked run is waiting on, as the resolve route does, then un-park it so
 * `continueRun` picks it up. Returns the asks answered, in the order they were asked; throws when
 * there was nothing to answer.
 */
export async function answerRun(db: AgentsDatabase, options: AnswerRunOptions) {
  const { tenantId, runId } = options
  const pending = (await listInterrupts(db, tenantId, runId, 'pending')).filter(
    row => !options.interruptId || row.id === options.interruptId
  )
  if (pending.length === 0) throw new Error(`answerRun: ${runId} is waiting on nothing`)
  for (const row of pending) {
    await resolveInterrupt(db, {
      tenantId,
      runId,
      interruptId: row.id,
      status: options.status ?? 'resolved',
      payload: options.payload,
      resolvedByUserId: options.userId,
      resolvedBy: null,
    })
  }
  await resumeRun(db, tenantId, runId)
  return pending
}

/**
 * Park a running run on an ask of `spec` under `key`, as an agent's `ctx.ask` does: the row a
 * test of the answer side starts from without running a model. Returns the ask.
 */
export async function parkOnAsk(
  db: AgentsDatabase,
  ref: RunRef & { key: string; spec: AgentInterruptSpec }
) {
  await db.update(agentRuns).set({ status: 'running' }).where(eq(agentRuns.id, ref.runId))
  const ask = await requestInterrupt(db, {
    tenantId: ref.tenantId,
    runId: ref.runId,
    key: ref.key,
    spec: ref.spec,
  })
  if (!(await parkRun(db, ref.tenantId, ref.runId))) throw new Error('parkOnAsk: did not park')
  return ask
}

/**
 * What a run has recorded, read back as the run pages read it: the row, its events in order, its
 * artifacts, every ask (answered or not) and every typed decision. Throws when there is no run.
 */
export async function readRun(db: AgentsDatabase, tenantId: string, runId: string) {
  const run = await getRun(db, tenantId, runId)
  if (!run) throw new Error(`readRun: no run ${runId}`)
  const [events, artifacts, interrupts, decisions] = await Promise.all([
    listEvents(db, tenantId, runId),
    listArtifacts(db, tenantId, runId),
    listInterrupts(db, tenantId, runId),
    listDecisions(db, tenantId, runId),
  ])
  return { run, events, artifacts, interrupts, decisions }
}

/**
 * Replay a recorded run (a file `pnpm web agent:replay <agent> --record <dir>` wrote) STRICTLY
 * against today's agent, in a fresh organisation, and say whether its version must be bumped: a
 * message ending "bump `meta.version`" when the agent is still at the recorded version but asks
 * its once, decide or interrupt keys in another order, asks a new one or stops asking one. Null
 * when the keys hold, when the recording is of an older version (it is expected to drift), or when
 * no installed agent has the recorded key. Output and model turns are not compared.
 */
export async function recordingVersionProblem(
  env: TestEnv,
  db: AgentsDatabase,
  recordingText: string,
  options: { agents?: AgentDirectory; logger?: Logger } = {}
): Promise<string | null> {
  const recording = parseRunRecording(recordingText)
  const agents = directory(options.agents)
  const agent = agents.get(recording.agentKey)
  if (!agent) return null
  const role = (recording.run.requesterRole ?? 'member') as 'owner' | 'admin' | 'member'
  const { tenant, user } = await createTestTenantWithUser(db, role)
  const result = await replayRun(
    db,
    testHost.config(env),
    env as unknown as RuntimeEnv,
    recordingRunRow(agents, recording, tenant.id, recording.run.requesterRole ? user.id : null),
    agent,
    {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      logger: stepLogger(env, options.logger),
      rows: recording.rows,
    }
  )
  return versionBumpNeeded(recording, agentVersionOf(agent.meta), result)
}
