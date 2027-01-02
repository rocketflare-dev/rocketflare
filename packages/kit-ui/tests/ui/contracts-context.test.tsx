/**
 * The kit's UI parses with the contracts it is HANDED, never with the app's imported ones: each
 * reader is mounted over a fixture assembly whose contracts come from one fixture unit (`lab`) that
 * no app declares, and accepts its agent, flag and realtime root, which a reader importing a
 * composer would refuse. Over `testKitUi()`'s own contracts (the kit's, no unit) the same reader
 * refuses them. `ui-contracts.test.tsx` pins the same readers over the app's assembly.
 */
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import {
  buildKitContracts,
  type KitContractsSlice,
} from '@rocketflare/kit-contracts/registry/contracts'
import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import type { RealtimeEventType } from '@rocketflare/kit-contracts/registry/realtime'
import {
  IDS,
  makeSession,
  makeUser,
  paged,
  renderWithProviders,
  stubFetch,
  testKitUi,
} from '@rocketflare/kit-testkit/integration'
import type { ClosedAgentKey } from '@rocketflare/kit-testkit/internal/agent-keys'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { RunsTable } from '../../src/components/agents/RunsTable'
import { useToastStore } from '../../src/components/shared/Toast'
import { WebSocketProvider } from '../../src/components/shell/WebSocketProvider'
import {
  agentRunQueryOptions,
  agentRunRowQueryOptions,
  agentRunsQueryOptions,
  agentsQueryOptions,
  useAgentList,
} from '../../src/hooks/useAgents'
import { featureFlagsQueryOptions, useFeatureFlags } from '../../src/hooks/useFeatureFlags'
import { type UiContracts, useContracts } from '../../src/kit-ui'
import { websocketClient } from '../../src/streams/internal/websocketClient'
import { useWebSocketStore } from '../../src/streams/internal/websocketStore'

const LAB = {
  id: 'lab',
  label: 'Lab',
  agentKeys: ['lab.agent'],
  realtimeRoots: ['lab:things'],
  features: {
    lab: {
      label: 'Lab',
      description: 'A fixture flag.',
      defaultState: 'off',
      defaultRolloutUnit: 'tenant',
      environmentGated: false,
    },
  },
} as const

// Built from fewer units than the app registers, which the compiler refuses without the cast.
const labContracts = buildKitContracts([LAB]) as unknown as UiContracts
const kitUi = () => testKitUi({ contracts: labContracts })
const now = '2025-06-01T00:00:00Z'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function AgentsProbe() {
  const q = useAgentList()
  if (q.isError) return <p role="alert">{q.error.message}</p>
  return <p>{q.data ? q.data.items.map(a => a.key).join(',') : 'loading'}</p>
}

const agent = (key: string) => ({
  key,
  title: key,
  description: '.',
  promptKey: 'lab-agent',
  exclusive: false,
})

describe('agents', () => {
  it('the list accepts the handed unit’s agent', async () => {
    stubFetch({ '/api/agents': { items: [agent('lab.agent')] } })
    renderWithProviders(<AgentsProbe />, { session: makeSession(), kitUi: kitUi() })
    expect(await screen.findByText('lab.agent')).toBeInTheDocument()
  })

  it('and refuses it when the handed contracts are the kit’s own', async () => {
    stubFetch({ '/api/agents': { items: [agent('lab.agent')] } })
    renderWithProviders(<AgentsProbe />, { session: makeSession(), kitUi: testKitUi() })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Response validation failed for /api/agents: items.0.key: Unknown agent'
    )
  })

  it('the runs table offers exactly the handed agents', async () => {
    stubFetch({ '/api/agents/runs': paged([]) })
    renderWithProviders(<RunsTable titleOf={key => key} />, {
      session: makeSession({ user: makeUser() }),
      kitUi: kitUi(),
    })
    const select = await screen.findByLabelText('Agent')
    expect(
      within(select)
        .getAllByRole('option')
        .map(o => (o as HTMLOptionElement).value)
    ).toEqual(['', 'lab.agent'])
  })
})

function FlagsProbe() {
  const q = useFeatureFlags()
  if (q.isError) return <p role="alert">{q.error.message}</p>
  return <p>{q.data ? q.data.items.map(f => f.key).join(',') : 'loading'}</p>
}

const flag = (key: string) => ({
  key,
  label: key,
  description: '.',
  state: 'off',
  rolloutPercent: 0,
  rolloutUnit: 'tenant',
  environmentGated: false,
  availableInEnvironment: true,
  overrideCount: 0,
  updatedAt: null,
})

