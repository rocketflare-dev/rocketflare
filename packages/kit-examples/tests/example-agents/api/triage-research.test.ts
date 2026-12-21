/**
 * `triage-research` end to end over a really-ingested document, with a scripted decisions
 * engine, on all three routes: the screen keeps the passage and the answer cites only kept
 * documents; a screen that keeps nothing answers "not covered" with no model call; an unsure
 * `answerable` escalates to `research-topic`. The `ctx.decide` contract itself is
 * `agent-decisions.test.ts`.
 */

import { EXAMPLE_TRIAGE_RESEARCH_AGENT } from '@rocketflare/kit-examples/example-agents/shared'
import { type AllTables, allTables } from '@rocketflare/kit-sdk/db'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import type { Logger } from '@rocketflare/kit-sdk/types'
import { continueRun, readRun, startRun } from '@rocketflare/kit-testkit/fixtures/agent-runs'
import {
  AiError,
  type DecisionAnswers,
  type DecisionRequest,
  FakeChatClient,
  type FakeScript,
  scriptChatClient,
  scriptDecisions,
} from '@rocketflare/kit-testkit/fixtures/ai'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv, type TestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Decider = (request: DecisionRequest) => DecisionAnswers

const state: { client: FakeChatClient | null; decide: Decider | null; asks: number } = {
  client: null,
  decide: null,
  asks: 0,
}

scriptChatClient(() => state.client)

scriptDecisions(request => {
  state.asks += 1
  if (!state.decide) throw new AiError('auth', 'typesafe', 'no decider scripted')
  return state.decide(request)
})

const db = setupTestDatabase()
/** The kit's tables these assertions read, from the app's schema once the database is opened. */
const tables = new Proxy({} as AllTables, {
  get: (_, name) => allTables(db)[name as keyof AllTables],
})

function _fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

function script(s: FakeScript) {
  const client = new FakeChatClient(s, 'anthropic_compatible')
  state.client = client
  return client
}

/** Every noul at `p`, every choice to `pick` — enough for these tests. */
function answerAll(p: number, pick?: string): Decider {
  return req =>
    Object.fromEntries(
      Object.entries(req.questions).map(([id, q]) => {
        if (q.type === 'noul') {
          return [id, { type: 'noul', noul: p, confidence: Math.abs(2 * p - 1) }]
        }
        if (q.type === 'choice') {
          const options = Object.keys(q.criteria)
          const chosen = pick ?? options[0] ?? ''
          return [
            id,
            {
              type: 'choice',
              choice: chosen,
              probabilities: Object.fromEntries(options.map(o => [o, o === chosen ? 1 : 0])),
              confidence: 1,
            },
          ]
        }
        return [id, { type: 'score', score: 0, probabilities: { '0': 1, '1': 0 }, confidence: 1 }]
      })
    )
}

async function startFor(
  env: TestEnv,
  tenantId: string,
  userId: string,
  agentKey: typeof EXAMPLE_TRIAGE_RESEARCH_AGENT,
  input: unknown
) {
  const { run, ref } = await startRun(env, db, {
    tenantId,
    agentKey,
    input,
    userId,
  })
  const outcome = await continueRun(env, db, ref)
  return { outcome, runId: run.id, tenantId, userId }
}

beforeEach(() => {
  // The runtime resolves the agent's chat client before `run()`; a test that never calls it still needs one.
  state.client = new FakeChatClient([], 'anthropic_compatible')
  state.decide = null
  state.asks = 0
})

describe('triage-research', () => {
  async function tenantWithDocument(env: TestEnv) {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    // Indexed as a unit's ingest is (`ingestDocument`): what `search_knowledge` finds.
    const { documentId } = await ingestDocument(
      {
        db,
        config: testHost.config(env),
        platform: testPlatform(env),
        units: testHost.units,
        contracts: testHost.contracts,
        actor: { kind: 'public' },
      },
      {
        tenantId: tenant.id,
        userId: user.id,
        title: 'Onboarding handbook',
        text: 'Access requests are reviewed by a global admin within two working days.',
        source: 'test',
      }
    )
    const document = { id: documentId }
    return { user, tenant, document }
  }

  const QUESTION = 'How long does an access request take?'

  it('answered: keeps the relevant passage and cites only kept documents', async () => {
    const env = createTestEnv()
    const { user, tenant, document } = await tenantWithDocument(env)
    state.decide = answerAll(0.95)
    const client = script([
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: { answer: 'Two working days.', documentIds: [document.id, 'not-a-real-id'] },
          },
        ],
      },
    ])
    const { outcome, runId } = await startFor(
      env,
      tenant.id,
      user.id,
      EXAMPLE_TRIAGE_RESEARCH_AGENT,
      {
        question: QUESTION,
      }
    )
    expect(outcome.status).toBe('succeeded')
    const output = (await readRun(db, tenant.id, runId)).run?.output
    expect(output).toMatchObject({
      route: 'answered',
      answer: 'Two working days.',
      citations: [{ documentId: document.id, title: 'Onboarding handbook' }],
      kept: 1,
    })
    expect(client.calls).toHaveLength(1)
    // Two decisions: the screen (one request for every passage) and the triage.
    expect((await readRun(db, tenant.id, runId)).decisions.map(d => d.key)).toEqual([
      'relevant',
      'answerable',
    ])
    expect((await readRun(db, tenant.id, runId)).artifacts.map(a => a.key)).toEqual([
      'triage:screen',
    ])
  })

  it('not covered: a screen that keeps nothing answers honestly with no model call', async () => {
    const env = createTestEnv()
    const { user, tenant } = await tenantWithDocument(env)
    state.decide = answerAll(0.05)
    const client = script([])
    const { runId } = await startFor(env, tenant.id, user.id, EXAMPLE_TRIAGE_RESEARCH_AGENT, {
      question: 'What is the office wifi password?',
    })
    expect((await readRun(db, tenant.id, runId)).run?.output).toMatchObject({
      route: 'not_covered',
      citations: [],
      kept: 0,
    })
    expect(client.calls).toHaveLength(0)
    expect(
      await db
        .select()
        .from(tables.agentRunDecisions)
        .where(eq(tables.agentRunDecisions.runId, runId))
    ).toHaveLength(1)
  })

  it('escalated: an unsure answerable hands the case to research-topic', async () => {
    const env = createTestEnv()
    const { user, tenant, document } = await tenantWithDocument(env)
    state.decide = req =>
      'answerable' in req.questions
        ? { answerable: { type: 'noul', noul: 0.55, confidence: 0.1 } }
        : answerAll(0.9)(req)
    const client = script([
      {
        toolUses: [
          {
            name: 'submit_answer',
            input: {
              answer: 'Within two working days.',
              citations: [{ documentId: document.id, title: 'Onboarding handbook' }],
            },
          },
        ],
      },
    ])
    const { outcome, runId } = await startFor(
      env,
      tenant.id,
      user.id,
      EXAMPLE_TRIAGE_RESEARCH_AGENT,
      {
        question: QUESTION,
      }
    )
    expect(outcome.status).toBe('succeeded')
    expect((await readRun(db, tenant.id, runId)).run?.output).toMatchObject({
      route: 'escalated',
      answer: 'Within two working days.',
    })
    // The research agent's own prompt, not this agent's.
    expect(JSON.stringify(client.calls[0]?.system)).not.toContain('already been screened')
  })
})
