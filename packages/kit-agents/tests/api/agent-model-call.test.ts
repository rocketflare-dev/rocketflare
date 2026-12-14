// @vitest-fixture-agents
/**
 * An agent's `meta.modelCall` and a call's own `ModelCallOptions`, through the real runtime
 * (`executeRun`, `finishStep`) and database, with `OBSERVABILITY_CAPTURE_CONTENT=true`:
 *
 * - a strict agent resolves its model strictly (`requireConfigured` too, when declared), every
 *   request its loop makes carries `privacy: 'strict'` and its temperature, and NO span of the
 *   run in `ai_spans` holds content — the step, the model call, the tool — nor the root
 *   `finishStep` records; its settled run's journal (`agent_run_turns`) is gone. A standard agent's
 *   run (the control) keeps both, as before;
 * - a call can only tighten its agent: a loop asking `standard` inside a strict agent stays strict;
 * - a strict agent whose chain lands on nothing it may use settles failed with the resolver's
 *   sentence at its first model call (the lazy 503 a run with no provider meets);
 * - `ctx.decide` passes a call's options to the engine choice (`requireConfigured`, `privacy`) and
 *   to the engine's request (`temperature`), merged over the agent's, and a strict decision's span
 *   holds no state.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRunTurns } from '@kit-app/db/schema'
import { AiNotConfiguredError } from '@rocketflare/kit-ai/models/internal/errors'
import type { ResolveDecisionsOptions } from '@rocketflare/kit-ai/models/internal/resolve'
import {
  overrideResolveChatForTests,
  overrideResolveDecisionsForTests,
  type ResolveOptions,
} from '@rocketflare/kit-ai/models/internal/resolve'
import type { ChatClient } from '@rocketflare/kit-ai/models/types'
import { runToolLoop, type Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type { ModelCallOptions } from '@rocketflare/kit-contracts/ai/config'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import { aiSpans } from '@rocketflare/kit-core/schema'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { FakeChatClient, type FakeScript } from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentContext, AnyAgentDefinition } from '../../src/definition'
import { enqueueRun, getRun } from '../../src/runs/internal/runs'
import { claimStep, executeRun, finishStep } from '../../src/runtime/internal/runtime'

const SECRET = 'SECRET-c0ffee private words'

const state: {
  client: ChatClient | null
  resolveOptions: ResolveOptions[]
  refuse: AiNotConfiguredError | null
} = {
  client: null,
  resolveOptions: [],
  refuse: null,
}

overrideResolveChatForTests(async (_tenantId, options) => {
  state.resolveOptions.push(options)
  if (state.refuse) throw state.refuse
  return {
    client: state.client as ChatClient,
    provider: 'anthropic' as const,
    model: 'claude-sonnet-4-5',
    source: 'tenant' as const,
    billedToPlatform: false,
    maxOutputTokens: 2048,
  }
})

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

const originalAgent = AGENTS[FIXTURE_AGENT]

function installAgent(
  run: (ctx: AgentContext) => Promise<unknown>,
  modelCall?: ModelCallOptions
): AnyAgentDefinition {
  const agent = {
    meta: {
      ...originalAgent.meta,
      inputSchema: z.any(),
      outputSchema: z.any(),
      ...(modelCall && { modelCall }),
    },
    run,
  } as AnyAgentDefinition
  AGENTS[FIXTURE_AGENT] = agent
  return agent
}

function script(turns: FakeScript) {
  const client = new FakeChatClient(turns, 'anthropic')
  state.client = client
  return client
}

const captureEnv = () => createTestEnv({ OBSERVABILITY_CAPTURE_CONTENT: 'true' })

async function runOnce(env: TestEnv) {
  const { user, tenant } = await createTestTenantWithUser(db, 'member')
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId: tenant.id,
    agentKey: FIXTURE_AGENT,
    input: { text: SECRET },
    userId: user.id,
  })
  const params = { runId: run.id, tenantId: tenant.id }
  expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
    true
  )
  const outcome = await executeRun(db, loadConfig(env), env, fakeLogger(), params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
  await finishStep(db, testPlatform(env), fakeLogger(), params, outcome, {
    cfg: loadConfig(env),
    roles: kitRoles,
    privacyOf: key => agentDirectory.get(key)?.meta.modelCall?.privacy,
  })
  return { params, outcome }
}

const lookup: Tool<{ q: string }> = {
  name: 'lookup',
  egress: false,
  description: 'read',
  schema: z.object({ q: z.string() }),
  handler: async input => `found ${input.q} ${SECRET}`,
}
const answer: Tool<{ answer: string }> = {
  name: 'answer',
  egress: false,
  description: 'terminal',
  schema: z.object({ answer: z.string() }),
}

/** A tool loop over the run's journal: one lookup, then the answer. */
function loopAgent(callPrivacy?: 'standard' | 'strict') {
  return async (ctx: AgentContext) => {
    const loop = await runToolLoop(ctx.chat.client, {
      model: ctx.chat.model,
      system: `system ${SECRET}`,
      messages: [{ role: 'user', content: `question ${SECRET}` }],
      tools: [lookup as Tool, answer as Tool],
      journal: ctx.journal,
      admission: ctx.admission,
      ...(callPrivacy && { privacy: callPrivacy }),
    })
    return loop.terminalInput
  }
}

const loopScript = (): FakeScript => [
  { toolUses: [{ id: 'call-1', name: 'lookup', input: { q: 'x' } }] },
  { toolUses: [{ id: 'call-2', name: 'answer', input: { answer: `the ${SECRET}` } }] },
]

