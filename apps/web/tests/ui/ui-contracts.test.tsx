/**
 * What the UI parses with the app's COMPOSED contracts — the closed agent, feature and realtime
 * sets every unit opens — and what a parse failure does. Pinned on what the app hands the kit's UI,
 * so a reader that parsed with the kit's own members alone (no plugin, no domain) fails here.
 *
 * A fixture plugin is appended to the shared barrel (`vi.mock`, so this file runs in
 * `ui-isolated`): it declares an `access.changed` realtime root, an agent and a flag, which no
 * shipped unit does for the first. Every other key is read from the app's contracts at run time —
 * whatever plugins and domains the app has — so no example is named and a copy's own units count.
 *
 * - Realtime: a core event invalidates its roots; `access.changed` also invalidates every unit's
 *   `realtimeRoots`; an `entity.changed` nudge invalidates the root it names (each unit's own); an
 *   event type the kit does not know is dropped by the socket client, nothing invalidated.
 * - The agents list parses every agent the app's units declare, the fixture's included; an agent
 *   no unit declares fails the parse, and the query errors with the response-validation message.
 *   A run of the fixture's agent parses; an undeclared one's does not.
 * - The runs table's agent filter offers every agent key, in the app's order.
 * - Feature flags (`/admin`) and their overrides parse every flag the app has, the fixture's
 *   included; a flag no unit declares fails the parse.
 */

import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import { RunsTable } from '@rocketflare/kit-ui/components/agents/RunsTable'
import { WebSocketProvider } from '@rocketflare/kit-ui/components/shell/WebSocketProvider'
import { useAgentList, useAgentRun } from '@rocketflare/kit-ui/hooks/useAgents'
import { useFeatureFlags, useFlagOverrides } from '@rocketflare/kit-ui/hooks/useFeatureFlags'
import { contracts } from '@rocketflare/shared/contracts'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '../../../../packages/kit-ui/src/components/shared/Toast'
import { websocketClient } from '../../../../packages/kit-ui/src/streams/websocketClient'
import { useWebSocketStore } from '../../../../packages/kit-ui/src/streams/websocketStore'
import {
  IDS,
  makeSession,
  makeUser,
  paged,
  renderWithProviders,
  stubFetch,
} from './helpers/renderWithProviders'

vi.mock('@rocketflare/shared/plugins', async importOriginal => {
  const actual = await importOriginal<{ sharedPlugins: readonly unknown[] }>()
  const pin = {
    id: 'pin',
    label: 'Pin (tests)',
    agentKeys: ['pin.agent'],
    realtimeRoots: ['pin:things'],
    features: {
      pin: {
        label: 'Pin',
        description: 'A fixture flag.',
        defaultState: 'off',
        defaultRolloutUnit: 'tenant',
        environmentGated: false,
      },
    },
  }
  const plugins = [...actual.sharedPlugins, pin]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
})

const now = '2025-06-01T00:00:00Z'
const RUN_ID = '99999999-9999-4999-8999-999999999999'

// ---------------------------------------------------------------------------------- realtime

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
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  message(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) })
  }
  send() {}
  close() {
    this.readyState = 3
  }
}

