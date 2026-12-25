/**
 * A nudge from somewhere with no `waitUntil` — a queue handler, a cron task, a Workflow step.
 *
 * `@rocketflare/kit-core/realtime/internal/realtime` sends through a `Realtime`'s `defer`, which is
 * `waitUntil` on the request path. A background context has no such thing: the invocation ends when
 * the handler returns, so anything handed to a `defer` that resolves to "await it inline" must
 * actually BE awaited, and anything handed to one that drops it is lost.
 *
 * So this builds a `Realtime` whose `defer` collects, and awaits the collection — the core runtime
 * does the same thing for Workflow steps (`createStepRealtime`), and this is the plugin-facing
 * spelling of it, kept here rather than imported from the agent runtime, which a plugin that
 * never runs an agent should not have to load.
 *
 * It takes the hub itself — `ctx.platform.realtime` of the context that is nudging, built once by
 * the invocation — never bindings: this file names no runtime. Building a hub from bindings is the
 * platform's choice (kit-platform-cloudflare's `realtime.ts`), not the SDK's.
 */

import type { RealtimeEvent } from '@rocketflare/kit-contracts/registry/realtime'
import { notificationAnnouncer } from '@rocketflare/kit-core/events/internal/notification-events'
import type { RealtimeHub } from '@rocketflare/kit-core/platform/types'
import type { Realtime } from '@rocketflare/kit-core/realtime/internal/realtime'
import {
  nudge,
  nudgeUser,
  nudgeUsers,
  realtimeEvent,
} from '@rocketflare/kit-core/realtime/internal/realtime'
import type { PluginContext } from './types'

export interface StepRealtime {
  /** The `Realtime` a core-shaped service takes as its trailing optional argument. */
  realtime: Realtime
  /** Await every send collected so far. Failures are swallowed — a nudge is never load-bearing. */
  settle(): Promise<void>
  nudgeEntity(tenantId: string, entity: string, id?: string): Promise<void>
  send(event: RealtimeEvent): Promise<void>
  sendToUser(userId: string, event: RealtimeEvent): Promise<void>
  sendToUsers(userIds: string[], event: RealtimeEvent): Promise<void>
}

/**
 * A collecting `Realtime` over a hub (`null`: every nudge a no-op). Pass the context too where
 * `notify` takes its `realtime`, so that the notification is announced (`kit.notification.created`).
 */
export function stepRealtime(
  hub: RealtimeHub | null,
  ctx?: Pick<PluginContext, 'db' | 'platform' | 'units' | 'logger'>
): StepRealtime {
  const pending: Promise<unknown>[] = []
  const realtime: Realtime = {
    defer: fn => {
      pending.push(fn().catch(() => {}))
    },
    hub,
    ...(ctx && { announceNotifications: notificationAnnouncer(() => ctx) }),
  }
  const settle = async () => {
    const batch = pending.splice(0, pending.length)
    await Promise.all(batch)
  }
  return {
    realtime,
    settle,
    nudgeEntity: async (tenantId, entity, id) => {
      nudge(realtime, realtimeEvent('entity.changed', tenantId, { entity, ...(id && { id }) }))
      await settle()
    },
    send: async event => {
      nudge(realtime, event)
      await settle()
    },
    sendToUser: async (userId, event) => {
      nudgeUser(realtime, userId, event)
      await settle()
    },
    sendToUsers: async (userIds, event) => {
      nudgeUsers(realtime, userIds, event)
      await settle()
    },
  }
}
