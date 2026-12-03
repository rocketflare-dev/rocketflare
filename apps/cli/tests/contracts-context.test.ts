/**
 * A command parses with the contracts its CONTEXT carries, not with any it could import: handed
 * contracts that hold one more unit than the app (built here, nothing mocked), `features list`,
 * `agents list`, `agents run`, `agents runs list` and `agents inspect` accept that unit's keys; the
 * same answers through a context carrying the app's own contracts are refused (exit 1).
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { contracts } from '@rocketflare/shared/contracts'
import { buildKitContracts, type KitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { CONTRACT_UNITS } from '@rocketflare/shared/units'
import { afterEach, describe, expect, it } from 'vitest'
import type { FetchLike } from '../../../packages/kit-cli/src/api'
import {
  runAgentRunsList,
  runAgentsInspect,
  runAgentsList,
  runAgentsRun,
} from '@rocketflare/kit-cli/commands/agents'
import { runFeaturesList } from '@rocketflare/kit-cli/commands/features'
import { type CommandContext, createContext } from '@rocketflare/kit-cli/context'
import { EXIT_ERROR, exitCodeFor } from '@rocketflare/kit-cli/errors'
import {
  captureError,
  jsonResponse,
  mockFetch,
  TENANT_ID,
  TEST_KEY,
  TEST_NAMES,
  tempStore,
  testContext,
  USER_ID,
} from './helpers'

const KEY = 'ctx-unit.agent'
const FLAG = 'ctx-unit'
const unit = {
  id: 'ctx-unit',
  label: 'Context unit (tests)',
  agentKeys: [KEY],
  features: {
    [FLAG]: {
      label: 'Context unit',
      description: 'A fixture flag.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    },
  },
} as const
// One unit more than the app registers, so the registered type does not describe it.
const wider = buildKitContracts([...CONTRACT_UNITS, unit]) as unknown as KitContracts

const SERVER = 'http://server.test'
const RUN_ID = '00000000-0000-4000-8000-000000000001'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(fn => fn()))
})

const run = {
  id: RUN_ID,
  tenantId: TENANT_ID,
  agentKey: KEY,
  status: 'succeeded',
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
}
const server = () =>
  mockFetch({
    '/api/features': () =>
      jsonResponse({ features: [FLAG], items: [{ key: FLAG, label: 'x', enabled: true }] }),
    '/api/agents': () =>
      jsonResponse({
        items: [{ key: KEY, title: 'x', description: '', promptKey: 'a-prompt', exclusive: false }],
      }),
    '/api/agents/runs': (_url, init) =>
      init.method === 'POST'
        ? jsonResponse({ ...run, deduplicated: false }, 202)
        : jsonResponse({
            items: [run],
            pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
          }),
    [`/api/agents/runs/${RUN_ID}/timeline`]: () =>
      jsonResponse({
        run,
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

async function setup(fetch: FetchLike, withContracts: KitContracts) {
  const t = await tempStore()
  cleanups.push(t.cleanup)
  await t.store.save({ serverUrl: SERVER, apiKey: TEST_KEY, tenantId: TENANT_ID, tenantName: 'A' })
  const input = join(t.dir, 'input.json')
  await writeFile(input, '{}')
  const { ctx } = await testContext({ store: t.store, fetch, json: true, contracts: withContracts })
  return { ctx, input }
}

const commands: [string, (ctx: CommandContext, input: string) => Promise<void>][] = [
  ['features list', ctx => runFeaturesList(ctx)],
  ['agents list', ctx => runAgentsList(ctx)],
  ['agents run', (ctx, input) => runAgentsRun(ctx, KEY, { input })],
  ['agents runs list', ctx => runAgentRunsList(ctx)],
  ['agents inspect', ctx => runAgentsInspect(ctx, RUN_ID)],
]

describe('createContext', () => {
  it('carries the contracts it is handed, unchanged', async () => {
    const t = await tempStore()
    cleanups.push(t.cleanup)
    const ctx = await createContext({
      names: TEST_NAMES,
      store: t.store,
      env: {},
      contracts: wider,
    })
    expect(ctx.contracts).toBe(wider)
  })
})

describe('a command parses with the contracts on its context', () => {
  it('the wider contracts hold the extra unit; the app’s do not', () => {
    expect(wider.agents.AGENT_KEYS).toContain(KEY)
    expect(wider.features.FEATURE_KEYS).toContain(FLAG)
    expect(contracts.agents.AGENT_KEYS).not.toContain(KEY)
    expect(contracts.features.FEATURE_KEYS).not.toContain(FLAG)
  })

  it.each(commands)('%s accepts the extra unit’s key from the context', async (_, command) => {
    const { ctx, input } = await setup(server().fetch, wider)
    await expect(command(ctx, input)).resolves.toBeUndefined()
  })

  it.each(commands)('%s refuses it under the app’s contracts: exit 1', async (_, command) => {
    const { ctx, input } = await setup(server().fetch, contracts)
    const error = await captureError(command(ctx, input))
    expect(error.code).toBe('invalid_response')
    expect(exitCodeFor(error)).toBe(EXIT_ERROR)
  })
})