describe('realtime nudges, parsed and mapped with the app’s contracts', () => {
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

  async function connected() {
    const { queryClient } = renderWithProviders(
      <WebSocketProvider>
        <span />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    const socket = FakeSocket.instances[0] as FakeSocket
    act(() => socket.open())
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const send = (type: string, payload?: unknown) => {
      invalidate.mockClear()
      act(() => socket.message({ type, tenantId: IDS.tenant, at: now, payload }))
      return invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    }
    return send
  }

  it('a core event invalidates its roots', async () => {
    const send = await connected()
    expect(send('member.changed')).toEqual([['members'], ['home']])
  })

  it('access.changed also invalidates every unit’s realtime roots', async () => {
    const send = await connected()
    const keys = send('access.changed')
    expect(keys).toContainEqual(['documents'])
    expect(keys).toContainEqual(['pin:things'])
  })

  it('an entity.changed nudge invalidates the root it names: each unit’s own', async () => {
    const send = await connected()
    expect(contracts.units.length).toBeGreaterThan(0)
    for (const unit of contracts.units) {
      expect(send('entity.changed', { entity: `${unit.id}:rows`, id: 'x' })).toEqual([
        [`${unit.id}:rows`],
      ])
    }
    expect(send('entity.changed', { entity: 'agent-run' })).toEqual([['agent-run'], ['home']])
  })

  it('an event type the kit does not know is dropped: nothing invalidated, no toast', async () => {
    const send = await connected()
    expect(send('pin.custom', { entity: 'pin:things' })).toEqual([])
    expect(useToastStore.getState().toasts).toEqual([])
  })
})

// ---------------------------------------------------------------------------------- agents

const agent = (key: string, unit?: string) => ({
  key,
  title: key,
  description: `${key}.`,
  promptKey: 'pin-agent',
  exclusive: false,
  ...(unit && { unit }),
})

function AgentsProbe() {
  const q = useAgentList()
  if (q.isError) return <p role="alert">{q.error.message}</p>
  if (!q.data) return <p>loading</p>
  return (
    <ul>
      {q.data.items.map(a => (
        <li key={a.key}>{a.key}</li>
      ))}
    </ul>
  )
}

function RunProbe() {
  const q = useAgentRun(RUN_ID)
  if (q.isError) return <p role="alert">{q.error.message}</p>
  return <p>{q.data ? `run of ${q.data.agentKey}` : 'loading'}</p>
}

const runRow = (agentKey: string) => ({
  id: RUN_ID,
  tenantId: IDS.tenant,
  agentKey,
  status: 'succeeded',
  input: {},
  output: null,
  error: null,
  requestedByUserId: IDS.user,
  instanceId: RUN_ID,
  attempt: 0,
  startedAt: now,
  finishedAt: now,
  cancelRequestedAt: null,
  createdAt: now,
  events: [],
  interrupts: [],
})

describe('the agents list and a run, parsed with the app’s agent keys', () => {
  it('parses every agent the app’s units declare, the fixture plugin’s included', async () => {
    const declared = contracts.units.flatMap(unit =>
      ('agentKeys' in unit ? unit.agentKeys : []).map((key: string) => agent(key, unit.id))
    )
    expect(declared.map(a => a.key)).toContain('pin.agent')
    stubFetch({ '/api/agents': { items: declared } })
    renderWithProviders(<AgentsProbe />, { session: makeSession() })
    const list = await screen.findByRole('list')
    expect(
      within(list)
        .getAllByRole('listitem')
        .map(li => li.textContent)
    ).toEqual(declared.map(a => a.key))
  })

  it('an agent no unit declares fails the parse: the query errors, naming the field', async () => {
    stubFetch({
      '/api/agents': { items: [agent('pin.agent'), agent('nobody.agent')] },
    })
    renderWithProviders(<AgentsProbe />, { session: makeSession() })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Response validation failed for /api/agents: items.1.key: Unknown agent'
    )
  })

  it('a unit agent’s run parses; an undeclared agent’s run does not', async () => {
    stubFetch({ [`/api/agents/runs/${RUN_ID}`]: runRow('pin.agent') })
    renderWithProviders(<RunProbe />, { session: makeSession() })
    expect(await screen.findByText('run of pin.agent')).toBeInTheDocument()
    cleanup()

    stubFetch({ [`/api/agents/runs/${RUN_ID}`]: runRow('nobody.agent') })
    renderWithProviders(<RunProbe />, { session: makeSession() })
    expect(await screen.findByRole('alert')).toHaveTextContent('agentKey: Unknown agent')
  })

  it('the runs table’s agent filter offers every agent, in the app’s order', async () => {
    stubFetch({ '/api/agents/runs': paged([]) })
    renderWithProviders(<RunsTable titleOf={key => `title:${key}`} />, {
      session: makeSession({ user: makeUser() }),
    })
    const select = await screen.findByLabelText('Agent')
    const values = within(select)
      .getAllByRole('option')
      .map(o => (o as HTMLOptionElement).value)
    expect(values).toEqual(['', ...contracts.agents.AGENT_KEYS])
    expect(values).toContain('pin.agent')
  })
})

// ---------------------------------------------------------------------------------- features

const flag = (key: string) => ({
  key,
  label: key,
  description: `${key}.`,
  state: 'off',
  rolloutPercent: 0,
  rolloutUnit: 'tenant',
  environmentGated: false,
  availableInEnvironment: true,
  overrideCount: 0,
  updatedAt: null,
})

function FlagsProbe() {
  const q = useFeatureFlags()
  if (q.isError) return <p role="alert">{q.error.message}</p>
  if (!q.data) return <p>loading</p>
  return (
    <ul>
      {q.data.items.map(f => (
        <li key={f.key}>{f.key}</li>
      ))}
    </ul>
  )
}

function OverridesProbe() {
  const q = useFlagOverrides('pin' as FeatureName, true)
  if (q.isError) return <p role="alert">{q.error.message}</p>
  return <p>{q.data ? `overrides of ${q.data.items.map(o => o.flagKey).join(',')}` : 'loading'}</p>
}

const admin = () => makeSession({ user: makeUser({ isGlobalAdmin: true }) })

describe('feature flags, parsed with the app’s flag keys', () => {
  it('parses every flag the app has, the fixture plugin’s included', async () => {
    const keys = [...contracts.features.FEATURE_KEYS]
    expect(keys).toContain('pin')
    stubFetch({ '/api/admin/feature-flags': { items: keys.map(flag) } })
    renderWithProviders(<FlagsProbe />, { session: admin() })
    const list = await screen.findByRole('list')
    expect(
      within(list)
        .getAllByRole('listitem')
        .map(li => li.textContent)
    ).toEqual(keys)
  })

  it('a flag no unit declares fails the parse', async () => {
    stubFetch({ '/api/admin/feature-flags': { items: [flag('pin'), flag('nope')] } })
    renderWithProviders(<FlagsProbe />, { session: admin() })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Response validation failed for /api/admin/feature-flags: items.1.key'
    )
  })

  it('a unit flag’s overrides parse; an undeclared key in them does not', async () => {
    const override = (flagKey: string) => ({
      tenantId: IDS.tenant,
      tenantName: 'Acme',
      flagKey,
      enabled: true,
      updatedAt: now,
    })
    stubFetch({ '/api/admin/feature-flags/pin/overrides': { items: [override('pin')] } })
    renderWithProviders(<OverridesProbe />, { session: admin() })
    expect(await screen.findByText('overrides of pin')).toBeInTheDocument()
    cleanup()

    stubFetch({ '/api/admin/feature-flags/pin/overrides': { items: [override('nope')] } })
    renderWithProviders(<OverridesProbe />, { session: admin() })
    expect(await screen.findByRole('alert')).toHaveTextContent('items.0.flagKey')
  })
})
