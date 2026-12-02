/**
 * Every request the CLI's commands send, and what each does on an error status, pinned per
 * command: the method, the path with its query, the body, and the exit code, message, code and
 * hint a 401, a 403, a 404, a 500 and an unreachable server end in (`.claude/rules/cli.md`, exit
 * codes). The commands build their requests from the route contracts
 * (`@rocketflare/shared/routes/*`); these pins hold the wire unchanged by that, and by any later
 * change to a contract a command calls.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FetchLike } from '../src/api'
import { runActivityList } from '../src/commands/activity'
import {
  runAgentRunsList,
  runAgentsInspect,
  runAgentsInventory,
  runAgentsList,
  runAgentsRun,
} from '../src/commands/agents'
import { runAuditExport, runAuditList } from '../src/commands/agents-audit'
import { runDocsIngest, runDocsList, runDocsRetry, runDocsSearch } from '../src/commands/docs'
import { runEvalsPromote } from '../src/commands/evals'
import { runFactsReview, runFactsSettle } from '../src/commands/facts'
import { runFeaturesList } from '../src/commands/features'
import { runFeedbackList } from '../src/commands/feedback'
import { runGroupGrants, runGroupMembers, runGroupsList } from '../src/commands/groups'
import { runKeysList } from '../src/commands/keys'
import { runMembersList } from '../src/commands/members'
import { runStatus } from '../src/commands/status'
import { runTracesList, runTracesShow } from '../src/commands/traces'
import { runWhoami } from '../src/commands/whoami'
import type { CommandContext } from '../src/context'
import { captureError, jsonResponse, TEST_KEY, tempStore, testContext } from './helpers'

const RUN_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const DOC_ID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'
const GROUP_ID = 'cccccccc-dddd-4eee-8fff-000000000000'
const FACT_ID = 'dddddddd-eeee-4fff-8000-111111111111'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rocketflare-cli-pins-'))
  await writeFile(join(dir, 'one.json'), '{"leadId":"l-1"}')
  await writeFile(join(dir, 'many.jsonl'), '{"q":1}\n\n{"q":2}\n')
  await writeFile(join(dir, 'notes.md'), '# Notes\nHello.')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

/** One wire request, as the server sees it: method, path with its query, JSON body. */
interface Sent {
  method: string
  path: string
  body?: unknown
}

interface Case {
  name: string
  run: (ctx: CommandContext) => Promise<unknown>
  /** What the command sends first; a failing first request is the one these pins answer. */
  sends: Sent
}

