// @vitest-fixture-agents
/**
 * The test kit's public doors for three things a domain's tests need and the testing rules tell
 * them to use: a direct upload through the real app (`directUpload` and its steps), the tools an
 * agent run is offered (`buildAgentTools`), and the agent Workflow driven with an agent's body
 * swapped (`createAgentRunWorkflow`, `createFakeWorkflowStep`, `InterruptDeclinedError`). Each is
 * read from `@testkit/integration` or `@testkit/unit`, the entries a unit's test may import.
 */

import { AGENTS } from '@kit-app/api/services/agents/registry'
import { agentRuns, files } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { startRun } from '@rocketflare/kit-testkit/fixtures/agent-runs'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import * as integration from '../../src/integration'
import * as unit from '../../src/unit'

const db = integration.setupTestDatabase()
const original = AGENTS[FIXTURE_AGENT]

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
})

describe('@testkit/integration: directUpload', () => {
  it('uploads through presign, PUT and confirm, and exports the steps', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    const env = integration.createTestEnv()
    const res = await integration.directUpload(env, cookie, 'uploads', {
      name: 'invoice.txt',
      type: 'text/plain',
      bytes: 'An invoice.',
    })
    expect(res.status).toBe(201)
    const rows = await db.select().from(files).where(eq(files.tenantId, tenant.id))
    expect(rows.map(r => r.filename)).toEqual(['invoice.txt'])
    expect(integration.stubs(env).files.objects.has(rows[0]?.key ?? '')).toBe(true)
    expect(typeof integration.createUploadRequest).toBe('function')
    expect(typeof integration.putUpload).toBe('function')
    expect(typeof integration.confirmUploadRequest).toBe('function')
  })
})

describe('@testkit/unit: buildAgentTools', () => {
  it('builds the tools a run is offered, from a built agent tool context', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ctx = unit.makeAgentToolContext({
      db,
      env: integration.createTestEnv(),
      tenantId: tenant.id,
    })
    const tools = await unit.buildAgentTools(ctx)
    expect(tools.length).toBeGreaterThan(0)
    for (const tool of tools) expect(tool.name).toMatch(/\S/)
  })
})

describe('@testkit/integration: the agent Workflow with a swapped body', () => {
  class AgentRunWorkflow extends integration.createAgentRunWorkflow(kit) {}

  async function drive(run: () => Promise<unknown>) {
    AGENTS[FIXTURE_AGENT] = { ...original, run } as typeof original
    const env = integration.createTestEnv()
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { run: row } = await startRun(env, db, {
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'An invoice.' },
      userId: user.id,
    })
    const { step } = integration.createFakeWorkflowStep()
    const workflow = new AgentRunWorkflow(integration.createExecutionContext(), env)
    await workflow.run(
      {
        payload: { runId: row.id, tenantId: tenant.id },
        timestamp: new Date(),
        instanceId: row.id,
        workflowName: 'rocketflare-agent-run',
      },
      step as unknown as Parameters<AgentRunWorkflow['run']>[1]
    )
    const [settled] = await db.select().from(agentRuns).where(eq(agentRuns.id, row.id))
    return settled
  }

  it('runs the swapped body to success', async () => {
    expect(await drive(async () => ({ read: true }))).toMatchObject({ status: 'succeeded' })
  })

  it('settles a declined ask as cancelled, with no error', async () => {
    const settled = await drive(async () => {
      throw new integration.InterruptDeclinedError(crypto.randomUUID(), 'Not ours')
    })
    expect(settled).toMatchObject({ status: 'cancelled', error: null })
  })
})
