/**
 * `WebSocketProvider`: connects only when authenticated with a tenant, reconnects on tenant
 * switch, turns events into `queryKeys` invalidations (`notification.created` → `['notifications']`
 * + a toast) and the invalidation table only names real query-key families: the app's, as its UI
 * assembly merges them (`kitUi.queryKeys`), so a unit's `realtimeRoots` are checked as well.
 * A burst of events never cancels the refetch under way, and a socket that opens again after a loss
 * refetches the queries marked `refetchOnSocketOpen`. Reconnect/backoff mechanics are covered in
 * websocket-client.test.ts.
 */

import { REALTIME_INVALIDATIONS } from '@kit-app/shared/realtime'
import { kitUi } from '@kit-app/ui/kit'
import {
  IDS,
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { useQuery } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '../../src/api/query-keys'
import { useToastStore } from '../../src/components/shared/Toast'
import { WebSocketProvider } from '../../src/components/shell/WebSocketProvider'
import { WebSocketStatus } from '../../src/components/shell/WebSocketStatus'
import {
  useAgentRun,
  useAgentRunRow,
  useAgentRuns,
  useAwaitingInterruptCount,
} from '../../src/hooks/useAgents'
import { useMyReviewCount } from '../../src/hooks/useKnowledgeReviewCount'
import { useNotifications, useUnreadCount } from '../../src/hooks/useNotifications'
import { websocketClient } from '../../src/streams/internal/websocketClient'
import { useWebSocketStore } from '../../src/streams/internal/websocketStore'

class FakeSocket {
  static instances: FakeSocket[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  closedWith: [number, string] | null = null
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
  close(code: number, reason: string) {
    this.readyState = 3
    this.closedWith = [code, reason]
  }
}

const latest = () => FakeSocket.instances.at(-1) as FakeSocket

/** Every family root in a query-key object (the first key element). */
function queryKeyRoots(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) {
    if (typeof node[0] === 'string') out.add(node[0])
  } else if (typeof node === 'function') {
    queryKeyRoots((node as (f?: object) => unknown)(), out)
  } else if (node && typeof node === 'object') {
    for (const v of Object.values(node)) queryKeyRoots(v, out)
  }
  return out
}

describe('REALTIME_INVALIDATIONS', () => {
  it('only names roots that exist in the app’s merged query keys', () => {
    const roots = queryKeyRoots(kitUi.queryKeys)
    for (const keys of Object.values(REALTIME_INVALIDATIONS)) {
      for (const key of keys) expect(roots).toContain(key[0])
    }
    expect(REALTIME_INVALIDATIONS['notification.created']).toEqual([queryKeys.notifications.all])
    expect(REALTIME_INVALIDATIONS['invitation.changed']).toEqual([
      queryKeys.invitations.all,
      queryKeys.pendingInvitations.all,
      queryKeys.home.all,
    ])
  })
})

describe('WebSocketProvider', () => {
  beforeEach(() => {
    FakeSocket.instances = []
    websocketClient.setFactory(url => new FakeSocket(url) as unknown as WebSocket)
  })
  afterEach(() => {
    // Unmount first so the store reset below is not a state update on a mounted tree.
    cleanup()
    websocketClient.disconnect()
    websocketClient.setFactory(null)
    useWebSocketStore.getState().reset()
    useToastStore.setState({ toasts: [] })
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not connect while signed out', async () => {
    renderWithProviders(
      <WebSocketProvider>
        <WebSocketStatus />
      </WebSocketProvider>,
      { session: null }
    )
    await waitFor(() => expect(document.querySelector('[data-status]')).not.toBeNull())
    expect(FakeSocket.instances).toHaveLength(0)
    expect(document.querySelector('[data-status]')?.getAttribute('data-status')).toBe('closed')
  })

  it('does not connect for a signed-in user with no tenant', async () => {
    renderWithProviders(
      <WebSocketProvider>
        <span />
      </WebSocketProvider>,
      { session: makeSession({ tenant: null }) }
    )
    await act(async () => {})
    expect(FakeSocket.instances).toHaveLength(0)
  })

  it('connects to /ws?tenantId= once authenticated with a tenant and shows the status dot', async () => {
    renderWithProviders(
      <WebSocketProvider>
        <WebSocketStatus />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    expect(latest().url).toBe(`ws://localhost:3000/ws?tenantId=${IDS.tenant}`)
    expect(document.querySelector('[data-status]')?.getAttribute('data-status')).toBe('connecting')
    act(() => latest().open())
    await waitFor(() =>
      expect(document.querySelector('[data-status]')?.getAttribute('data-status')).toBe('open')
    )
    expect(document.querySelector('[role="status"]')).toHaveAttribute(
      'aria-label',
      'Realtime connected'
    )
  })

  it('invalidates the mapped query keys and toasts on notification.created', async () => {
    const { queryClient } = renderWithProviders(
      <WebSocketProvider>
        <span />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    act(() => latest().open())

    act(() =>
      latest().message({
        type: 'notification.created',
        tenantId: IDS.tenant,
        at: new Date().toISOString(),
        payload: { id: 'n1', title: 'Mia joined Acme' },
      })
    )
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.notifications.all })
    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ type: 'info', message: 'Mia joined Acme' }),
    ])

    invalidate.mockClear()
    act(() =>
      latest().message({
        type: 'invitation.changed',
        tenantId: IDS.tenant,
        at: new Date().toISOString(),
      })
    )
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.invitations.all })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.pendingInvitations.all })
    expect(useToastStore.getState().toasts).toHaveLength(1)

    invalidate.mockClear()
    act(() =>
      latest().message({
        type: 'entity.changed',
        tenantId: IDS.tenant,
        at: new Date().toISOString(),
        payload: { entity: 'activity', id: 'a1' },
      })
    )
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['activity'] })
  })

  it('reconnects to the new tenant when the session switches', async () => {
    const { queryClient } = renderWithProviders(
      <WebSocketProvider>
        <span />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    const first = latest()
    act(() => first.open())
    act(() => {
      queryClient.setQueryData(
        queryKeys.auth.session,
        makeSession({ tenant: makeTenant({ id: IDS.otherTenant, slug: 'other' }) })
      )
    })
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
    expect(first.closedWith).toEqual([1000, 'client disconnect'])
    expect(latest().url).toContain(`tenantId=${IDS.otherTenant}`)

    act(() => {
      queryClient.setQueryData(queryKeys.auth.session, null)
    })
    await waitFor(() => expect(latest().closedWith).toEqual([1000, 'client disconnect']))
    expect(useWebSocketStore.getState().status).toBe('closed')
  })

  const membersChanged = () => ({
    type: 'entity.changed',
    tenantId: IDS.tenant,
    at: new Date().toISOString(),
    payload: { entity: 'members' },
  })

  /** A page over one query whose answers the test gives by hand. */
  function pageWithHeldAnswers() {
    const answers: ((value: string) => void)[] = []
    const fetchRows = vi.fn(() => new Promise<string>(resolve => answers.push(resolve)))
    function Page() {
      const { data } = useQuery({ queryKey: ['members'], queryFn: fetchRows })
      return <p>{data ?? 'nothing yet'}</p>
    }
    const view = renderWithProviders(
      <WebSocketProvider>
        <Page />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    return { ...view, fetchRows, answer: (i: number, value: string) => answers[i]?.(value) }
  }

  it('a burst of events lets the refetch under way finish, then runs one more', async () => {
    const { fetchRows, answer } = pageWithHeldAnswers()
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    act(() => latest().open())
    await act(async () => answer(0, 'first'))
    expect(await screen.findByText('first')).toBeInTheDocument()

    act(() => {
      for (let i = 0; i < 20; i++) latest().message(membersChanged())
    })
    expect(fetchRows).toHaveBeenCalledTimes(2)
    await act(async () => answer(1, 'during the burst'))
    expect(await screen.findByText('during the burst')).toBeInTheDocument()
    await waitFor(() => expect(fetchRows).toHaveBeenCalledTimes(3))
    await act(async () => answer(2, 'after it'))
    expect(await screen.findByText('after it')).toBeInTheDocument()
    expect(fetchRows).toHaveBeenCalledTimes(3)
  })

  it('an event during a first load is followed by a refetch, since the load may predate it', async () => {
    const { fetchRows, answer } = pageWithHeldAnswers()
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    act(() => latest().open())
    act(() => latest().message(membersChanged()))
    expect(fetchRows).toHaveBeenCalledTimes(1)
    await act(async () => answer(0, 'before the event'))
    await waitFor(() => expect(fetchRows).toHaveBeenCalledTimes(2))
    await act(async () => answer(1, 'after the event'))
    expect(await screen.findByText('after the event')).toBeInTheDocument()
    expect(fetchRows).toHaveBeenCalledTimes(2)
  })

  it('a refetch that never answers holds the next event back for five seconds at most', async () => {
    const { fetchRows, answer } = pageWithHeldAnswers()
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    act(() => latest().open())
    await act(async () => answer(0, 'first'))
    expect(await screen.findByText('first')).toBeInTheDocument()
    vi.useFakeTimers()
    try {
      act(() => latest().message(membersChanged()))
      act(() => latest().message(membersChanged()))
      expect(fetchRows).toHaveBeenCalledTimes(2)
      await act(() => vi.advanceTimersByTimeAsync(5000))
      expect(fetchRows).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refetches the marked queries when the socket opens again, never on its first open', async () => {
    const marked = vi.fn(async () => 1)
    const plain = vi.fn(async () => 1)
    function Page() {
      useQuery({ queryKey: ['marked'], queryFn: marked, meta: { refetchOnSocketOpen: true } })
      useQuery({ queryKey: ['plain'], queryFn: plain })
      return null
    }
    renderWithProviders(
      <WebSocketProvider>
        <Page />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    await waitFor(() => expect(marked).toHaveBeenCalledTimes(1))
    await act(async () => latest().open())
    expect(marked).toHaveBeenCalledTimes(1)

    vi.spyOn(Math, 'random').mockReturnValue(0)
    // 1012: the Worker was replaced.
    act(() => FakeSocket.instances[0]?.onclose?.({ code: 1012, reason: '' }))
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
    expect(marked).toHaveBeenCalledTimes(1)
    act(() => latest().open())
    await waitFor(() => expect(marked).toHaveBeenCalledTimes(2))
    expect(plain).toHaveBeenCalledTimes(1)
  })

  it('refetches them too when the first attempt failed: events were lost since the page loaded', async () => {
    const marked = vi.fn(async () => 1)
    function Page() {
      useQuery({ queryKey: ['marked'], queryFn: marked, meta: { refetchOnSocketOpen: true } })
      return null
    }
    renderWithProviders(
      <WebSocketProvider>
        <Page />
      </WebSocketProvider>,
      { session: makeSession() }
    )
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1))
    await waitFor(() => expect(marked).toHaveBeenCalledTimes(1))
    vi.spyOn(Math, 'random').mockReturnValue(0)
    act(() => latest().onclose?.({ code: 1006, reason: '' }))
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(2))
    act(() => latest().open())
    await waitFor(() => expect(marked).toHaveBeenCalledTimes(2))
  })

  it('marks the kit’s own live queries: the bell, the runs and the nav’s counts', async () => {
    stubFetch({
      '/api/notifications/unread-count': { count: 0 },
      '/api/': { items: [], pagination: { page: 1, pageSize: 1, total: 0, totalPages: 0 } },
    })
    function Page() {
      useUnreadCount()
      useNotifications()
      useAgentRuns()
      useAgentRun('run-1')
      useAgentRunRow('run-1')
      useAwaitingInterruptCount()
      useMyReviewCount()
      return null
    }
    const { queryClient } = renderWithProviders(<Page />, { session: makeSession() })
    const unmarked = queryClient
      .getQueryCache()
      .getAll()
      .filter(query => query.queryKey[0] !== 'auth' && !query.meta?.refetchOnSocketOpen)
    expect(unmarked.map(query => query.queryKey)).toEqual([])
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(6)
  })
})
