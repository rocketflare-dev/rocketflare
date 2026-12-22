/**
 * What the client, connect and tool tests share: a fake vendor (a `fetch` that records each call
 * and what it carried, never the network), a recording tracer, and two integrations of their own
 * (never a plugin's keys): `zed`, OAuth with every flow and two tools, and `mine`, an API-key
 * integration only a person may connect.
 */

import type { Tool } from '@rocketflare/kit-ai/tool-loop/agent-loop'
import type {
  SpanAttributes,
  SpanParams,
  TraceHandle,
  Tracer,
} from '@rocketflare/kit-core/observability/internal/tracer'
import { z } from 'zod'
import type { IntegrationClient } from '../../src/define'
import { apiKeyAuth, defineIntegration, oauth2Auth } from '../../src/define'
import type { IntegrationUnit } from '../../src/registry'

export interface VendorCall {
  readonly url: URL
  readonly method: string
  readonly headers: Headers
  readonly body: string | null
}

type Responder = (call: VendorCall, index: number) => Response | Promise<Response>

/** A `fetch` over `respond`; `calls` is everything it was asked, in order. */
export function fakeVendor(respond: Responder) {
  const calls: VendorCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const body =
      typeof init?.body === 'string'
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : null
    const call: VendorCall = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: new Headers(init?.headers),
      body,
    }
    calls.push(call)
    return respond(call, calls.length - 1)
  }) as typeof fetch
  return { fetch: fetchImpl, calls }
}

export const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    ...init,
  })

/** A token endpoint answer. */
export const tokens = (access: string, extra: Record<string, unknown> = {}) =>
  json({ access_token: access, expires_in: 3600, ...extra })

export interface RecordedSpan {
  readonly name: string
  readonly attributes: SpanAttributes
  ended: boolean
  error?: unknown
}

/** A tracer that keeps every span and its attributes, in order. */
export function recordingTracer() {
  const spans: RecordedSpan[] = []
  const handle = (): TraceHandle => ({
    id: 't',
    traceId: 't',
    spanId: String(spans.length),
    span(params: SpanParams) {
      const record: RecordedSpan = {
        name: params.name,
        attributes: { ...params.attributes },
        ended: false,
      }
      spans.push(record)
      return {
        ...handle(),
        setAttributes: (more: SpanAttributes) => Object.assign(record.attributes, more),
        end: (result?: { error?: unknown }) => {
          record.ended = true
          record.error = result?.error
        },
      }
    },
    generation() {},
    toolCall() {},
    setAttributes() {},
    end() {},
  })
  const tracer: Tracer = { enabled: true, startTrace: () => handle(), flush: async () => {} }
  return { tracer, spans }
}

/** OAuth with every flow, ownership both, one read and one write tool. */
export const zed = defineIntegration({
  id: 'zed',
  title: 'Zed',
  description: 'Read and create things in Zed.',
  hosts: ['api.zed.example.com', 'login.zed.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.zed.example.com/{tenant}/authorize',
      tokenUrl: 'https://login.zed.example.com/{tenant}/token',
      adminConsentUrl: 'https://login.zed.example.com/consent',
      scopes: ['things.read'],
      clientCredentialsScope: 'zed/.default',
      pkce: true,
      flows: ['auth_code', 'client_credentials', 'admin_consent'],
      operatorApp: { clientIdKey: 'ZED_CLIENT_ID', clientSecretKey: 'ZED_CLIENT_SECRET' },
    }),
  ],
  ownership: 'both',
  permissions: ['Can read things'],
  identify: async client => {
    const res = await client.fetch('https://api.zed.example.com/me')
    const me = (await res.json()) as { name: string; id: string }
    return { label: me.name, externalAccountId: me.id }
  },
  completeConsent: async ({ params, exchange }) => {
    if (params.admin_consent !== 'True' || !params.tenant) throw new Error('not consented')
    await exchange(params.tenant)
    return { externalTenantId: params.tenant, label: `Zed ${params.tenant}` }
  },
  tools: (_ctx, client: IntegrationClient) => [
    {
      name: 'list_things',
      description: 'List things',
      schema: z.object({}),
      egress: true,
      handler: async () => {
        const res = await client.fetch('https://api.zed.example.com/things')
        return JSON.stringify({ status: res.status, actingAs: client.actingAs })
      },
    } satisfies Tool,
    {
      name: 'create_thing',
      description: 'Create a thing',
      schema: z.object({ name: z.string() }),
      egress: true,
      sideEffects: true,
      handler: async input => {
        const res = await client.fetch('https://api.zed.example.com/things', {
          method: 'POST',
          body: JSON.stringify(input),
        })
        return JSON.stringify({ status: res.status })
      },
    } satisfies Tool<{ name: string }>,
  ],
})

/** An API-key integration only a person connects: no organisation fallback. */
export const mine = defineIntegration({
  id: 'mine',
  title: 'Mine',
  description: 'Your own notes in Mine.',
  hosts: ['api.mine.example.com'],
  auth: [
    apiKeyAuth({
      fields: [{ name: 'token', label: 'Token', secret: true }],
      place: 'header',
      name: 'x-mine-token',
    }),
  ],
  ownership: 'user',
  tools: (_ctx, client: IntegrationClient) => [
    {
      name: 'notes',
      description: 'Your notes',
      schema: z.object({}),
      egress: true,
      handler: async () => {
        const res = await client.fetch('https://api.mine.example.com/notes')
        return JSON.stringify({ status: res.status, actingAs: client.actingAs })
      },
    } satisfies Tool,
  ],
})

export const toolUnits = [
  { id: 'fixture-zed', kind: 'plugin', integrations: [zed, mine] },
] as unknown as readonly IntegrationUnit[]