const CASES: Case[] = [
  { name: 'status', run: runStatus, sends: { method: 'GET', path: '/api/health' } },
  { name: 'whoami', run: runWhoami, sends: { method: 'GET', path: '/api/me' } },
  {
    name: 'members list --page 2 --page-size 5',
    run: ctx => runMembersList(ctx, { page: 2, pageSize: 5 }),
    sends: { method: 'GET', path: '/api/members?page=2&pageSize=5' },
  },
  { name: 'keys list', run: runKeysList, sends: { method: 'GET', path: '/api/keys' } },
  {
    name: 'activity list --type member.invited --page 3',
    run: ctx => runActivityList(ctx, { type: 'member.invited', page: 3 }),
    sends: { method: 'GET', path: '/api/activity?page=3&type=member.invited' },
  },
  { name: 'features list', run: runFeaturesList, sends: { method: 'GET', path: '/api/features' } },
  {
    name: 'feedback list --rating down --target message',
    run: ctx => runFeedbackList(ctx, { rating: 'down', target: 'message' }),
    sends: { method: 'GET', path: '/api/feedback?rating=down&target=message' },
  },
  { name: 'groups list', run: runGroupsList, sends: { method: 'GET', path: '/api/groups' } },
  {
    name: 'groups members <id>',
    run: ctx => runGroupMembers(ctx, GROUP_ID),
    sends: { method: 'GET', path: `/api/groups/${GROUP_ID}` },
  },
  {
    name: 'groups grants',
    run: runGroupGrants,
    sends: { method: 'GET', path: '/api/domain-grants' },
  },
  { name: 'agents list', run: runAgentsList, sends: { method: 'GET', path: '/api/agents' } },
  {
    name: 'agents inventory',
    run: runAgentsInventory,
    sends: { method: 'GET', path: '/api/agents/inventory' },
  },
  {
    name: 'agents run --input --subject',
    run: ctx =>
      runAgentsRun(ctx, 'example-sales.qualify-lead', {
        input: join(dir, 'one.json'),
        subject: 'example-sales:leads:l-1',
      }),
    sends: {
      method: 'POST',
      path: '/api/agents/runs',
      body: {
        agentKey: 'example-sales.qualify-lead',
        input: { leadId: 'l-1' },
        subject: { type: 'example-sales:leads', id: 'l-1' },
      },
    },
  },
  {
    name: 'agents run --batch',
    run: ctx => runAgentsRun(ctx, 'research-topic', { batch: join(dir, 'many.jsonl') }),
    sends: {
      method: 'POST',
      path: '/api/agents/runs/batch',
      body: { agentKey: 'research-topic', inputs: [{ q: 1 }, { q: 2 }] },
    },
  },
  {
    name: 'agents runs list (every filter)',
    run: ctx =>
      runAgentRunsList(ctx, {
        agent: 'research-topic',
        status: 'failed',
        batch: 'b-1',
        parent: RUN_ID,
        domain: 'core',
        since: '2026-12-01',
        agentVersion: 2,
        subject: 'example-sales:leads:l-1',
        page: 2,
        pageSize: 10,
      }),
    sends: {
      method: 'GET',
      path:
        '/api/agents/runs?agentKey=research-topic&status=failed&batchId=b-1' +
        `&parentRunId=${RUN_ID}&domain=core&since=2026-12-01&agentVersion=2` +
        '&subjectType=example-sales%3Aleads&subjectId=l-1&page=2&pageSize=10',
    },
  },
  {
    name: 'agents runs list --subject <type>',
    run: ctx => runAgentRunsList(ctx, { subject: 'example-sales:leads' }),
    sends: { method: 'GET', path: '/api/agents/runs?subjectType=example-sales%3Aleads' },
  },
  {
    name: 'agents inspect <runId>',
    run: ctx => runAgentsInspect(ctx, RUN_ID),
    sends: { method: 'GET', path: `/api/agents/runs/${RUN_ID}/timeline` },
  },
  {
    name: 'agents inspect <an id needing encoding>',
    run: ctx => runAgentsInspect(ctx, 'a b/c'),
    sends: { method: 'GET', path: '/api/agents/runs/a%20b%2Fc/timeline' },
  },
  {
    name: 'agents audit export --from --type --run',
    run: ctx => runAuditExport(ctx, { from: '2026-11-01', type: 'tool.called', run: RUN_ID }),
    sends: {
      method: 'GET',
      path: `/api/agents/audit/export?from=2026-11-01&type=tool.called&runId=${RUN_ID}`,
    },
  },
  {
    name: 'agents audit list',
    run: ctx => runAuditList(ctx, {}),
    sends: { method: 'GET', path: '/api/agents/audit/export?limit=50' },
  },
  {
    name: 'traces list (every filter)',
    run: ctx =>
      runTracesList(ctx, {
        agent: 'chat',
        status: 'error',
        runId: RUN_ID,
        conversation: 'c-1',
        since: '2026-12-01T00:00:00Z',
        page: 1,
        pageSize: 20,
      }),
    sends: {
      method: 'GET',
      path:
        `/api/traces?page=1&pageSize=20&agent=chat&status=error&runId=${RUN_ID}` +
        '&conversationId=c-1&since=2026-12-01T00%3A00%3A00Z',
    },
  },
  {
    name: 'traces show <id>',
    run: ctx => runTracesShow(ctx, 'trace/1'),
    sends: { method: 'GET', path: '/api/traces/trace%2F1' },
  },
  {
    name: 'docs list --status failed',
    run: ctx => runDocsList(ctx, { status: 'failed' }),
    sends: { method: 'GET', path: '/api/ai/documents?status=failed' },
  },
  {
    name: 'docs search --limit --document',
    run: ctx => runDocsSearch(ctx, '  refunds  ', { limit: 3, document: DOC_ID }),
    sends: {
      method: 'POST',
      path: '/api/ai/documents/search',
      body: { query: 'refunds', limit: 3, documentId: DOC_ID },
    },
  },
  {
    name: 'docs ingest <file> --source',
    run: ctx => runDocsIngest(ctx, join(dir, 'notes.md'), { source: 'wiki' }),
    sends: {
      method: 'POST',
      path: '/api/ai/documents/ingest',
      body: { title: 'notes', text: '# Notes\nHello.', source: 'wiki' },
    },
  },
  {
    name: 'docs retry <id>',
    run: ctx => runDocsRetry(ctx, DOC_ID),
    sends: { method: 'POST', path: `/api/ai/documents/${DOC_ID}/retry` },
  },
  {
    name: 'facts review --mine --kind fact',
    run: ctx => runFactsReview(ctx, { mine: true, kind: 'fact', page: 2 }),
    sends: { method: 'GET', path: '/api/knowledge/review?mine=true&kind=fact&page=2' },
  },
  {
    name: 'facts prefer <id>',
    run: ctx => runFactsSettle(ctx, 'prefer', FACT_ID),
    sends: {
      method: 'POST',
      path: `/api/knowledge/facts/${FACT_ID}/review`,
      body: { action: 'prefer' },
    },
  },
  {
    name: 'evals promote <id> --run',
    run: ctx => runEvalsPromote(ctx, RUN_ID, { dataset: 'pins', dir, run: true, yes: true }),
    sends: { method: 'GET', path: `/api/evals/export?runId=${RUN_ID}` },
  },
]

