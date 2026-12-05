/**
 * The targets' hooks, with the database, the model and the runtime replaced: what each hook is
 * handed, when it runs, and where its answer lands in the run's artifacts. Without a hook, the
 * artifacts are what they were. `describeCases`' `skipIf` adds to the suite-wide skip.
 */
import type { EvalCase } from '@rocketflare/kit-contracts/ai/evals'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HarnessContext } from 'vitest-evals'

const calls: string[] = []
const world = {
  db: {
    select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }),
  },
  env: {},
  cfg: {},
  tenantId: 'tenant-1',
  tenantName: 'Case org',
  userId: 'user-1',
  cookie: {},
}
let aguiEvents: unknown[] = []
const enqueued: unknown[] = []

vi.mock('../../src/fixtures', () => ({
  caseWorld: async () => {
    calls.push('world')
    return world
  },
  corpusWorld: async () => world,
  seedHistory: async () => {},
}))
vi.mock('../../src/spend', () => ({
  promptHash: () => 'hash',
  spendSince: () => ({}),
  tenantSpend: async () => ({}),
}))
vi.mock('@rocketflare/kit-core/observability/internal/context', () => ({
  withEvalScope: <T>(fn: () => Promise<T>) => fn(),
}))
vi.mock('@rocketflare/kit-core/observability/logger', () => ({ loggerFor: () => ({}) }))
vi.mock('@rocketflare/kit-core/permissions/internal', () => ({ roleMatrixOf: () => ({}) }))
vi.mock('@rocketflare/kit-testkit/fixtures/entry-points', () => ({
  testHost: { units: [], contracts: {} },
}))
vi.mock('@rocketflare/kit-testkit/fixtures/platform', () => ({ testPlatform: () => ({}) }))
vi.mock('@rocketflare/kit-ai/prompts/internal/registry', () => ({
  getPrompt: async () => ({ effectiveText: 'the prompt' }),
}))
vi.mock('@rocketflare/kit-contracts/ai/chat', async importOriginal => ({
  ...(await importOriginal<typeof import('@rocketflare/kit-contracts/ai/chat')>()),
  conversationSchema: { parse: (value: unknown) => value },
}))
vi.mock('@rocketflare/kit-testkit/fixtures/request', () => ({
  request: async (path: string) => {
    calls.push(`request ${path}`)
    return path === '/api/chat/conversations'
      ? new Response(JSON.stringify({ id: 'conv-1' }), { status: 201 })
      : new Response('stream', { status: 200 })
  },
}))
vi.mock('@rocketflare/kit-testkit/fixtures/ai', () => ({ aguiFrames: async () => aguiEvents }))
vi.mock('@rocketflare/kit-agents/definition', () => ({
  agentOf: () => ({ meta: { promptKey: 'triage' } }),
}))
vi.mock('@rocketflare/kit-agents/runs/internal/runs', () => ({
  enqueueRun: async (_db: unknown, _cfg: unknown, _runs: unknown, args: { input: unknown }) => {
    calls.push('run')
    enqueued.push(args.input)
    return { run: { id: 'run-1' } }
  },
  getRun: async () => ({
    status: 'succeeded',
    input: enqueued.at(-1),
    output: { verdict: 'ok' },
    error: null,
  }),
}))
vi.mock('@rocketflare/kit-agents/runtime/internal/decisions', () => ({
  listDecisions: async () => [],
}))
vi.mock('@rocketflare/kit-agents/runtime/internal/runtime', () => ({
  claimStep: async () => false,
  EXECUTE_RETRIES: 0,
  executeRun: async () => undefined,
  finishStep: async () => {},
}))
vi.mock('@rocketflare/kit-agents/schema', () => ({ agentRunEvents: {} }))
vi.mock('drizzle-orm', async importOriginal => ({
  ...(await importOriginal<typeof import('drizzle-orm')>()),
  and: () => null,
  asc: () => null,
  eq: () => null,
}))

const { agentHarness } = await import('../../src/agent-target')
const { chatHarness, evidenceOf } = await import('../../src/chat-target')
const { caseSkip } = await import('../../src/describe')

function context(): HarnessContext {
  const artifacts = {}
  return {
    artifacts,
    setArtifact: (name, value) => {
      Object.assign(artifacts, { [name]: value })
    },
  }
}

const chatCase = { id: 'q', input: 'How many deals?' } as EvalCase
const agentCase = { id: 'a', input: { dealId: 'from-the-case' } } as unknown as EvalCase

