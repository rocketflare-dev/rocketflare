/**
 * `agents list|inventory|run|runs list`: one run from a JSON file, a JSONL batch split into chunks of
 * `AGENT_RUN_BATCH_MAX` with failed lines reported by line number and exit 1, the `--batch` filter,
 * and the argument errors that never reach the server.
 *
 * The agents are fixtures registered the way a plugin registers its own (`SharedPlugin.agentKeys`),
 * because the CLI parses `agentKey` with the shared enum and no test may borrow an example agent:
 * an app deletes those.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AGENT_RUN_BATCH_MAX,
  createAgentRunBatchResponseSchema,
} from '@rocketflare/shared/ai/agents'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  runAgentRunsList,
  runAgentsInspect,
  runAgentsInventory,
  runAgentsList,
  runAgentsRun,
} from '@rocketflare/kit-cli/commands/agents'
import { EXIT_ERROR, exitCodeFor } from '@rocketflare/kit-cli/errors'
import {
  captureError,
  jsonResponse,
  mockFetch,
  TENANT_ID,
  TEST_KEY,
  tempStore,
  testContext,
  USER_ID,
} from './helpers'

vi.mock('@rocketflare/shared/plugins', async importOriginal => {
  const actual = await importOriginal<typeof import('@rocketflare/shared/plugins')>()
  const fixture = {
    id: 'fixture',
    label: 'Fixture agents (tests)',
    agentKeys: ['fixture-agent', 'fixture-batchable'],
  }
  const plugins = [...actual.sharedPlugins, fixture]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
})

const SERVER = 'http://server.test'
const BATCH = '7b0f3c1a-2d4e-4f6a-8b9c-0d1e2f3a4b5c'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(fn => fn()))
})

async function setup() {
  const t = await tempStore()
  cleanups.push(t.cleanup)
  await t.store.save({ serverUrl: SERVER, apiKey: TEST_KEY, tenantId: TENANT_ID, tenantName: 'A' })
  return { store: t.store, dir: t.dir }
}

let n = 0
const run = (over: Record<string, unknown> = {}) => {
  n += 1
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    tenantId: TENANT_ID,
    agentKey: 'fixture-batchable',
    status: 'queued',
    input: {},
    output: null,
    error: null,
    requestedByUserId: USER_ID,
    instanceId: null,
    attempt: 0,
    startedAt: null,
    finishedAt: null,
    cancelRequestedAt: null,
    createdAt: '2026-10-12T10:00:00.000Z',
    exclusive: false,
    batchId: BATCH,
    ...over,
  }
}

/** Answers a batch the way the server does: every input a run, except `{ "bad": true }`. */
function batchServer() {
  return mockFetch({
    '/api/agents/runs/batch': (_url, init) => {
      const body = JSON.parse(String(init.body)) as { agentKey: string; inputs: unknown[] }
      const items = body.inputs.map((input, index) =>
        (input as { bad?: boolean }).bad
          ? {
              index,
              run: null,
              error: { code: 'validation_failed', message: 'Invalid agent input' },
            }
          : { index, run: run({ input }), error: null }
      )
      const failed = items.filter(i => i.error).length
      return jsonResponse(
        { batchId: BATCH, agentKey: body.agentKey, created: items.length - failed, failed, items },
        202
      )
    },
  })
}

describe('agents list', () => {
  it('says which agents can batch', async () => {
    const { store } = await setup()
    const { fetch } = mockFetch({
      '/api/agents': () =>
        jsonResponse({
          items: [
            {
              key: 'fixture-agent',
              title: 'Fixture agent',
              description: '',
              promptKey: 'fixture-agent',
              exclusive: true,
            },
            {
              key: 'fixture-batchable',
              title: 'Fixture batchable',
              description: '',
              promptKey: 'fixture-batchable',
              exclusive: false,
              unit: 'fixture',
              maxAutonomy: 'approve',
            },
          ],
        }),
    })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsList(ctx)
    expect(out.content()).toMatch(/fixture-agent.*core.*exclusive/)
    expect(out.content()).toMatch(/fixture-batchable.*fixture.*yes.*approve/)
  })
})

