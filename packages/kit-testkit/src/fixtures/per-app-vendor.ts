/**
 * A generic per-app vendor, for a test of inbound webhooks in `app` mode: ONE URL for the whole
 * integration (`/api/hooks/integrations/a/perapp`), signed with the operator's single app secret,
 * routed to an organisation by the account id in the payload. It has the shape of the vendors whose
 * developer console registers one webhook URL per app (a URL-validation challenge, a signed
 * timestamp-and-body header, an account id in every event).
 *
 * - `handshake`: an `endpoint.url_validation` challenge is answered with the plain token and its
 *   HMAC-SHA-256 under the app secret (hex), before any organisation is known;
 * - `verify`: `x-perapp-signature` is `v0=` plus the hex HMAC of `v0:<timestamp>:<body>`, the
 *   timestamp in `x-perapp-request-timestamp`, refused when five minutes stale;
 * - `deliveryId`: the payload's `event_id`;
 * - `resolveInstallation`: the payload's `account_id`;
 * - `toEvents`: one `perapp.changed` event, ids only.
 *
 * It arrives the way a real plugin does, as a `SharedPlugin` (its agent key, its prompt and the
 * secret's config key) and a server half (the integration and an agent a `perapp.changed` event
 * starts), spliced in with `vi.mock` of the two barrels in a `// @vitest-isolate` file. Its ids are
 * its own: no plugin's or example's key is borrowed. Imports only `zod` and the declaration
 * helpers, because it is imported from inside `vi.mock` factories.
 */
import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import type { SharedPlugin } from '@rocketflare/kit-contracts/plugins/types'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import { defineIntegration, defineWebhooks, noAuth } from '@rocketflare/kit-integrations/define'
import { z } from 'zod'

export const PERAPP_ID = 'perapp'
export const PERAPP_EVENT = 'perapp.changed'
export const PERAPP_AGENT = 'perapp.auto' as string as AgentKey
/** The config key holding the operator's app secret. */
export const PERAPP_SECRET_KEY = 'PERAPP_WEBHOOK_SECRET'
export const PERAPP_SIGNATURE_HEADER = 'x-perapp-signature'
export const PERAPP_TIMESTAMP_HEADER = 'x-perapp-request-timestamp'
const TOLERANCE_MS = 5 * 60 * 1000

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

/** The headers the vendor sends with `rawBody`, signed with `secret` at `timestamp` (default now). */
export async function signPerAppDelivery(
  secret: string,
  rawBody: string,
  timestamp: Date = new Date()
): Promise<Record<string, string>> {
  const seconds = String(Math.floor(timestamp.getTime() / 1000))
  return {
    [PERAPP_TIMESTAMP_HEADER]: seconds,
    [PERAPP_SIGNATURE_HEADER]: `v0=${await hmacHex(secret, `v0:${seconds}:${rawBody}`)}`,
  }
}

/** What the vendor expects back to its URL validation. */
export async function perAppValidationAnswer(secret: string, plainToken: string) {
  return { plainToken, encryptedToken: await hmacHex(secret, plainToken) }
}

const events = { changed: z.object({ accountId: z.string(), thingId: z.string() }).strict() }

const timingSafeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export const perapp = defineIntegration({
  id: PERAPP_ID,
  title: 'Per-app vendor',
  description: 'A fixture vendor with one webhook URL for the whole app.',
  hosts: ['api.perapp.example.com'],
  auth: [noAuth],
  ownership: 'org',
  events,
  webhooks: defineWebhooks(events, {
    mode: 'app',
    appSecretKey: PERAPP_SECRET_KEY,
    handshake: async (_request, rawBody, secrets) => {
      let body: { event?: string; payload?: { plainToken?: string } }
      try {
        body = JSON.parse(rawBody)
      } catch {
        return null
      }
      if (body.event !== 'endpoint.url_validation' || !body.payload?.plainToken) return null
      const answer = await perAppValidationAnswer(secrets[0] ?? '', body.payload.plainToken)
      return { contentType: 'application/json', body: JSON.stringify(answer) }
    },
    verify: async (request, rawBody, secrets) => {
      const timestamp = request.headers.get(PERAPP_TIMESTAMP_HEADER)
      const signature = request.headers.get(PERAPP_SIGNATURE_HEADER)
      if (!timestamp || !signature) return { ok: false, reason: 'no signature headers' }
      const sentAt = Number(timestamp) * 1000
      if (!Number.isFinite(sentAt) || Math.abs(Date.now() - sentAt) > TOLERANCE_MS) {
        return { ok: false, reason: 'stale timestamp' }
      }
      for (const secret of secrets) {
        const expected = `v0=${await hmacHex(secret, `v0:${timestamp}:${rawBody}`)}`
        if (timingSafeEqual(expected, signature)) return { ok: true }
      }
      return { ok: false, reason: 'signature mismatch' }
    },
    deliveryId: (_request, payload) => (payload as { event_id?: string }).event_id ?? null,
    resolveInstallation: payload => (payload as { account_id?: string }).account_id ?? null,
    toEvents: payload => {
      const body = payload as { account_id: string; payload?: { object?: { id?: string } } }
      return [
        {
          name: 'changed',
          payload: { accountId: body.account_id, thingId: body.payload?.object?.id ?? 'unknown' },
        },
      ]
    },
  }),
})

export const perappShared: SharedPlugin = {
  id: PERAPP_ID,
  label: 'Per-app vendor (tests)',
  agentKeys: [PERAPP_AGENT],
  promptKeys: ['perapp-auto'],
  config: { [PERAPP_SECRET_KEY]: z.string().optional() },
}

const agent = {
  meta: {
    key: PERAPP_AGENT,
    title: 'Per-app vendor agent',
    description: 'Started by a perapp event (a test fixture).',
    inputSchema: z.object({ thingId: z.string().trim().min(1) }),
    outputSchema: z.any(),
    promptKey: 'perapp-auto',
    exclusive: false,
  },
  run: async () => ({}),
  triggers: [
    { event: PERAPP_EVENT, input: (p: { thingId: string }) => ({ thingId: p.thingId }) } as never,
  ],
} as unknown as AnyAgentDefinition

export const perappServer = {
  shared: perappShared,
  integrations: [perapp],
  agents: { [PERAPP_AGENT as string]: agent },
  prompts: {
    'perapp-auto': {
      key: 'perapp-auto',
      title: 'perapp-auto',
      description: 'System prompt for perapp-auto.',
      variables: [],
      defaultText: 'You are perapp-auto.',
    },
  },
}

interface SharedBarrelLike {
  readonly sharedPlugins: readonly SharedPlugin[]
}
interface ServerBarrelLike {
  readonly serverPlugins: readonly unknown[]
}

export function withPerAppShared<B extends SharedBarrelLike>(actual: B): B {
  const plugins = [...actual.sharedPlugins, perappShared]
  return { ...actual, SHARED_PLUGINS: plugins, sharedPlugins: plugins }
}

export function withPerAppServer<B extends ServerBarrelLike>(actual: B): B {
  const plugins = [...actual.serverPlugins, perappServer]
  return { ...actual, SERVER_PLUGINS: plugins, serverPlugins: plugins }
}
