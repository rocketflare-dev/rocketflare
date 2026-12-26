/** The banner waits longer than any tab waits to reconnect after a deploy, and shows for an outage. */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConnectionBanner } from '../../src/components/shell/ConnectionBanner'
import { UPGRADE_RECONNECT_MAX_MS } from '../../src/streams/internal/websocketClient'
import { useWebSocketStore } from '../../src/streams/internal/websocketStore'

const setStatus = (status: 'open' | 'closed' | 'connecting') =>
  act(() => useWebSocketStore.getState().setStatus(status))
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  act(() => useWebSocketStore.getState().reset())
  vi.useRealTimers()
})

it('stays away through the longest reconnect after a deploy, and a slow handshake', async () => {
  render(<ConnectionBanner />)
  setStatus('open')
  setStatus('closed')
  await wait(UPGRADE_RECONNECT_MAX_MS)
  setStatus('connecting')
  await wait(2000)
  expect(screen.queryByRole('status')).toBeNull()
  setStatus('open')
  await wait(10_000)
  expect(screen.queryByRole('status')).toBeNull()
})

it('shows for a connection that stays away', async () => {
  render(<ConnectionBanner />)
  setStatus('open')
  setStatus('closed')
  await wait(10_000)
  expect(screen.getByRole('status')).toHaveTextContent('Live updates are reconnecting')
})