describe('agents inventory', () => {
  const assessment = (violated: boolean) => ({
    tier: violated ? 'act' : 'suggest',
    autonomyExceeded: false,
    raisedBy: violated ? ['web_fetch'] : [],
    trifecta: {
      violated,
      readers: violated ? ['search_knowledge'] : [],
      egress: violated ? ['web_fetch'] : [],
    },
    tools: 2,
  })
  const inventory = {
    units: [
      {
        id: 'core',
        kind: 'core',
        dependsOn: [],
        readBy: [],
        tools: [
          {
            name: 'web_fetch',
            writes: false,
            egress: true,
            readsContent: true,
            approval: 'none',
            surfaces: ['chat', 'agents', 'mcp'],
          },
        ],
        agents: [
          {
            key: 'fixture-agent',
            title: 'Fixture agent',
            offeredTier: 'act',
            maxAutonomy: 'approve',
            mayExceed: true,
            triggers: [],
            tenantMaxAutonomy: 'suggest',
          },
        ],
        crons: [],
        events: { emits: [], handles: [] },
        surfaces: ['mcp'],
        publicFunctions: [{ name: 'whoIsOnLeave', callers: ['sales'] }],
        tenantMaxAutonomy: null,
        assessment: assessment(true),
        unreadable: null,
      },
    ],
    surfaces: { chat: assessment(true), agents: assessment(false) },
    trifectaEnforcement: 'warn',
  }

  it('prints one row per agent, tool and public function, then the surfaces, and --json the whole response', async () => {
    const { store } = await setup()
    const { fetch } = mockFetch({ '/api/agents/inventory': () => jsonResponse(inventory) })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsInventory(ctx)
    expect(out.content()).toMatch(
      /core.*agent.*fixture-agent.*act.*max approve · limited to suggest here · may exceed/
    )
    expect(out.content()).toMatch(/core.*public.*whoIsOnLeave.*called by sales/)
    expect(out.content()).toMatch(/core.*tool.*web_fetch.*act.*egress/)
    expect(out.content()).toMatch(/chat: tier act, trifecta: web_fetch/)
    expect(out.content()).toMatch(/agents: tier suggest, no trifecta/)

    const json = await testContext({ store, fetch, json: true })
    await runAgentsInventory(json.ctx)
    expect(JSON.parse(json.out.content())).toEqual(inventory)
  })
})

describe('agents run', () => {
  it('--input posts one run from a JSON file', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'input.json')
    await writeFile(file, JSON.stringify({ question: 'Who approves access?' }))
    const { fetch, calls } = mockFetch({
      '/api/agents/runs': () => jsonResponse({ ...run(), deduplicated: false }, 202),
    })
    const { ctx, out } = await testContext({ store, fetch, json: true })
    await runAgentsRun(ctx, 'fixture-batchable', { input: file })
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      agentKey: 'fixture-batchable',
      input: { question: 'Who approves access?' },
    })
    expect(JSON.parse(out.content())).toMatchObject({
      agentKey: 'fixture-batchable',
      status: 'queued',
    })
  })

  it('--batch sends the JSONL in chunks of the server max, skipping blank lines', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'inputs.jsonl')
    const total = AGENT_RUN_BATCH_MAX + 5
    const lines = Array.from({ length: total }, (_, i) => JSON.stringify({ question: `q${i}` }))
    await writeFile(file, `${lines.slice(0, 3).join('\n')}\n\n${lines.slice(3).join('\n')}\n`)
    const { fetch, calls } = batchServer()
    const { ctx, out } = await testContext({ store, fetch, json: true })
    await runAgentsRun(ctx, 'fixture-batchable', { batch: file })
    expect(calls.map(c => JSON.parse(String(c.init.body)).inputs.length)).toEqual([
      AGENT_RUN_BATCH_MAX,
      5,
    ])
    const printed = JSON.parse(out.content()) as unknown[]
    expect(printed).toHaveLength(2)
    expect(createAgentRunBatchResponseSchema.parse(printed[1]).created).toBe(5)
  })

  it('reports the lines that did not start and exits 1 after the rest started', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'inputs.jsonl')
    await writeFile(file, ['{"question":"a"}', '{"bad":true}', '{"question":"c"}'].join('\n'))
    const { fetch } = batchServer()
    const { ctx, out } = await testContext({ store, fetch })
    const error = await captureError(runAgentsRun(ctx, 'fixture-batchable', { batch: file }))
    expect(error.message).toBe('1 of 3 inputs did not start')
    expect(error.hint).toMatch(/^Lines 2: Invalid agent input/)
    expect(exitCodeFor(error)).toBe(EXIT_ERROR)
    expect(out.content()).toContain('validation_failed')
  })

  it('refuses both or neither flag, a bad line and a missing file — before any request', async () => {
    const { store, dir } = await setup()
    const { fetch, calls } = batchServer()
    const { ctx } = await testContext({ store, fetch })
    expect((await captureError(runAgentsRun(ctx, 'x', {}))).message).toMatch(/exactly one/)
    expect(
      (await captureError(runAgentsRun(ctx, 'x', { input: 'a.json', batch: 'b.jsonl' }))).message
    ).toMatch(/exactly one/)
    const bad = join(dir, 'bad.jsonl')
    await writeFile(bad, '{"question":"ok"}\n{nope\n')
    expect((await captureError(runAgentsRun(ctx, 'x', { batch: bad }))).message).toBe(
      `${bad}:2 is not valid JSON`
    )
    expect(
      (await captureError(runAgentsRun(ctx, 'x', { input: join(dir, 'missing.json') }))).message
    ).toMatch(/^Cannot read/)
    expect(calls).toHaveLength(0)
  })
})

