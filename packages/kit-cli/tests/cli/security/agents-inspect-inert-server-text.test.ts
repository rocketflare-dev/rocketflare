/**
 * `agents inspect` prints the run's header from the server's answer: the subject (whose id the
 * requester chose), the error, the worker and the unit. Each reaches the terminal through
 * `neutralise`, as a table cell does, and stays on its line: no escape sequence, bell or line
 * break from the server drives the terminal or forges a line. `agents inventory`'s surface lines
 * likewise.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runAgentsInspect, runAgentsInventory } from '../../../src/commands/agents'
import {
  jsonResponse,
  mockFetch,
  TENANT_ID,
  TEST_KEY,
  tempStore,
  testContext,
  USER_ID,
} from '../helpers'

vi.mock('@rocketflare/shared/plugins', async importOriginal => {
  const actual = await importOriginal<typeof import('@rocketflare/shared/plugins')>()
  const fixture = { id: 'fixture', label: 'Fixture agents (tests)', agentKeys: ['fixture-agent'] }
  const plugins = [...actual.sharedPlugins, fixture]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
})

const ESC = '\u001b'
const BEL = '\u0007'
const LOUD = `${ESC}]0;title${BEL}${ESC}[2J`
const RUN_ID = '00000000-0000-4000-8000-000000000001'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(fn => fn()))
})

async function context(routes: Parameters<typeof mockFetch>[0]) {
  const t = await tempStore()
  cleanups.push(t.cleanup)
  await t.store.save({ serverUrl: 'http://server.test', apiKey: TEST_KEY, tenantId: TENANT_ID })
  return testContext({ store: t.store, fetch: mockFetch(routes).fetch })
}

/** Lines of output with nothing the server sent able to drive a terminal (chalk is colourless here). */
function expectInert(text: string) {
  expect(text).not.toContain(ESC)
  expect(text).not.toContain(BEL)
  expect(text).not.toContain('\r')
}

describe('agents inspect: server text is inert', () => {
  it('neutralises the subject, the error, the worker and the unit, each on its own line', async () => {
    const run = {
      id: RUN_ID,
      tenantId: TENANT_ID,
      agentKey: 'fixture-agent',
      status: 'failed',
      input: {},
      output: null,
      error: `boom${LOUD}\rerror: forged`,
      requestedByUserId: USER_ID,
      instanceId: null,
      attempt: 1,
      startedAt: null,
      finishedAt: null,
      cancelRequestedAt: null,
      createdAt: '2026-10-12T10:00:00.000Z',
      exclusive: false,
      batchId: null,
      domain: `acme${LOUD}`,
      subject: { type: 'fixture:leads', id: `lead-1${LOUD}\nabout forged line` },
    }
    const { ctx, out } = await context({
      [`/api/agents/runs/${RUN_ID}/timeline`]: () =>
        jsonResponse({
          run,
          versions: { agentVersion: 1, currentAgentVersion: 1, workerVersionId: `w${LOUD}` },
          spend: {
            own: { calls: 0, tokens: 0, costUsd: 0 },
            tree: { calls: 0, tokens: 0, costUsd: 0 },
            budget: {},
          },
          children: [],
          entries: [],
        }),
    })
    await runAgentsInspect(ctx, RUN_ID)
    const text = out.content()
    expectInert(text)
    expect(text).toContain('about fixture:leads lead-1]0;title[2J about forged line')
    expect(text.split('\n').filter(line => line.startsWith('about '))).toHaveLength(1)
    expect(text).toContain('worker w]0;title[2J')
    expect(text).toContain('domain acme]0;title[2J')
  })
})

describe('agents inventory: server text is inert', () => {
  it('neutralises the tool names on the surface lines', async () => {
    const surface = {
      tier: 'act',
      autonomyExceeded: false,
      raisedBy: [],
      trifecta: { violated: true, readers: ['search_knowledge'], egress: [`fetch${LOUD}`] },
      tools: 2,
    }
    const { ctx, out } = await context({
      '/api/agents/inventory': () =>
        jsonResponse({
          units: [],
          surfaces: { chat: surface, agents: surface },
          trifectaEnforcement: 'warn',
        }),
    })
    await runAgentsInventory(ctx)
    const text = out.content()
    expectInert(text)
    expect(text).toContain('trifecta: fetch]0;title[2J with organisation content')
  })
})
