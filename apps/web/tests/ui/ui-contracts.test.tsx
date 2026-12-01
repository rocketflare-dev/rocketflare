/**
 * What the UI parses with the app's COMPOSED contracts — the closed agent, feature and realtime
 * sets every unit opens — and what a parse failure does. Pinned on what the app hands the kit's UI,
 * so a reader that parsed with the kit's own members alone (no plugin, no domain) fails here.
 *
 * A fixture plugin is appended to the shared barrel (`vi.mock`, so this file runs in
 * `ui-isolated`): it declares an `access.changed` realtime root, an agent and a flag, which no
 * shipped unit does for the first. The example plugin and the two example domains are the app's own.
 *
 * - Realtime: a core event invalidates its roots; `access.changed` also invalidates every unit's
 *   `realtimeRoots`; an `entity.changed` nudge invalidates the root it names (a plugin's, a
 *   domain's); an event type the kit does not know is dropped by the socket client, nothing invalidated.
 * - The agents list parses a core (example) agent, a plugin's and a domain's; an agent no unit
 *   declares fails the parse, and the query errors with the response-validation message.
 * - The runs table's agent filter offers every agent key, a plugin's and a domain's included.
 * - Feature flags (`/admin`) parse a core flag, a plugin's, a domain's and the fixture's; a flag no
 *   unit declares fails the parse.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RunsTable } from '@/ui/components/agents/RunsTable'
import { useToastStore } from '@/ui/components/shared/Toast'
import { WebSocketProvider } from '@/ui/components/WebSocketProvider'
import { useAgentList, useAgentRun } from '@/ui/hooks/useAgents'
import { useFeatureFlags, useFlagOverrides } from '@/ui/hooks/useFeatureFlags'
import { websocketClient } from '@/ui/lib/websocketClient'
import { useWebSocketStore } from '@/ui/stores/websocketStore'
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

  it('an entity.changed nudge invalidates the root it names: a plugin’s, a domain’s', async () => {
    const send = await connected()
    expect(send('entity.changed', { entity: 'example-feature:notes' })).toEqual([
      ['example-feature:notes'],
    ])
    expect(send('entity.changed', { entity: 'example-sales:leads', id: 'x' })).toEqual([
      ['example-sales:leads'],
    ])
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
  promptKey: 'summarize-text',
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
  it('parses a core agent, a plugin’s, a domain’s and the fixture plugin’s', async () => {
    stubFetch({
      '/api/agents': {
        items: [
          agent('summarize-text', 'core'),
          agent('example-feature.note-stats', 'example-feature'),
          agent('example-sales.qualify-lead', 'example-sales'),
          agent('pin.agent', 'pin'),
        ],
      },
    })
    renderWithProviders(<AgentsProbe />, { session: makeSession() })
    const list = await screen.findByRole('list')
    expect(
      within(list)
        .getAllByRole('listitem')
        .map(li => li.textContent)
    ).toEqual([
      'summarize-text',
      'example-feature.note-stats',
      'example-sales.qualify-lead',
      'pin.agent',
    ])
  })

  it('an agent no unit declares fails the parse: the query errors, naming the field', async () => {
    stubFetch({
      '/api/agents': { items: [agent('summarize-text'), agent('nobody.agent')] },
    })
    renderWithProviders(<AgentsProbe />, { session: makeSession() })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Response validation failed for /api/agents: items.1.key: Unknown agent'
    )
  })

  it('a domain agent’s run parses; an undeclared agent’s run does not', async () => {
    stubFetch({ [`/api/agents/runs/${RUN_ID}`]: runRow('example-sales.lead-follow-up') })
    renderWithProviders(<RunProbe />, { session: makeSession() })
    expect(await screen.findByText('run of example-sales.lead-follow-up')).toBeInTheDocument()
    cleanup()

    stubFetch({ [`/api/agents/runs/${RUN_ID}`]: runRow('nobody.agent') })
    renderWithProviders(<RunProbe />, { session: makeSession() })
    expect(await screen.findByRole('alert')).toHaveTextContent('agentKey: Unknown agent')
  })

  it('the runs table’s agent filter offers every agent, a plugin’s and a domain’s included', async () => {
    stubFetch({ '/api/agents/runs': paged([]) })
    renderWithProviders(<RunsTable titleOf={key => `title:${key}`} />, {
      session: makeSession({ user: makeUser() }),
    })
    const select = await screen.findByLabelText('Agent')
    const values = within(select)
      .getAllByRole('option')
      .map(o => (o as HTMLOptionElement).value)
    expect(values).toEqual([
      '',
      'summarize-text',
      'research-topic',
      'triage-research',
      'example-feature.note-stats',
      'pin.agent',
      'example-sales.qualify-lead',
      'example-sales.lead-follow-up',
    ])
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
  const q = useFlagOverrides('example-hr', true)
  if (q.isError) return <p role="alert">{q.error.message}</p>
  return <p>{q.data ? `overrides of ${q.data.items.map(o => o.flagKey).join(',')}` : 'loading'}</p>
}

const admin = () => makeSession({ user: makeUser({ isGlobalAdmin: true }) })

describe('feature flags, parsed with the app’s flag keys', () => {
  it('parses a core flag, a plugin’s, both domains’ and the fixture plugin’s', async () => {
    stubFetch({
      '/api/admin/feature-flags': {
        items: ['mcp', 'example-feature', 'example-hr', 'example-sales', 'pin'].map(flag),
      },
    })
    renderWithProviders(<FlagsProbe />, { session: admin() })
    const list = await screen.findByRole('list')
    expect(
      within(list)
        .getAllByRole('listitem')
        .map(li => li.textContent)
    ).toEqual(['mcp', 'example-feature', 'example-hr', 'example-sales', 'pin'])
  })

  it('a flag no unit declares fails the parse', async () => {
    stubFetch({ '/api/admin/feature-flags': { items: [flag('mcp'), flag('nope')] } })
    renderWithProviders(<FlagsProbe />, { session: admin() })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Response validation failed for /api/admin/feature-flags: items.1.key'
    )
  })

  it('a domain flag’s overrides parse; an undeclared key in them does not', async () => {
    const override = (flagKey: string) => ({
      tenantId: IDS.tenant,
      tenantName: 'Acme',
      flagKey,
      enabled: true,
      updatedAt: now,
    })
    stubFetch({
      '/api/admin/feature-flags/example-hr/overrides': { items: [override('example-hr')] },
    })
    renderWithProviders(<OverridesProbe />, { session: admin() })
    expect(await screen.findByText('overrides of example-hr')).toBeInTheDocument()
    cleanup()

    stubFetch({ '/api/admin/feature-flags/example-hr/overrides': { items: [override('nope')] } })
    renderWithProviders(<OverridesProbe />, { session: admin() })
    expect(await screen.findByRole('alert')).toHaveTextContent('items.0.flagKey')
  })
})
