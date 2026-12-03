/**
 * The commands that parse a CLOSED contract set (agent keys, feature keys): what they print and
 * how they exit for a key a plugin declares, a key a domain declares, and a key nobody declares.
 * The closed sets are the app's, built from every unit; these pin that a plugin's and a domain's
 * keys are in them and that an undeclared one is refused as an invalid response (exit 1).
 *
 * The units are fixtures registered the way the app registers its own — a plugin through the
 * plugin barrel, a domain through the domain list — because no CLI test may borrow an example.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CliApiError } from '../../../packages/kit-cli/src/api'
import {
  runAgentsInspect,
  runAgentsInventory,
  runAgentsList,
  runAgentsRun,
} from '@rocketflare/kit-cli/commands/agents'
import { runFeaturesList } from '@rocketflare/kit-cli/commands/features'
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

const { flag } = vi.hoisted(() => ({
  flag: (label: string) => ({
    label,
    description: 'A fixture flag.',
    defaultState: 'off' as const,
    defaultRolloutUnit: 'tenant' as const,
    environmentGated: false,
  }),
}))

vi.mock('@rocketflare/shared/plugins', async importOriginal => {
  const actual = await importOriginal<typeof import('@rocketflare/shared/plugins')>()
  const fixture = {
    id: 'fixture-plugin',
    label: 'Fixture plugin (tests)',
    agentKeys: ['fixture-plugin.helper'],
    features: { 'fixture-plugin': flag('Fixture plugin') },
  }
  const plugins = [...actual.sharedPlugins, fixture]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
})

vi.mock('@rocketflare/shared/app', async importOriginal => {
  const actual = await importOriginal<typeof import('@rocketflare/shared/app')>()
  const fixture = {
    id: 'fixture-domain',
    label: 'Fixture domain (tests)',
    agentKeys: ['fixture-domain.qualify'],
    features: { 'fixture-domain': flag('Fixture domain') },
  }
  const domains = [...actual.sharedDomains, fixture]
  return { ...actual, SHARED_DOMAINS: domains, sharedDomains: domains }
})

const SERVER = 'http://server.test'
const PLUGIN_AGENT = 'fixture-plugin.helper'
const DOMAIN_AGENT = 'fixture-domain.qualify'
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
const run = (agentKey: string, over: Record<string, unknown> = {}) => {
  n += 1
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    tenantId: TENANT_ID,
    agentKey,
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
    batchId: null,
    ...over,
  }
}

/** The invalid-response refusal a closed set gives a key it does not hold. */
function expectRefused(error: unknown, where: RegExp) {
  expect(error).toBeInstanceOf(CliApiError)
  expect((error as CliApiError).code).toBe('invalid_response')
  expect((error as CliApiError).message).toMatch(where)
  expect(exitCodeFor(error)).toBe(EXIT_ERROR)
}

describe('features list', () => {
  const answer = (keys: string[]) => ({
    features: keys,
    items: keys.map(key => ({ key, label: `Label ${key}`, enabled: true })),
  })

  it("prints a plugin's and a domain's flag, and --json the body as received", async () => {
    const { store } = await setup()
    const body = answer(['fixture-plugin', 'fixture-domain'])
    const { fetch, calls } = mockFetch({ '/api/features': () => jsonResponse(body) })
    const { ctx, out } = await testContext({ store, fetch })
    await runFeaturesList(ctx)
    expect(calls[0]?.url.pathname).toBe('/api/features')
    expect(out.content()).toMatch(/fixture-plugin.*Label fixture-plugin.*yes/)
    expect(out.content()).toMatch(/fixture-domain.*Label fixture-domain.*yes/)

    const json = await testContext({ store, fetch, json: true })
    await runFeaturesList(json.ctx)
    expect(JSON.parse(json.out.content())).toEqual(body)
  })

  it('refuses a flag no unit declares: invalid response, exit 1', async () => {
    const { store } = await setup()
    const { fetch } = mockFetch({
      '/api/features': () => jsonResponse(answer(['fixture-plugin', 'nobody-declared'])),
    })
    const { ctx, out } = await testContext({ store, fetch })
    expectRefused(await captureError(runFeaturesList(ctx)), /GET \/api\/features at features\.1/)
    expect(out.content()).toBe('')
  })
})

