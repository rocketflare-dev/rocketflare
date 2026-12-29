/**
 * Singleton WebSocket client, outside the React lifecycle. Same-origin `/ws?tenantId=` so the
 * Vite proxy forwards it in dev and the Worker serves it deployed. Reconnects with exponential
 * backoff + full jitter (1 s → 30 s cap) so a fleet of tabs recovering from one drop does not
 * stampede the hub; a close with code 1001/1012 or an "upgraded"/"new version" reason means the
 * Worker was redeployed (Durable Objects evict sockets on a new version) and reconnects within 5 s,
 * each tab at its own moment, without counting as a failure (and asks `/api/health` which build serves: `api/app-version.ts`). Sends `{"type":"ping"}` every 30 s — the DO answers without waking.
 *
 * A socket can be gone with no close event (a laptop that slept, a changed network). So a ping with
 * nothing heard within 10 s ends the socket and reconnects, and the page becoming visible or the network
 * coming back pings at once.
 *
 * State is pushed into `streams/internal/websocketStore.ts`; events go to `onEvent` subscribers
 * (`WebSocketProvider` turns them into query invalidations). Components never touch this module.
 */
import {
  type RealtimeEvent,
  realtimeEventSchema,
} from '@rocketflare/kit-contracts/registry/realtime'
import { checkAppVersion } from '../../api/app-version'
import { useWebSocketStore } from './websocketStore'

export const BASE_BACKOFF_MS = 1000
export const MAX_BACKOFF_MS = 30_000
/** After a deploy closed every tab's socket at once: the soonest and the latest one comes back. */
export const UPGRADE_RECONNECT_MIN_MS = 100
export const UPGRADE_RECONNECT_MAX_MS = 5000
export const HEARTBEAT_MS = 30_000
/** Nothing heard for this long after a ping: the socket is dead, whatever its state says. */
export const PONG_TIMEOUT_MS = 10_000
/** Close codes the runtime uses when the Worker behind the socket was replaced. */
export const UPGRADE_CLOSE_CODES = new Set([1001, 1012])
/** `WebSocket.OPEN`, without depending on the global (tests inject a factory). */
const OPEN = 1

/** Full-jitter exponential backoff: uniform in `[base/2, base]`, `base = min(1s · 2^attempt, 30s)`. */
export function computeBackoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1), MAX_BACKOFF_MS)
  return Math.round(base / 2 + random() * (base / 2))
}

export function computeUpgradeDelay(random: () => number = Math.random): number {
  const spread = UPGRADE_RECONNECT_MAX_MS - UPGRADE_RECONNECT_MIN_MS
  return Math.round(UPGRADE_RECONNECT_MIN_MS + random() * spread)
}

/** A deploy closed the socket: no backoff, the new version is already serving. */
export function isUpgradeClose(code: number, reason = ''): boolean {
  if (UPGRADE_CLOSE_CODES.has(code)) return true
  const text = reason.toLowerCase()
  return text.includes('upgraded') || text.includes('new version')
}

export function websocketUrl(tenantId: string, origin = window.location.origin): string {
  return `${origin.replace(/^http/, 'ws')}/ws?tenantId=${encodeURIComponent(tenantId)}`
}

export type EventListener = (event: RealtimeEvent) => void

/** Pluggable so tests inject a fake without touching `globalThis.WebSocket`. */
export type WebSocketFactory = (url: string) => WebSocket

class WebSocketClient {
  private ws: WebSocket | null = null
  private tenantId: string | null = null
  /** Increments on every connect/disconnect so stale socket callbacks are ignored. */
  private generation = 0
  private attempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<EventListener>()
  private factory: WebSocketFactory = url => new WebSocket(url)

  /** Test seam. */
  setFactory(factory: WebSocketFactory | null): void {
    this.factory = factory ?? (url => new WebSocket(url))
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Idempotent for the same tenant; a different tenant tears the socket down and reconnects. */
  connect(tenantId: string): void {
    if (this.tenantId === tenantId && (this.ws || this.reconnectTimer)) return
    if (this.tenantId !== tenantId) this.teardown()
    this.tenantId = tenantId
    this.watchPage()
    this.attempt = 0
    this.open()
  }

  disconnect(): void {
    this.teardown()
    document.removeEventListener('visibilitychange', this.onVisible)
    window.removeEventListener('online', this.ping)
    this.tenantId = null
    useWebSocketStore.getState().setStatus('closed')
  }

  getAttempt(): number {
    return this.attempt
  }

  /** Adding a listener twice is adding it once. */
  private watchPage(): void {
    document.addEventListener('visibilitychange', this.onVisible)
    window.addEventListener('online', this.ping)
  }

  private readonly onVisible = (): void => {
    if (document.visibilityState === 'visible') this.ping()
  }

  /** Ask the open socket for an answer; one already awaited is not asked for again. */
  private readonly ping = (): void => {
    if (this.ws?.readyState !== OPEN) return
    this.ws.send(JSON.stringify({ type: 'ping' }))
    this.pongTimer ??= setTimeout(() => {
      // Its close event may take minutes to come, so it is not waited for.
      this.teardown()
      this.scheduleReconnect(false)
    }, PONG_TIMEOUT_MS)
  }

  private heard(): void {
    if (this.pongTimer) clearTimeout(this.pongTimer)
    this.pongTimer = null
  }

  private teardown(): void {
    this.generation++
    this.clearTimers()
    if (this.ws) {
      const ws = this.ws
      this.ws = null
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      try {
        ws.close(1000, 'client disconnect')
      } catch {
        // already closed
      }
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.reconnectTimer = null
    this.heartbeatTimer = null
    this.heard()
  }

  private open(): void {
    if (!this.tenantId) return
    const store = useWebSocketStore.getState()
    const generation = ++this.generation
    store.setStatus('connecting', this.attempt)

    let ws: WebSocket
    try {
      ws = this.factory(websocketUrl(this.tenantId))
    } catch {
      this.scheduleReconnect(false)
      return
    }
    this.ws = ws

    ws.onopen = () => {
      if (generation !== this.generation) return
      this.attempt = 0
      useWebSocketStore.getState().setStatus('open')
      this.heartbeatTimer = setInterval(this.ping, HEARTBEAT_MS)
    }

    ws.onmessage = ({ data }) => {
      if (generation !== this.generation) return
      this.heard()
      if (typeof data !== 'string') return
      let parsed: unknown
      try {
        parsed = JSON.parse(data)
      } catch {
        return
      }
      if ((parsed as { type?: unknown })?.type === 'pong') return
      const result = realtimeEventSchema.safeParse(parsed)
      if (!result.success) return
      const event = result.data
      if (event.type === 'ping') return
      useWebSocketStore.getState().setLastEvent(event)
      for (const listener of this.listeners) listener(event)
    }

    ws.onclose = event => {
      if (generation !== this.generation) return
      this.ws = null
      this.clearTimers()
      const upgraded = isUpgradeClose(event.code, event.reason)
      // A deploy closed it: ask which build serves now, for a tab that makes no call of its own.
      if (upgraded) void checkAppVersion()
      this.scheduleReconnect(upgraded)
    }

    ws.onerror = () => {
      // The matching `close` event carries the reconnect; nothing to do here.
    }
  }

  private scheduleReconnect(upgraded: boolean): void {
    if (!this.tenantId) return
    const delay = upgraded ? computeUpgradeDelay() : computeBackoffDelay(++this.attempt)
    useWebSocketStore.getState().setStatus('closed', this.attempt)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.open()
    }, delay)
  }
}

export const websocketClient = new WebSocketClient()
