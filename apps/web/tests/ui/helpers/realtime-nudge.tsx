/**
 * Drive `WebSocketProvider` with a fake socket and read what a nudge invalidated: `mountRealtime()`
 * renders the provider signed in and opens the socket; `nudge(client, cached, event)` seeds a query
 * under every key in `cached`, delivers the event, and answers the names of the queries it
 * invalidated, sorted. Call `resetRealtime()` after each test.
 */

import { WebSocketProvider } from '@rocketflare/kit-ui/components/shell/WebSocketProvider'
import type { RealtimeEvent } from '@rocketflare/shared/realtime'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { act, cleanup, waitFor } from '@testing-library/react'
import { expect } from 'vitest'
import { websocketClient } from '../../../../../packages/kit-ui/src/streams/websocketClient'
import { useWebSocketStore } from '../../../../../packages/kit-ui/src/streams/websocketStore'
import { IDS, makeSession, renderWithProviders } from './renderWithProviders'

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

/** Render `WebSocketProvider` signed in with a tenant, over a fake socket, and open it. */
export async function mountRealtime(): Promise<QueryClient> {
  FakeSocket.latest = null
  websocketClient.setFactory(url => new FakeSocket(url) as unknown as WebSocket)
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

export function resetRealtime() {
  cleanup()
  websocketClient.disconnect()
  websocketClient.setFactory(null)
  useWebSocketStore.getState().reset()
}

/** `entity.changed { entity }`, the nudge a service sends for one record. */
export const entityChanged = (entity: string) => ({
  type: 'entity.changed' as const,
  payload: { entity },
})

/** Seed `cached`, deliver `event`, answer the names in `cached` whose query it invalidated. */
export function nudge(
  queryClient: QueryClient,
  cached: Readonly<Record<string, QueryKey>>,
  event: Omit<RealtimeEvent, 'tenantId' | 'at'>
): string[] {
  for (const key of Object.values(cached)) queryClient.setQueryData(key, { seeded: true })
  act(() =>
    FakeSocket.latest?.onmessage?.({
      data: JSON.stringify({ ...event, tenantId: IDS.tenant, at: new Date().toISOString() }),
    })
  )
  return Object.entries(cached)
    .filter(([, key]) => queryClient.getQueryState(key)?.isInvalidated)
    .map(([name]) => name)
    .sort()
}