describe('agents runs list', () => {
  it('passes --batch as batchId and prints the runs', async () => {
    const { store } = await setup()
    const { fetch, calls } = mockFetch({
      '/api/agents/runs': () =>
        jsonResponse({
          items: [run({ status: 'failed', error: 'Could not start the workflow: boom' })],
          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
    })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentRunsList(ctx, { batch: BATCH, agent: 'fixture-batchable' })
    expect(calls[0]?.url.searchParams.get('batchId')).toBe(BATCH)
    expect(calls[0]?.url.searchParams.get('agentKey')).toBe('fixture-batchable')
    expect(out.content()).toContain('Could not start the workflow')
  })
})

describe('agents inspect', () => {
  it('prints the timeline, the version drift and the spend against the budget', async () => {
    const { store } = await setup()
    const parent = run({ status: 'succeeded', agentVersion: 2 })
    const child = run({ parentRunId: parent.id, status: 'succeeded' })
    const { fetch, calls } = mockFetch({
      [`/api/agents/runs/${parent.id}/timeline`]: () =>
        jsonResponse({
          run: parent,
          versions: { agentVersion: 2, currentAgentVersion: 3, workerVersionId: 'w-1' },
          spend: {
            own: { calls: 2, tokens: 300, costUsd: 0.01 },
            tree: { calls: 3, tokens: 450, costUsd: 0.015 },
            budget: { maxTokens: 1000 },
          },
          children: [
            {
              id: child.id,
              agentKey: 'fixture-agent',
              status: 'succeeded',
              createdAt: '2026-10-12T10:00:01.000Z',
              finishedAt: '2026-10-12T10:00:05.000Z',
            },
          ],
          entries: [
            { at: '2026-10-12T10:00:00.000Z', kind: 'event', label: 'status running', ref: null },
            {
              at: '2026-10-12T10:00:01.000Z',
              kind: 'child',
              label: 'spawned fixture-agent',
              ref: child.id,
            },
          ],
        }),
    })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsInspect(ctx, parent.id)
    expect(calls).toHaveLength(1)
    const text = out.content()
    expect(text).toContain('deployed: v3')
    expect(text).toContain('with children 450 tokens')
    expect(text).toContain('max 1000 tokens')
    expect(text).toContain('spawned fixture-agent')
  })

  it('passes --parent, --since and --agent-version to the runs list', async () => {
    const { store } = await setup()
    const { fetch, calls } = mockFetch({
      '/api/agents/runs': () =>
        jsonResponse({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }),
    })
    const { ctx } = await testContext({ store, fetch })
    const parentId = '00000000-0000-4000-8000-000000000999'
    await runAgentRunsList(ctx, { parent: parentId, since: '2026-11-01', agentVersion: 2 })
    const params = calls[0]?.url.searchParams
    expect(params?.get('parentRunId')).toBe(parentId)
    expect(params?.get('since')).toBe('2026-11-01')
    expect(params?.get('agentVersion')).toBe('2')
  })

  it("passes --domain, and inspect names a run's unit when it is not core", async () => {
    const { store } = await setup()
    const hrRun = run({ status: 'succeeded', domain: 'acme-hr' })
    const { fetch, calls } = mockFetch({
      '/api/agents/runs': () =>
        jsonResponse({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }),
      [`/api/agents/runs/${hrRun.id}/timeline`]: () =>
        jsonResponse({
          run: hrRun,
          versions: { agentVersion: 1, currentAgentVersion: 1, workerVersionId: null },
          spend: {
            own: { calls: 0, tokens: 0, costUsd: 0 },
            tree: { calls: 0, tokens: 0, costUsd: 0 },
            budget: {},
          },
          children: [],
          entries: [],
        }),
    })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentRunsList(ctx, { domain: 'acme-hr' })
    expect(calls[0]?.url.searchParams.get('domain')).toBe('acme-hr')
    await runAgentsInspect(ctx, hrRun.id)
    expect(out.content()).toContain('domain acme-hr')
  })
})

describe('a run subject', () => {
  const LEAD = '00000000-0000-4000-8000-00000000abcd'

  it('run --subject posts it, runs list --subject filters by it, inspect prints it', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'input.json')
    await writeFile(file, JSON.stringify({ leadId: LEAD }))
    const subject = { type: 'fixture:leads', id: LEAD }
    const about = run({ status: 'succeeded', subject })
    const { fetch, calls } = mockFetch({
      '/api/agents/runs': (_url, init) =>
        init.method === 'POST'
          ? jsonResponse({ ...about, deduplicated: false }, 202)
          : jsonResponse({
              items: [about],
              pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
            }),
      [`/api/agents/runs/${about.id}/timeline`]: () =>
        jsonResponse({
          run: about,
          versions: { agentVersion: 1, currentAgentVersion: 1, workerVersionId: null },
          spend: {
            own: { calls: 0, tokens: 0, costUsd: 0 },
            tree: { calls: 0, tokens: 0, costUsd: 0 },
            budget: {},
          },
          children: [],
          entries: [],
        }),
    })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsRun(ctx, 'fixture-agent', { input: file, subject: `fixture:leads:${LEAD}` })
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      agentKey: 'fixture-agent',
      input: { leadId: LEAD },
      subject,
    })
    await runAgentRunsList(ctx, { subject: `fixture:leads:${LEAD}` })
    expect(calls[1]?.url.searchParams.get('subjectType')).toBe('fixture:leads')
    expect(calls[1]?.url.searchParams.get('subjectId')).toBe(LEAD)
    await runAgentRunsList(ctx, { subject: 'fixture:leads' })
    expect(calls[2]?.url.searchParams.get('subjectType')).toBe('fixture:leads')
    expect(calls[2]?.url.searchParams.has('subjectId')).toBe(false)
    await runAgentsInspect(ctx, about.id)
    expect(out.content()).toContain(`about fixture:leads ${LEAD}`)
  })

  it('refuses a malformed subject, and a subject with --batch, before any request', async () => {
    const { store } = await setup()
    const { fetch, calls } = batchServer()
    const { ctx } = await testContext({ store, fetch })
    const bad = await captureError(runAgentsRun(ctx, 'x', { input: 'a.json', subject: 'Leads:1' }))
    expect(bad.message).toMatch(/--subject must be <unit id>:<name>:<id>/)
    const batch = await captureError(
      runAgentsRun(ctx, 'x', { batch: 'b.jsonl', subject: 'fixture:leads:1' })
    )
    expect(batch.message).toMatch(/cannot go with --batch/)
    expect(calls).toHaveLength(0)
  })
})
