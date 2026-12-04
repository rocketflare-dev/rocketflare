/**
 * Realtime bridge: connects the singleton `websocketClient` once `useAuth()` is
 * authenticated AND has a tenant, reconnects when the tenant changes, disconnects on sign-out.
 * Every event becomes query invalidations through the app's `invalidationsFor` (`useContracts()`,
 * which adds every unit's `access.changed` roots to the kit's) — the client re-queries, it never
 * applies a payload as state — and a `notification.created` shows a toast. Components subscribe
 * to query state, never to the socket.
 */
import type { RealtimeEvent } from '@rocketflare/kit-contracts/registry/realtime'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { useContracts } from '../../kit-ui'
import { websocketClient } from '../../streams/internal/websocketClient'
import { showToast } from '../shared/Toast'

function notificationTitle(event: RealtimeEvent): string {
  const payload = event.payload as { title?: unknown } | undefined
  return typeof payload?.title === 'string' && payload.title ? payload.title : 'New notification'
}

export function WebSocketProvider({ children }: { children: ReactNode }) {
  const { status, tenant } = useAuth()
  const queryClient = useQueryClient()
  const { invalidationsFor } = useContracts().realtime
  const tenantId = status === 'authenticated' ? (tenant?.id ?? null) : null

  useEffect(() => {
    if (!tenantId) {
      websocketClient.disconnect()
      return
    }
    websocketClient.connect(tenantId)
    // Sign-out / tenant loss disconnects via the branch above; a tenant switch reconnects in place.
  }, [tenantId])

  useEffect(
    () =>
      websocketClient.onEvent(event => {
        for (const queryKey of invalidationsFor(event)) {
          void queryClient.invalidateQueries({ queryKey })
        }
        if (event.type === 'notification.created') showToast(notificationTitle(event), 'info')
      }),
    [queryClient, invalidationsFor]
  )

  return <>{children}</>
}
