/**
 * The realtime conformance suite (`@testkit/conformance/platform/realtime`) over the kit's two
 * implementations: the Cloudflare one — `platform.realtime` as the app builds it, over a
 * `NOTIFICATIONS_HUB` namespace that hosts the app's real hub class (`HostedHubNamespace`), a
 * connection the client end of the socket pair its 101 carries — and the in-memory hub the test kit
 * hands tests (`RecordingRealtimeHub`). Another runtime runs the same suite with its own.
 */

import type { RealtimeHub } from '@rocketflare/kit-core/platform/types'
import { RecordingRealtimeHub } from '@rocketflare/kit-core/testing/internal/realtime-hub'
import { cloudflarePlatform } from '@rocketflare/kit-platform-cloudflare/platform'
import {
  type FakeWebSocket,
  HostedHubNamespace,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestEnv } from '@rocketflare/kit-testkit/fixtures/bindings'
import {
  describeRealtime,
  type RealtimeClient,
  type RealtimeImplementation,
} from '@testkit/conformance/platform/realtime'
import { loadConfig } from '@/config'

const cloudflare: RealtimeImplementation = {
  name: 'Cloudflare Durable Object',
  create() {
    const env = createTestEnv({
      NOTIFICATIONS_HUB: new HostedHubNamespace() as unknown as Cloudflare.Env['NOTIFICATIONS_HUB'],
    })
    return {
      hub: cloudflarePlatform(env, loadConfig(env)).realtime as RealtimeHub,
      clientOf(response): RealtimeClient {
        const socket = response.webSocket as unknown as FakeWebSocket | null
        if (response.status !== 101 || !socket) throw new Error(`not admitted: ${response.status}`)
        return {
          frames: () => [...socket.frames],
          closeCode: () => socket.closeCode,
          close: () => socket.close(1000),
        }
      },
    }
  },
}

const memory: RealtimeImplementation = {
  name: 'in-memory hub',
  create() {
    const hub = new RecordingRealtimeHub()
    return {
      hub,
      clientOf(response): RealtimeClient {
        const connection = hub.connectionOf(response)
        if (!connection) throw new Error('not admitted')
        return {
          frames: () => [...connection.frames],
          closeCode: () => connection.closeCode,
          close: () => connection.close(),
        }
      },
    }
  },
}

describeRealtime(cloudflare)
describeRealtime(memory)