const spansOf = (runId: string) => db.select().from(aiSpans).where(eq(aiSpans.runId, runId))
const turnsOf = (runId: string) =>
  db.select().from(agentRunTurns).where(eq(agentRunTurns.runId, runId))

beforeEach(() => {
  state.resolveOptions = []
  state.refuse = null
})

afterEach(() => {
  AGENTS[FIXTURE_AGENT] = originalAgent
  overrideResolveDecisionsForTests(null)
})

describe("an agent's meta.modelCall", () => {
  it('standard (the control): content captured on its spans, its journal kept', async () => {
    installAgent(loopAgent())
    const client = script(loopScript())
    const { params, outcome } = await runOnce(captureEnv())
    expect(outcome.status).toBe('succeeded')
    expect(client.calls[0]).not.toHaveProperty('privacy')
    expect(state.resolveOptions[0]).not.toHaveProperty('privacy')
    expect(JSON.stringify(await spansOf(params.runId))).toContain(SECRET)
    expect((await turnsOf(params.runId)).length).toBeGreaterThan(0)
  })

  it('strict: every request strict with its temperature, no content on any span, no journal once settled', async () => {
    installAgent(loopAgent(), { privacy: 'strict', requireConfigured: true, temperature: 0.1 })
    const client = script(loopScript())
    const { params, outcome } = await runOnce(captureEnv())
    expect(outcome.status).toBe('succeeded')
    expect(state.resolveOptions[0]).toMatchObject({ privacy: 'strict', requireConfigured: true })
    expect(client.calls).toHaveLength(2)
    for (const call of client.calls) {
      expect(call).toMatchObject({ privacy: 'strict', requireConfigured: true, temperature: 0.1 })
    }
    const spans = await spansOf(params.runId)
    expect(spans.map(s => s.kind)).toEqual(expect.arrayContaining(['llm', 'tool']))
    expect(spans.some(s => s.parentSpanId === null)).toBe(true) // the root, from finishStep
    for (const span of spans) expect(span.content).toBeNull()
    expect(JSON.stringify(spans)).not.toContain(SECRET)
    expect(await turnsOf(params.runId)).toEqual([])
    // The run's own record (its output) is the app's data, and stays.
    expect((await getRun(db, params.tenantId, params.runId))?.output).toEqual({
      answer: `the ${SECRET}`,
    })
  })

  it('a call cannot loosen its agent: standard inside a strict agent stays strict', async () => {
    installAgent(loopAgent('standard'), { privacy: 'strict' })
    const client = script(loopScript())
    await runOnce(captureEnv())
    for (const call of client.calls) expect(call.privacy).toBe('strict')
  })

  it("a strict call in a standard agent is strict for that loop's requests and spans", async () => {
    installAgent(loopAgent('strict'))
    const client = script(loopScript())
    const { params } = await runOnce(captureEnv())
    for (const call of client.calls) expect(call.privacy).toBe('strict')
    const llm = (await spansOf(params.runId)).filter(s => s.kind === 'llm')
    expect(llm).toHaveLength(2)
    for (const span of llm) expect(span.content).toBeNull()
  })

  it('nothing it may use: the run fails at its first model call with the sentence', async () => {
    installAgent(loopAgent(), { privacy: 'strict' })
    script(loopScript())
    state.refuse = new AiNotConfiguredError('chat', 'strict_privacy')
    const { params, outcome } = await runOnce(captureEnv())
    expect(outcome.status).toBe('failed')
    expect((await getRun(db, params.tenantId, params.runId))?.error).toMatch(/strict privacy/)
  })
})

describe('ctx.decide with model options', () => {
  function recordingDecisions() {
    const resolved: ResolveDecisionsOptions[] = []
    const asked: Record<string, unknown>[] = []
    overrideResolveDecisionsForTests(async (_tenantId, options) => {
      resolved.push(options)
      return {
        client: {
          provider: 'typesafe',
          method: 'typesafe',
          ask: async (_request, opts) => {
            asked.push({ ...opts })
            return {
              answers: { q: { type: 'noul', noul: 0.9, confidence: 0.8 } },
              usage: { inputTokens: 1, outputTokens: 1 },
              model: 'jev-1',
            }
          },
        },
        provider: 'typesafe',
        model: 'jev-latest',
        method: 'typesafe',
        source: 'tenant',
      }
    })
    return { resolved, asked }
  }

  const question = {
    state: { text: SECRET },
    questions: { q: { type: 'noul' as const, instructions: 'Is it private?' } },
  }

  it("a call's options reach the engine choice and its request, over the agent's", async () => {
    const { resolved, asked } = recordingDecisions()
    installAgent(
      async ctx => {
        await ctx.decide('plain', question)
        await ctx.decide('strict', question, { privacy: 'strict', temperature: 0 })
        return { ok: true }
      },
      { requireConfigured: true }
    )
    script([{ text: 'unused' }])
    const { params, outcome } = await runOnce(captureEnv())
    expect(outcome.status).toBe('succeeded')
    // One engine per option set: the agent's requireConfigured on both, strict on the second.
    expect(resolved.map(r => [r.privacy, r.requireConfigured])).toEqual([
      [undefined, true],
      ['strict', true],
    ])
    expect(asked[0]).toMatchObject({ model: 'jev-latest', requireConfigured: true })
    expect(asked[1]).toMatchObject({ privacy: 'strict', requireConfigured: true, temperature: 0 })
    const spans = await spansOf(params.runId)
    const plain = spans.find(s => s.name === 'decide plain')
    const strict = spans.find(s => s.name === 'decide strict')
    expect(JSON.stringify(plain?.content)).toContain(SECRET)
    expect(strict).toBeDefined()
    expect(strict?.content).toBeNull()
  })
})
