// @vitest-fixture-agents
/**
 * The Workflow's step results hold ids and statuses, never free text (#389). Each `step.do`
 * return value is stored by the engine, outside the database's region, so a run's failure
 * sentence (which may quote a provider, a tool or the input) goes to the `agent_runs` row inside
 * the step, and the outcome carries only a code from `RUN_ERROR_CODES`. Driven through the real
 * Workflow class, every recorded step result is checked, not only the last.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import {
  createExecutionContext,
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createFakeWorkflowStep } from '@rocketflare/kit-platform-cloudflare/testing/internal/cloudflare-workers'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import { enqueueRun, getRun } from '../../src/runs/internal/runs'
import { RUN_ERROR_CODES } from '../../src/runtime/internal/runtime'

class AgentRunWorkflow extends createAgentRunWorkflow(kit) {}

const db = setupTestDatabase()
const SECRET_TEXT = 'the customer Ada Lovelace at 12 Example Street'

const originalAgent = AGENTS[FIXTURE_AGENT]
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

function installAgent(run: (ctx: AgentContext) => Promise<unknown>): void {
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, inputSchema: z.any(), outputSchema: z.any() },
    run,
  } as AnyAgentDefinition
}

/** Runs the whole body; answers the final outcome and every value a `step.do` returned. */
async function drive(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: { text: SECRET_TEXT },
    userId: user.id,
  })
  const { step } = createFakeWorkflowStep()
  const results: unknown[] = []
  const recording = {
    ...step,
    do: async (...args: unknown[]) => {
      const value = await (step.do as (...a: unknown[]) => Promise<unknown>)(...args)
      results.push(value)
      return value
    },
  }
  const outcome = await new AgentRunWorkflow(createExecutionContext(), env).run(
    {
      payload: { runId: run.id, tenantId: tenant.id },
      timestamp: new Date(),
      instanceId: run.id,
      workflowName: 'rocketflare-agent-run',
    },
    recording as unknown as Parameters<AgentRunWorkflow['run']>[1]
  )
  return { outcome, results, row: await getRun(db, tenant.id, run.id) }
}

const ALLOWED_KEYS = new Set(['runId', 'status', 'errorCode', 'interruptIds'])

function assertIdsAndStatuses(value: unknown): void {
  if (typeof value === 'boolean') return
  expect(value).toBeTypeOf('object')
  for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
    expect(ALLOWED_KEYS.has(key), `step result field ${key}`).toBe(true)
    if (key === 'errorCode') expect(RUN_ERROR_CODES).toContain(field)
  }
  expect(JSON.stringify(value)).not.toContain(SECRET_TEXT)
}

describe('agent run outcome', () => {
  it('a failed run returns a code from every step, and its sentence is on the row', async () => {
    installAgent(async ctx => {
      throw new Error(`could not process ${(ctx.input as { text: string }).text}`)
    })
    const { outcome, results, row } = await drive(createTestEnv())
    expect(outcome).toEqual({ runId: row?.id, status: 'failed', errorCode: 'agent_failed' })
    for (const result of results) assertIdsAndStatuses(result)
    expect(row?.status).toBe('failed')
    expect(row?.error).toContain(SECRET_TEXT)
  })

  it('a succeeded run returns no error code', async () => {
    installAgent(async () => ({ ok: true }))
    const { outcome, results } = await drive(createTestEnv())
    expect(outcome).toEqual({ runId: outcome.runId, status: 'succeeded' })
    for (const result of results) assertIdsAndStatuses(result)
  })
})