describe('feature flags', () => {
  const admin = () => makeSession({ user: makeUser({ isGlobalAdmin: true }) })

  it('accept the handed unit’s flag', async () => {
    stubFetch({ '/api/admin/feature-flags': { items: [flag('mcp'), flag('lab')] } })
    renderWithProviders(<FlagsProbe />, { session: admin(), kitUi: kitUi() })
    expect(await screen.findByText('mcp,lab')).toBeInTheDocument()
  })

  it('and refuse it when the handed contracts are the kit’s own', async () => {
    stubFetch({ '/api/admin/feature-flags': { items: [flag('mcp'), flag('lab')] } })
    renderWithProviders(<FlagsProbe />, { session: admin(), kitUi: testKitUi() })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Response validation failed for /api/admin/feature-flags: items.1.key'
    )
  })
})

class FakeSocket {
  static instances: FakeSocket[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.instances.push(this)
  }
  message(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) })
  }
  send() {}
  close() {}
}

describe('realtime', () => {
  beforeEach(() => {
    FakeSocket.instances = []
    websocketClient.setFactory(url => new FakeSocket(url) as unknown as WebSocket)
  })
  afterEach(() => {
    cleanup()
    websocketClient.disconnect()
    websocketClient.setFactory(null)
    useWebSocketStore.getState().reset()
    useToastStore.setState({ toasts: [] })
  })

  it('access.changed invalidates the handed unit’s realtime roots', async () => {
    const { queryClient } = renderWithProviders(
      <WebSocketProvider>
        <span />
      </WebSocketProvider>,
      { session: makeSession(), kitUi: kitUi() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    act(() =>
      (FakeSocket.instances[0] as FakeSocket).message({
        type: 'access.changed',
        tenantId: IDS.tenant,
        at: now,
      })
    )
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toContainEqual(['lab:things'])
  })
})

// ---- Types: checked by `pnpm typecheck`; the runtime calls below do nothing ----------------------

describe('types', () => {
  it('each reader takes exactly its slice, and the parsed keys stay the app’s exact unions', () => {
    expectTypeOf(useContracts).returns.toEqualTypeOf<
      KitContractsSlice<'agents' | 'features' | 'realtime' | 'roles'>
    >()
    expectTypeOf<UiContracts>().toEqualTypeOf<
      KitContractsSlice<'agents' | 'features' | 'realtime' | 'roles'>
    >()
    expectTypeOf(agentsQueryOptions).parameter(0).toEqualTypeOf<KitContractsSlice<'agents'>>()
    expectTypeOf(agentRunsQueryOptions).parameter(0).toEqualTypeOf<KitContractsSlice<'agents'>>()
    expectTypeOf(agentRunQueryOptions).parameter(0).toEqualTypeOf<KitContractsSlice<'agents'>>()
    expectTypeOf(agentRunRowQueryOptions).parameter(0).toEqualTypeOf<KitContractsSlice<'agents'>>()
    expectTypeOf(featureFlagsQueryOptions)
      .parameter(0)
      .toEqualTypeOf<KitContractsSlice<'features'>>()

    // What a reader parses to: the registered unions, never widened to `string`.
    type ListedKey = Awaited<
      ReturnType<NonNullable<ReturnType<typeof agentsQueryOptions>['queryFn']>>
    >['items'][number]['key']
    expectTypeOf<ListedKey>().toEqualTypeOf<AgentKey>()
    expectTypeOf<UiContracts['agents']['AGENT_KEYS'][number]>().toEqualTypeOf<AgentKey>()
    expectTypeOf<string extends ClosedAgentKey ? true : false>().toEqualTypeOf<false>()
    type FlagKey = Awaited<
      ReturnType<NonNullable<ReturnType<typeof featureFlagsQueryOptions>['queryFn']>>
    >['items'][number]['key']
    expectTypeOf<FlagKey>().toEqualTypeOf<FeatureName>()
    expectTypeOf<string extends FeatureName ? true : false>().toEqualTypeOf<false>()
    type EventType = Parameters<UiContracts['realtime']['invalidationsFor']>[0]['type']
    expectTypeOf<EventType>().toEqualTypeOf<RealtimeEventType>()
    expectTypeOf<string extends RealtimeEventType ? true : false>().toEqualTypeOf<false>()

    // Contracts built from fewer units than the app registers are refused where a slice is wanted.
    const kitOnly = buildKitContracts([])
    // @ts-expect-error the kit's own contracts are not the app's
    agentsQueryOptions(kitOnly)
    // @ts-expect-error the kit's own contracts are not the app's
    featureFlagsQueryOptions(kitOnly)
  })
})