/** A turn that called `crm_list` (answered), `crm_fail` (errored) and `search_knowledge`. */
function turnWithTools() {
  const call = (id: string, name: string, content: string) => [
    { type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name },
    { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: '{"q":"x"}' },
    { type: 'TOOL_CALL_END', toolCallId: id },
    { type: 'TOOL_CALL_RESULT', messageId: `m${id}`, toolCallId: id, content, role: 'tool' },
  ]
  return [
    { type: 'RUN_STARTED', threadId: 't', runId: 'r' },
    ...call('1', 'crm_list', '{"deals":3}'),
    ...call('2', 'search_knowledge', '{"documents":[]}'),
    { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: 'Three.' },
  ]
}

beforeEach(() => {
  calls.length = 0
  enqueued.length = 0
  aguiEvents = turnWithTools()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('chatHarness hooks', () => {
  it('seeds after the tenant exists and before the turn; inspects after, with what seed answered', async () => {
    const seed = vi.fn(async () => {
      calls.push('seed')
      return { seededDeals: 3 }
    })
    const inspect = vi.fn(async () => {
      calls.push('inspect')
      return { dealsAfter: 3 }
    })
    const run = await chatHarness({ seed, inspect }).run(chatCase, context())
    expect(seed).toHaveBeenCalledWith(world, chatCase)
    expect(inspect).toHaveBeenCalledWith(world, { seededDeals: 3 })
    expect(calls).toEqual([
      'world',
      'seed',
      'request /api/chat/conversations',
      'request /api/chat/conversations/conv-1/messages',
      'inspect',
    ])
    expect(run.artifacts?.inspected).toEqual({ dealsAfter: 3 })
  })

  it('adds the results of the evidence tools to retrieved, and keeps them whole', async () => {
    const run = await chatHarness({ evidence: 'crm_' }).run(chatCase, context())
    expect(run.artifacts?.evidence).toEqual(['{"deals":3}'])
    expect(run.artifacts?.retrieved).toEqual([{ title: 'crm_list {"q":"x"}', text: '{"deals":3}' }])
  })

  it('without a hook, the artifacts carry no inspected or evidence key', async () => {
    const run = await chatHarness().run(chatCase, context())
    expect(run.artifacts).not.toHaveProperty('inspected')
    expect(run.artifacts).not.toHaveProperty('evidence')
    expect(run.artifacts?.retrieved).toEqual([])
  })

  it('evidenceOf leaves out an errored call, one with no result and another prefix', () => {
    const { docs, results } = evidenceOf(
      [
        { id: '1', name: 'crm_list', arguments: {}, result: 'ok' },
        { id: '2', name: 'crm_get', arguments: {}, result: 'boom', isError: true },
        { id: '3', name: 'crm_find', arguments: {} },
        { id: '4', name: 'other', arguments: {}, result: 'x' },
      ],
      'crm_'
    )
    expect(results).toEqual(['ok'])
    expect(docs).toEqual([{ title: 'crm_list {}', text: 'ok' }])
  })
})

describe('agentHarness hooks', () => {
  const agents = {} as Parameters<typeof agentHarness>[1]

  it('prepare answers the run input; observe reads after the run, into artifacts.observed', async () => {
    const prepare = vi.fn(async () => {
      calls.push('prepare')
      return { dealId: 'seeded-deal' }
    })
    const observe = vi.fn(async () => {
      calls.push('observe')
      return { flagged: true }
    })
    const run = await agentHarness('triage' as never, agents, { prepare, observe }).run(
      agentCase,
      context()
    )
    expect(prepare).toHaveBeenCalledWith(world, agentCase)
    expect(enqueued).toEqual([{ dealId: 'seeded-deal' }])
    expect(observe).toHaveBeenCalledWith(world, agentCase, { dealId: 'seeded-deal' })
    expect(calls).toEqual(['world', 'prepare', 'run', 'observe'])
    expect(run.artifacts?.observed).toEqual({ flagged: true })
  })

  it('without hooks, the case input runs as it is and nothing is observed', async () => {
    const run = await agentHarness('triage' as never, agents).run(agentCase, context())
    expect(enqueued).toEqual([{ dealId: 'from-the-case' }])
    expect(run.artifacts).not.toHaveProperty('observed')
  })
})

describe('describeCases skipIf', () => {
  it('skips when the suite says so, and otherwise only as the suite-wide check does', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test')
    expect(caseSkip()()).toBe(false)
    expect(caseSkip(() => false)()).toBe(false)
    expect(caseSkip(() => true)()).toBe(true)
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    expect(caseSkip(() => false)()).toBe(true)
  })
})
