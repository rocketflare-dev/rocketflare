/**
 * What a realtime nudge refreshes, end to end through `WebSocketProvider`: the cache holds a query
 * under every family a nudge could reach — the kit's, the example plugin's, both example domains' —
 * each keyed the way its own hook keys it, and each event must invalidate exactly the families it
 * names and nothing else. `entity.changed { entity }` reaches the family whose root IS the entity
 * string, with no hook-side socket code; an entity Home summarises also refreshes Home.
 */
import type { RealtimeEvent } from '@rocketflare/shared/realtime'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { act, cleanup, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { leaveKeys } from '@/example-hr/ui/query-keys'
import { leadKeys } from '@/example-sales/ui/query-keys'
import { exampleNotesKeys } from '@/plugins/example-feature/ui/query-keys'
import { WebSocketProvider } from '@/ui/components/WebSocketProvider'
import { queryKeys } from '@/ui/lib/query-keys'
import { websocketClient } from '@/ui/lib/websocketClient'
import { useWebSocketStore } from '@/ui/stores/websocketStore'
import { IDS, makeSession, renderWithProviders } from './helpers/renderWithProviders'

class FakeSocket {
  static latest: FakeSocket | null = null
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.latest = this
  }
  send() {}
  close() {
    this.readyState = 3
  }
}

/** One query per family, keyed as the family's own hook keys it. */
const CACHED: Record<string, QueryKey> = {
  members: queryKeys.members.list({ page: 1 }),
  invitations: queryKeys.invitations.list({}),
  pendingInvitations: queryKeys.pendingInvitations.all,
  notifications: queryKeys.notifications.unreadCount,
  home: queryKeys.home.summary,
  agentRuns: queryKeys.agentRuns.list({}),
  agentRun: queryKeys.agentRuns.detail('run-1'),
  agentRunAgui: queryKeys.agentRunAgui.detail('run-1'),
  agents: queryKeys.agents.list,
  documents: queryKeys.documents.list({}),
  knowledge: queryKeys.knowledge.review({}),
  activity: queryKeys.activity.list({}),
  groups: queryKeys.groups.mine,
  notes: exampleNotesKeys.list(1),
  leave: leaveKeys.list(1),
  leads: leadKeys.list(1),
}

function seed(queryClient: QueryClient) {
  for (const key of Object.values(CACHED)) queryClient.setQueryData(key, { seeded: true })
}

/** The names in `CACHED` whose query is invalidated now, sorted. */
function invalidated(queryClient: QueryClient): string[] {
  return Object.entries(CACHED)
    .filter(([, key]) => queryClient.getQueryState(key)?.isInvalidated)
    .map(([name]) => name)
    .sort()
}

async function mount() {
  const { queryClient } = renderWithProviders(
    <WebSocketProvider>
      <span />
    </WebSocketProvider>,
    { session: makeSession() }
  )
  await waitFor(() => expect(FakeSocket.latest).not.toBeNull())
  act(() => {
    const socket = FakeSocket.latest as FakeSocket
    socket.readyState = 1
    socket.onopen?.()
  })
  return queryClient
}

function nudge(queryClient: QueryClient, event: Omit<RealtimeEvent, 'tenantId' | 'at'>) {
  seed(queryClient)
  act(() =>
    FakeSocket.latest?.onmessage?.({
      data: JSON.stringify({ ...event, tenantId: IDS.tenant, at: new Date().toISOString() }),
    })
  )
  return invalidated(queryClient)
}

const entity = (name: string) => ({ type: 'entity.changed' as const, payload: { entity: name } })

describe('what a realtime nudge invalidates', () => {
  beforeEach(() => {
    FakeSocket.latest = null
    websocketClient.setFactory(url => new FakeSocket(url) as unknown as WebSocket)
  })
  afterEach(() => {
    cleanup()
    websocketClient.disconnect()
    websocketClient.setFactory(null)
    useWebSocketStore.getState().reset()
  })

  it('a kit entity: its family and Home, never the run stream it would wipe', async () => {
    const queryClient = await mount()
    expect(nudge(queryClient, entity('agent-run'))).toEqual(['agentRun', 'agentRuns', 'home'])
    expect(nudge(queryClient, entity('activity'))).toEqual(['activity'])
    expect(nudge(queryClient, entity('groups'))).toEqual(['groups'])
  })

  it('the example plugin’s entity: its own family only', async () => {
    const queryClient = await mount()
    expect(nudge(queryClient, entity('example-feature:notes'))).toEqual(['notes'])
  })

  it('each example domain’s entity: its own family only', async () => {
    const queryClient = await mount()
    expect(nudge(queryClient, entity('example-sales:leads'))).toEqual(['leads'])
    expect(nudge(queryClient, entity('example-hr:leave-requests'))).toEqual(['leave'])
  })

  it('a typed event: the families its table names', async () => {
    const queryClient = await mount()
    expect(nudge(queryClient, { type: 'member.changed' })).toEqual(['home', 'members'])
    expect(nudge(queryClient, { type: 'invitation.changed' })).toEqual([
      'home',
      'invitations',
      'pendingInvitations',
    ])
    expect(nudge(queryClient, { type: 'access.changed' })).toEqual([
      'documents',
      'groups',
      'home',
      'knowledge',
    ])
  })
})