type Answer = number | 'network'

/** A fetch answering every request with `answer`, and the requests it saw. */
function answering(answer: Answer) {
  const sent: Sent[] = []
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input)
    sent.push({
      method: init.method ?? 'GET',
      path: `${url.pathname}${url.search}`,
      ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) } : {}),
    })
    if (answer === 'network') throw new TypeError('fetch failed')
    return jsonResponse(
      { error: `refused with ${answer}`, statusCode: answer, code: `code_${answer}` },
      answer
    )
  }
  return { fetch, sent }
}

/** What each answer ends in: exit code, message, code and hint. */
const OUTCOMES: Record<string, { answer: Answer; exitCode: number; hint?: string }> = {
  '401': { answer: 401, exitCode: 2, hint: 'Run `rocketflare login` to authenticate.' },
  '403': { answer: 403, exitCode: 3, hint: 'Your role in this tenant does not allow that.' },
  '404': { answer: 404, exitCode: 1 },
  '500': { answer: 500, exitCode: 1 },
}

async function contextFor(fetch: FetchLike) {
  const { store, cleanup } = await tempStore({
    ROCKETFLARE_API_KEY: TEST_KEY,
    ROCKETFLARE_URL: 'http://api.test',
  })
  const { ctx } = await testContext({ store, fetch })
  return { ctx, cleanup }
}

describe('each command sends its request, and ends an error status in its exit code', () => {
  for (const c of CASES) {
    for (const [label, outcome] of Object.entries(OUTCOMES)) {
      it(`${c.name}: ${label} → exit ${outcome.exitCode}`, async () => {
        const { fetch, sent } = answering(outcome.answer)
        const { ctx, cleanup } = await contextFor(fetch)
        try {
          const error = await captureError(c.run(ctx))
          // `evals promote` without `--run` would retry a 404 as a run: with `--run` it sends one.
          expect(sent[0]).toEqual(c.sends)
          expect({
            exitCode: error.exitCode,
            message: error.message,
            code: error.code,
            hint: error.hint,
          }).toEqual({
            exitCode: outcome.exitCode,
            message: `refused with ${label}`,
            code: `code_${label}`,
            hint: outcome.hint,
          })
        } finally {
          await cleanup()
        }
      })
    }
    it(`${c.name}: the server unreachable → exit 1, network_error`, async () => {
      const { fetch, sent } = answering('network')
      const { ctx, cleanup } = await contextFor(fetch)
      try {
        const error = await captureError(c.run(ctx))
        expect(sent[0]).toEqual(c.sends)
        expect({ exitCode: error.exitCode, code: error.code, message: error.message }).toEqual({
          exitCode: 1,
          code: 'network_error',
          message: 'Could not reach http://api.test (fetch failed)',
        })
      } finally {
        await cleanup()
      }
    })
  }
})

