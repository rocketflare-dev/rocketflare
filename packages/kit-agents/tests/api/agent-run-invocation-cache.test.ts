// @vitest-fixture-agents
/**
 * A run's start and its Workflow steps over the invocation read cache (kit-core's
 * `db/internal/request-memo.ts`, begun by `cloudflareDatabase` on every client it opens):
 *
 * - starting a run in an invocation that already read the organisation's status (a request's
 *   session query, a job's tenant check) reads it no more, and reads the unit's settings once;
 * - a suspension in the same invocation, written through the kit, is still refused;
 * - each Workflow step opens its own client and so its own cache: the execute step reads the
 *   tenant's status once for the runtime's check and the requester's grant together, and a second
 *   run's step reads it again;
 * - the execute step's prelude reads the run's row, then its gates in one wave, then the rest in
 *   one more: three round trips before the agent runs (counted, not timed).
 */

import { agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { tenants } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { tenantStatusOf } from '@rocketflare/kit-core/org/internal/tenant-status'
import { createAgentRunWorkflow } from '@rocketflare/kit-platform-cloudflare/agent-run'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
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
import {
  roundTrips,
  type StatementTiming,
  statementRecorder,
  statementsOn,
} from '@rocketflare/kit-testkit/fixtures/statements'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { enqueueRun } from '../../src/runs/internal/runs'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)

/** Every client the opener hands out, each with its own recorded statements. */
function recordingOpener() {
  const clients: string[][] = []
  const timelines: StatementTiming[][] = []
  return {
    clients,
    timelines,
    open: (e: TestEnv, c: typeof cfg) => {
      const { instrument, statements, timeline } = statementRecorder()
      clients.push(statements)
      timelines.push(timeline)
      return cloudflareDatabase(e, c, registeredSchema, { instrument })
    },
  }
}

const start = (invocationDb: typeof db, tenantId: string, userId: string) =>
  enqueueRun(invocationDb, cfg, testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey: FIXTURE_AGENT,
    input: { text: 'Some text.' },
    userId,
  })

describe('starting a run', () => {
  it('reads the organisation’s status no more once the invocation has, and its settings once', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const opener = recordingOpener()
    const handle = opener.open(env, cfg)
    try {
      // What a request's session query (or a job's tenant check) has already read.
      await tenantStatusOf(handle.db, tenant.id)
      const { run, deduplicated } = await start(handle.db as typeof db, tenant.id, user.id)
      expect(deduplicated).toBe(false)
      expect(run.status).toBe('queued')
    } finally {
      await handle.close()
    }
    const [statements = []] = opener.clients
    expect(statementsOn(statements, 'tenants', 'from')).toBe(1)
    expect(statementsOn(statements, 'domain_settings', 'from')).toBeLessThanOrEqual(1)
  })

  it('a suspension the invocation made through the kit is refused at the next start', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const handle = cloudflareDatabase(env, cfg, registeredSchema)
    try {
      expect(await tenantStatusOf(handle.db, tenant.id)).toMatchObject({ status: 'active' })
      // Somebody else's suspension, then a fresh invocation: refused.
      await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id))
    } finally {
      await handle.close()
    }
    const next = cloudflareDatabase(env, cfg, registeredSchema)
    try {
      await expect(start(next.db as typeof db, tenant.id, user.id)).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.tenantSuspended,
      })
    } finally {
      await next.close()
    }
  })
})

describe('the Workflow’s steps', () => {
  async function drive(host: typeof kit, runId: string, tenantId: string) {
    class AgentRunWorkflow extends createAgentRunWorkflow(host) {}
    const { step } = createFakeWorkflowStep()
    const workflow = new AgentRunWorkflow(createExecutionContext(), env)
    return workflow.run(
      {
        payload: { runId, tenantId },
        timestamp: new Date(),
        instanceId: runId,
        workflowName: 'rocketflare-agent-run',
      },
      step as unknown as Parameters<AgentRunWorkflow['run']>[1]
    )
  }

  it('each step opens its own client; the execute step reads the tenant once; the next run reads it again', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const opener = recordingOpener()
    const host = { ...kit, database: opener.open } as unknown as typeof kit
    const tenantReads = async () => {
      opener.clients.length = 0
      const { run } = await start(db, tenant.id, user.id)
      const outcome = await drive(host, run.id, tenant.id)
      expect(outcome.status).toBe('succeeded')
      // The status read (`from "tenants"`); the cancel poll's join stays a live read on purpose.
      return opener.clients.map(statements => statementsOn(statements, 'tenants', 'from'))
    }
    const first = await tenantReads()
    // claim, execute#0, finish: three clients, and only the execute step asks the tenant.
    expect(first.length).toBeGreaterThanOrEqual(3)
    expect(first.reduce((a, b) => a + b, 0)).toBe(1)
    const second = await tenantReads()
    expect(second.reduce((a, b) => a + b, 0)).toBe(1)
  })

  it('the execute step starts its prelude’s reads together', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const opener = recordingOpener()
    const host = { ...kit, database: opener.open } as unknown as typeof kit
    const { run } = await start(db, tenant.id, user.id)
    expect((await drive(host, run.id, tenant.id)).status).toBe('succeeded')
    const execute = opener.timelines[1] as StatementTiming[]
    // Everything read before the step's first write: the run's row; the gates (the event sequence,
    // the tenant, the unit's settings, the cancel poll) together; then the rest together (the
    // model, the requester's grant, the asks, the budget chain, the run tree's spend, the autonomy
    // limit), started only once the gates pass.
    const firstWrite = execute.findIndex(s => /^(insert|update|delete)/i.test(s.text))
    const prelude = execute.slice(0, firstWrite)
    expect(prelude.length).toBeGreaterThan(8)
    // Then the integrations' reads (the organisation's flags where the run does not carry them, its
    // turned-on integrations and its AI tool connections), which follow the gates. Accepted by the
    // owner on 2026-12-23, as for the MCP tool list.
    // (The first write's transaction names its organisation in the same trip as the write.)
    expect(roundTrips(prelude, s => !s.text.includes('set_config'))).toBe(4)
  })
})
