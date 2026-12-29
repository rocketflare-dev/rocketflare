/**
 * The bell: one request for its list and its count, no polling, and a window coming back into focus
 * reads again only while the live connection is down (open, its events do that).
 */
import { makeSession, renderWithProviders, stubFetch } from '@rocketflare/kit-testkit/integration'
import { focusManager } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NotificationsBell } from '../../src/components/shell/NotificationsBell'
import { useWebSocketStore } from '../../src/streams/internal/websocketStore'

afterEach(() => {
  vi.useRealTimers()
  focusManager.setFocused(undefined)
  useWebSocketStore.getState().reset()
  vi.unstubAllGlobals()
  cleanup()
})

const comeBack = async () => {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

describe('NotificationsBell', () => {
  it('counts from the list it shows, asks once, and never polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetched = stubFetch({
      '/api/notifications': {
        items: [],
        pagination: { page: 1, pageSize: 5, total: 7, totalPages: 2 },
      },
    })
    renderWithProviders(<NotificationsBell />, { session: makeSession() })
    await screen.findByLabelText('Notifications, 7 unread')
    act(() => useWebSocketStore.getState().setStatus('open'))
    const asked = () =>
      fetched.mock.calls.map(([input]) => String(input)).filter(url => url.includes('/api/notif'))
    await act(async () => vi.advanceTimersByTimeAsync(60 * 60_000))
    await comeBack()
    expect(asked()).toEqual([expect.stringContaining('unreadOnly=true')])

    act(() => useWebSocketStore.getState().setStatus('closed'))
    await comeBack()
    await waitFor(() => expect(asked()).toHaveLength(2))
  })
})
