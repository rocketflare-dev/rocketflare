// @vitest-fixture-agents
/**
 * The agent runtime's model-call rows under a step retry, on the fixture agent
 * (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) given a body that makes one forced tool
 * call: a call that fails closes its own row as an error, and the retried attempt records a row
 * of its own, never paired with the first. An example agent's own steps, events and approvals are
 * its example's tests, in `packages/kit-examples`.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import { callStructuredTool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { continueRun, readRun, startRun } from '@rocketflare/kit-testkit/fixtures/agent-runs'
import {
  AiError,
  FakeChatClient,
  type FakeScript,
  scriptChatClient,
} from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'

const state: { client: ChatClient | null } = { client: null }

scriptChatClient(() => state.client)

const db = setupTestDatabase()

const SUBMIT = 'submit_answer'
const TOOL_TURN = {
  toolUses: [{ name: SUBMIT, input: { answer: 'Volcanoes erupt.' } }],
  usage: { inputTokens: 33, outputTokens: 12 },
}

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

function script(s: FakeScript) {
  state.client = new FakeChatClient(s, 'anthropic_compatible')
}

/** The fixture agent, made to ask the model once for its answer through one forced tool call. */
const originalAgent = AGENTS[FIXTURE_AGENT]
beforeEach(() => {
  state.client = null
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...originalAgent.meta, outputSchema: z.any() },
    run: async (ctx: AgentContext<{ text: string }>) =>
      callStructuredTool(ctx.chat.client, {
        model: ctx.chat.model,
        maxTokens: ctx.chat.maxOutputTokens,
        system: await ctx.prompt(),
        messages: [{ role: 'user', content: ctx.input.text }],
        tool: {
          name: SUBMIT,
          description: 'Submit the answer. Call exactly once.',
          schema: z.object({ answer: z.string() }),
        },
      }),
  } as AnyAgentDefinition
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
})

describe('model-call rows across a step retry', () => {
  it('a model call that fails closes its row as an error; the retry records its own', async () => {
    const env = createTestEnv()
    script([{ error: new AiError('unavailable', 'anthropic_compatible', 'overloaded') }, TOOL_TURN])
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const { ref: params } = await startRun(env, db, {
      agents: agentDirectory,
      tenantId: tenant.id,
      agentKey: FIXTURE_AGENT,
      input: { text: 'Volcanoes erupt.' },
      userId: user.id,
    })
    // The step retry, as Workflows runs it: the same round again, `run.attempt` unchanged.
    await expect(
      continueRun(env, db, params, { agents: agentDirectory, logger: fakeLogger() })
    ).rejects.toThrow('overloaded')
    expect(
      (await continueRun(env, db, params, { agents: agentDirectory, logger: fakeLogger() })).status
    ).toBe('succeeded')

    const rows = (await readRun(db, tenant.id, params.runId)).events
      .filter(
        e =>
          (e.type === 'tool.start' || e.type === 'tool.end') &&
          (e.data as { kind?: string }).kind === 'model'
      )
      .map(e => {
        const d = e.data as { toolCallId: string; isError?: boolean; result?: { error?: string } }
        return [e.type, d.toolCallId, d.isError ?? false, d.result?.error]
      })
    // Every start has its end — the failed one too — and the retry's id never pairs with the
    // first invocation's.
    const [failed, retried] = [rows[0]?.[1], rows[2]?.[1]]
    expect(failed).not.toBe(retried)
    expect(rows).toEqual([
      ['tool.start', failed, false, undefined],
      ['tool.end', failed, true, expect.stringContaining('did not answer')],
      ['tool.start', retried, false, undefined],
      ['tool.end', retried, false, undefined],
    ])
  })
})