/** A fetch answering by path: a status, or a JSON body with 200. */
function byPath(answers: Record<string, number | object>) {
  const sent: string[] = []
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input)
    sent.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`)
    const answer = answers[url.pathname]
    if (answer === undefined || typeof answer === 'number') {
      const status = answer ?? 404
      return jsonResponse({ error: `refused with ${status}`, statusCode: status }, status)
    }
    return jsonResponse(answer)
  }
  return { fetch, sent }
}

const ME = {
  id: '99999999-8888-4777-8666-555555555555',
  email: 'ada@example.com',
  name: 'Ada',
  isGlobalAdmin: false,
}

describe('the statuses a command branches on', () => {
  it('whoami: /api/tenant 401 fails the command with exit 2', async () => {
    const { fetch } = byPath({ '/api/me': ME, '/api/tenant': 401 })
    const { ctx, cleanup } = await contextFor(fetch)
    try {
      expect((await captureError(runWhoami(ctx))).exitCode).toBe(2)
    } finally {
      await cleanup()
    }
  })

  it('whoami: /api/tenant 500 falls back to the stored tenant', async () => {
    const { fetch, sent } = byPath({ '/api/me': ME, '/api/tenant': 500 })
    const { ctx, cleanup } = await contextFor(fetch)
    try {
      await runWhoami(ctx)
      expect(sent).toEqual(['GET /api/me', 'GET /api/tenant'])
    } finally {
      await cleanup()
    }
  })

  it('evals promote: a 404 for the message tries the id as a run', async () => {
    const { fetch, sent } = byPath({})
    const { ctx, cleanup } = await contextFor(fetch)
    try {
      const error = await captureError(
        runEvalsPromote(ctx, RUN_ID, { dataset: 'pins', dir, yes: true })
      )
      expect(sent).toEqual([
        `GET /api/evals/export?messageId=${RUN_ID}`,
        `GET /api/evals/export?runId=${RUN_ID}`,
      ])
      expect([error.exitCode, error.message]).toEqual([1, 'refused with 404'])
    } finally {
      await cleanup()
    }
  })

  it('evals promote: a 403 for the message is final, exit 3', async () => {
    const { fetch, sent } = byPath({ '/api/evals/export': 403 })
    const { ctx, cleanup } = await contextFor(fetch)
    try {
      const error = await captureError(
        runEvalsPromote(ctx, RUN_ID, { dataset: 'pins', dir, yes: true })
      )
      expect(sent).toEqual([`GET /api/evals/export?messageId=${RUN_ID}`])
      expect(error.exitCode).toBe(3)
    } finally {
      await cleanup()
    }
  })

  for (const [name, run] of [
    ['facts review', (ctx: CommandContext) => runFactsReview(ctx)],
    ['facts confirm', (ctx: CommandContext) => runFactsSettle(ctx, 'confirm', FACT_ID)],
  ] as const) {
    it(`${name}: 404 feature_disabled says knowledge facts are off, exit 1`, async () => {
      const fetch: FetchLike = async () =>
        jsonResponse({ error: 'Not found', statusCode: 404, code: 'feature_disabled' }, 404)
      const { ctx, cleanup } = await contextFor(fetch)
      try {
        const error = await captureError(run(ctx))
        expect([error.exitCode, error.message, error.code]).toEqual([
          1,
          'Knowledge facts are not turned on for this organisation',
          undefined,
        ])
      } finally {
        await cleanup()
      }
    })
  }
})