describe('agents run, list and inspect over a plugin’s and a domain’s agents', () => {
  it('--input starts a plugin’s agent and a domain’s agent', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'input.json')
    await writeFile(file, JSON.stringify({ leadId: 'l-1' }))
    const { fetch, calls } = mockFetch({
      '/api/agents/runs': (_url, init) => {
        const { agentKey } = JSON.parse(String(init.body)) as { agentKey: string }
        return jsonResponse({ ...run(agentKey), deduplicated: false }, 202)
      },
    })
    for (const key of [PLUGIN_AGENT, DOMAIN_AGENT]) {
      const { ctx, out } = await testContext({ store, fetch, json: true })
      await runAgentsRun(ctx, key, { input: file })
      expect(JSON.parse(out.content())).toMatchObject({ agentKey: key, status: 'queued' })
    }
    expect(calls.map(c => JSON.parse(String(c.init.body)).agentKey)).toEqual([
      PLUGIN_AGENT,
      DOMAIN_AGENT,
    ])
  })

  it('--batch starts a domain’s agent', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'inputs.jsonl')
    await writeFile(file, '{"leadId":"a"}\n{"leadId":"b"}\n')
    const BATCH = '7b0f3c1a-2d4e-4f6a-8b9c-0d1e2f3a4b5c'
    const { fetch } = mockFetch({
      '/api/agents/runs/batch': (_url, init) => {
        const body = JSON.parse(String(init.body)) as { agentKey: string; inputs: unknown[] }
        const items = body.inputs.map((input, index) => ({
          index,
          run: run(body.agentKey, { input, batchId: BATCH }),
          error: null,
        }))
        return jsonResponse(
          { batchId: BATCH, agentKey: body.agentKey, created: items.length, failed: 0, items },
          202
        )
      },
    })
    const { ctx, out } = await testContext({ store, fetch, json: true })
    await runAgentsRun(ctx, DOMAIN_AGENT, { batch: file })
    const [response] = JSON.parse(out.content()) as { agentKey: string; created: number }[]
    expect(response).toMatchObject({ agentKey: DOMAIN_AGENT, created: 2 })
  })

  it('an unknown key: the server’s refusal is exit 1 with its message', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'input.json')
    await writeFile(file, '{}')
    const { fetch } = mockFetch({
      '/api/agents/runs': () =>
        jsonResponse(
          { error: 'Validation failed', statusCode: 400, code: 'validation_failed' },
          400
        ),
    })
    const { ctx } = await testContext({ store, fetch })
    const error = await captureError(runAgentsRun(ctx, 'nobody.agent', { input: file }))
    expect(error).toBeInstanceOf(CliApiError)
    expect(error.status).toBe(400)
    expect(error.code).toBe('validation_failed')
    expect(exitCodeFor(error)).toBe(EXIT_ERROR)
  })

  it('a run answered under a key no unit declares is refused: invalid response, exit 1', async () => {
    const { store, dir } = await setup()
    const file = join(dir, 'input.json')
    await writeFile(file, '{}')
    const { fetch } = mockFetch({
      '/api/agents/runs': () => jsonResponse({ ...run('nobody.agent'), deduplicated: false }, 202),
    })
    const { ctx, out } = await testContext({ store, fetch })
    expectRefused(
      await captureError(runAgentsRun(ctx, 'nobody.agent', { input: file })),
      /POST \/api\/agents\/runs at agentKey/
    )
    expect(out.content()).toBe('')
  })

  it('list shows a plugin’s and a domain’s agents, and refuses an undeclared one', async () => {
    const { store } = await setup()
    const info = (key: string, unit: string) => ({
      key,
      title: `Title ${key}`,
      description: '',
      promptKey: 'fixture-prompt',
      exclusive: false,
      unit,
    })
    const items = [info(PLUGIN_AGENT, 'fixture-plugin'), info(DOMAIN_AGENT, 'fixture-domain')]
    const { fetch } = mockFetch({ '/api/agents': () => jsonResponse({ items }) })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsList(ctx)
    expect(out.content()).toMatch(/fixture-plugin\.helper.*fixture-plugin.*yes/)
    expect(out.content()).toMatch(/fixture-domain\.qualify.*fixture-domain.*yes/)

    const bad = mockFetch({
      '/api/agents': () => jsonResponse({ items: [...items, info('nobody.agent', 'x')] }),
    })
    const second = await testContext({ store, fetch: bad.fetch })
    expectRefused(await captureError(runAgentsList(second.ctx)), /GET \/api\/agents at items\.2/)
  })

  it('inspect prints a domain agent’s run with a plugin agent’s child, and refuses an undeclared child', async () => {
    const { store } = await setup()
    const parent = run(DOMAIN_AGENT, { status: 'succeeded', domain: 'fixture-domain' })
    const child = (agentKey: string) => ({
      id: '00000000-0000-4000-8000-00000000ffff',
      agentKey,
      status: 'succeeded',
      createdAt: '2026-10-12T10:00:01.000Z',
      finishedAt: '2026-10-12T10:00:05.000Z',
    })
    const timeline = (childKey: string) => ({
      run: parent,
      versions: { agentVersion: 1, currentAgentVersion: 1, workerVersionId: null },
      spend: {
        own: { calls: 0, tokens: 0, costUsd: 0 },
        tree: { calls: 0, tokens: 0, costUsd: 0 },
        budget: {},
      },
      children: [child(childKey)],
      entries: [
        { at: '2026-10-12T10:00:00.000Z', kind: 'event', label: 'status running', ref: null },
        { at: '2026-10-12T10:00:01.000Z', kind: 'child', label: `spawned ${childKey}`, ref: null },
      ],
    })
    const path = `/api/agents/runs/${parent.id}/timeline`
    const { fetch } = mockFetch({ [path]: () => jsonResponse(timeline(PLUGIN_AGENT)) })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsInspect(ctx, parent.id)
    expect(out.content()).toContain('fixture-domain.qualify')
    expect(out.content()).toContain('domain fixture-domain')
    expect(out.content()).toContain('spawned fixture-plugin.helper')

    const bad = mockFetch({ [path]: () => jsonResponse(timeline('nobody.agent')) })
    const second = await testContext({ store, fetch: bad.fetch })
    expectRefused(
      await captureError(runAgentsInspect(second.ctx, parent.id)),
      /timeline at children\.0\.agentKey/
    )
  })

  it('inventory prints a plugin’s and a domain’s units and their agents', async () => {
    const { store } = await setup()
    const assessment = {
      tier: 'suggest',
      autonomyExceeded: false,
      raisedBy: [],
      trifecta: { violated: false, readers: [], egress: [] },
      tools: 0,
    }
    const unit = (id: string, kind: string, key: string) => ({
      id,
      kind,
      dependsOn: [],
      readBy: [],
      tools: [],
      agents: [
        {
          key,
          title: key,
          offeredTier: 'suggest',
          maxAutonomy: 'approve',
          tenantMaxAutonomy: 'approve',
          mayExceed: false,
          triggers: [],
        },
      ],
      crons: [],
      events: { emits: [], handles: [] },
      surfaces: [],
      publicFunctions: [],
      tenantMaxAutonomy: null,
      assessment,
      unreadable: null,
    })
    const inventory = {
      units: [
        unit('fixture-plugin', 'plugin', PLUGIN_AGENT),
        unit('fixture-domain', 'domain', DOMAIN_AGENT),
      ],
      surfaces: { chat: assessment, agents: assessment },
      trifectaEnforcement: 'refuse',
    }
    const { fetch } = mockFetch({ '/api/agents/inventory': () => jsonResponse(inventory) })
    const { ctx, out } = await testContext({ store, fetch })
    await runAgentsInventory(ctx)
    expect(out.content()).toMatch(/fixture-plugin.*agent.*fixture-plugin\.helper.*suggest/)
    expect(out.content()).toMatch(/fixture-domain.*agent.*fixture-domain\.qualify.*suggest/)
    expect(out.content()).toMatch(/refuses the run/)
  })
})
