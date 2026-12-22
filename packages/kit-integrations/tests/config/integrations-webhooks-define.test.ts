/**
 * The `webhooks` slot of `defineIntegration` (`src/define.ts`): what a declaration of inbound
 * webhooks must say for each routing mode, what is refused at start-up (every problem at once),
 * the vendors' URL handshakes as the slot's shape carries them, and `toEvents` typed by the
 * integration's own events. Receiving (the route) and the job are later tickets; this proves only
 * the declaration.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defineIntegration,
  defineWebhooks,
  type IntegrationDefinition,
  IntegrationDefinitionError,
  type IntegrationWebhookRequest,
  type IntegrationWebhooks,
  integrationProblems,
  noAuth,
} from '../../src/define'

const events = {
  changed: z.object({
    resource: z.string(),
    changeType: z.enum(['created', 'updated', 'deleted']),
  }),
  meeting_started: z.object({ meetingId: z.string() }),
}

const base = {
  id: 'vendor',
  title: 'Vendor',
  description: 'Hears from the vendor.',
  hosts: ['api.vendor.example.com'],
  auth: [noAuth],
  ownership: 'org' as const,
  events,
}

/** A Graph-style endpoint declaration: a provider check, a handshake, subscriptions that expire. */
const graphStyle = defineWebhooks(events, {
  mode: 'endpoint',
  handshake: request => {
    const token = request.url.searchParams.get('validationToken')
    return token === null ? null : { contentType: 'text/plain', body: token }
  },
  verify: (_request, rawBody, secrets) => {
    const states = (JSON.parse(rawBody) as { value: { clientState: string }[] }).value.map(
      v => v.clientState
    )
    return states.every(s => secrets.includes(s))
      ? { ok: true }
      : { ok: false, reason: 'clientState does not match' }
  },
  deliveryId: () => null,
  toEvents: payload =>
    (payload as { value: { resource: string; changeType: 'created' }[] }).value.map(v => ({
      name: 'changed' as const,
      payload: { resource: v.resource, changeType: v.changeType },
    })),
  subscribe: async ({ url }) => ({ subscriptionId: `sub-for-${url}`, expiresAt: null }),
  renew: async ({ subscriptionId }) => ({ subscriptionId, expiresAt: null }),
  unsubscribe: async () => {},
})

/** A Zoom-style app declaration: one URL for the integration, the account names the organisation. */
const zoomHooks: IntegrationWebhooks<typeof events> = {
  mode: 'app',
  appSecretKey: 'VENDOR_WEBHOOK_SECRET',
  verify: () => ({ ok: true }),
  deliveryId: request => request.headers.get('x-vendor-delivery'),
  resolveInstallation: payload => (payload as { account_id?: string }).account_id ?? null,
  toEvents: payload => [
    { name: 'meeting_started', payload: { meetingId: (payload as { id: string }).id } },
  ],
}
const zoomStyle = defineWebhooks(events, zoomHooks)

const declare = (webhooks: IntegrationWebhooks, over: Partial<IntegrationDefinition> = {}) =>
  defineIntegration({ ...base, ...over, webhooks })

const problemsOf = (webhooks: IntegrationWebhooks, over: Partial<IntegrationDefinition> = {}) =>
  integrationProblems({ ...base, ...over, webhooks })

const request = (url: string, headers: Record<string, string> = {}): IntegrationWebhookRequest => ({
  method: 'POST',
  url: new URL(url),
  headers: new Headers(headers),
})

describe('both routing modes', () => {
  it('R6 an endpoint declaration (one URL per connection) and an app declaration (one per integration, the account resolved) are both accepted', () => {
    const graph = declare(graphStyle)
    expect(graph.webhooks?.mode).toBe('endpoint')
    const zoom = declare(zoomStyle)
    expect(zoom.webhooks?.mode).toBe('app')
    expect(zoom.webhooks?.resolveInstallation?.({ account_id: 'acct-1' })).toBe('acct-1')
    expect(zoom.webhooks?.resolveInstallation?.({})).toBeNull()
  })

  it('R6 app mode needs the account resolver and the operator secret’s name, and takes no subscriptions', () => {
    const problems = problemsOf({
      mode: 'app',
      toEvents: () => [],
      subscribe: async () => ({ subscriptionId: 's', expiresAt: null }),
      unsubscribe: async () => {},
    })
    expect(problems).toEqual(
      expect.arrayContaining([
        'webhooks mode app needs resolveInstallation, to find the organisation',
        "webhooks mode app needs appSecretKey, the name of the operator's signing secret",
        'webhooks mode app takes no subscribe, renew or unsubscribe: the operator registers the app once',
      ])
    )
    expect(problemsOf({ ...zoomStyle, appSecretKey: 'not a key name' })).toContain(
      "webhooks mode app needs appSecretKey, the name of the operator's signing secret"
    )
  })

  it('R6 endpoint mode takes neither an account resolver nor an operator secret: the endpoint names the connection', () => {
    expect(
      problemsOf({
        mode: 'endpoint',
        toEvents: () => [],
        resolveInstallation: () => 'acct',
        appSecretKey: 'VENDOR_WEBHOOK_SECRET',
      })
    ).toEqual([
      'webhooks mode endpoint takes no resolveInstallation: the endpoint names the connection',
      'webhooks mode endpoint takes no appSecretKey: each endpoint has its own secret',
    ])
  })
})

describe('refused at start-up', () => {
  it('R1 a bad declaration is refused when the unit loads, naming every problem at once', () => {
    const bad = {
      mode: 'socket',
      verify: () => ({ ok: true }),
      toEvents: undefined,
      renew: async () => ({ subscriptionId: 's', expiresAt: null }),
    } as unknown as IntegrationWebhooks
    let caught: unknown
    try {
      declare(bad, { events: {} })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(IntegrationDefinitionError)
    expect((caught as IntegrationDefinitionError).problems).toEqual([
      'webhooks mode "socket" is not endpoint or app',
      'webhooks needs events: declare the events toEvents emits',
      'webhooks needs toEvents',
      'webhooks with its own verify needs deliveryId (Standard Webhooks alone has one)',
      'webhooks renew and unsubscribe need subscribe',
    ])
  })

  it('R1 Standard Webhooks is the default: with no verify of its own a declaration needs no delivery id hook', () => {
    expect(problemsOf({ mode: 'endpoint', toEvents: () => [] })).toEqual([])
    expect(
      problemsOf({ mode: 'endpoint', verify: () => ({ ok: true }), toEvents: () => [] })
    ).toEqual(['webhooks with its own verify needs deliveryId (Standard Webhooks alone has one)'])
  })

  it('R2 a subscription the vendor expires must be undone when the connection goes', () => {
    expect(
      problemsOf({
        mode: 'endpoint',
        toEvents: () => [],
        subscribe: async () => ({ subscriptionId: 's', expiresAt: new Date() }),
      })
    ).toEqual([
      'webhooks subscribe needs unsubscribe, so removing a connection stops the vendor sending',
    ])
  })

  it('a hook that is not a function is refused', () => {
    expect(
      problemsOf({
        mode: 'endpoint',
        toEvents: () => [],
        handshake: 'yes',
      } as unknown as IntegrationWebhooks)
    ).toEqual(['webhooks handshake is not a function'])
  })
})

describe('handshakes', () => {
  it('R6 Graph’s validationToken is echoed as text before any signature, and an ordinary delivery is not a handshake', async () => {
    const answer = await graphStyle.handshake?.(
      request('https://app.example.com/api/hooks/integrations/e/x?validationToken=abc%20123'),
      '',
      []
    )
    expect(answer).toEqual({ contentType: 'text/plain', body: 'abc 123' })
    expect(
      await graphStyle.handshake?.(request('https://app.example.com/e/x'), '{}', [])
    ).toBeNull()
  })

  it('R6 Zoom’s endpoint.url_validation answers its plainToken with an HMAC under the secret, as JSON', async () => {
    const zoom = defineWebhooks(events, {
      ...zoomHooks,
      handshake: async (_request, rawBody, secrets) => {
        const body = JSON.parse(rawBody) as { event: string; payload: { plainToken: string } }
        if (body.event !== 'endpoint.url_validation') return null
        const key = await crypto.subtle.importKey(
          'raw',
          new TextEncoder().encode(secrets[0]),
          { name: 'HMAC', hash: 'SHA-256' },
          false,
          ['sign']
        )
        const mac = await crypto.subtle.sign(
          'HMAC',
          key,
          new TextEncoder().encode(body.payload.plainToken)
        )
        const encryptedToken = [...new Uint8Array(mac)]
          .map(b => b.toString(16).padStart(2, '0'))
          .join('')
        return {
          contentType: 'application/json',
          body: JSON.stringify({ plainToken: body.payload.plainToken, encryptedToken }),
        }
      },
    })
    const answer = await zoom.handshake?.(
      request('https://app.example.com/api/hooks/integrations/a/vendor'),
      JSON.stringify({ event: 'endpoint.url_validation', payload: { plainToken: 'tok' } }),
      ['zoom-secret']
    )
    expect(answer?.contentType).toBe('application/json')
    expect(JSON.parse(answer?.body ?? '{}')).toEqual({
      plainToken: 'tok',
      encryptedToken: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(
      await zoom.handshake?.(request('https://app.example.com/a'), '{"event":"meeting.started"}', [
        'zoom-secret',
      ])
    ).toBeNull()
  })

  it('R6 Slack’s url_verification echoes its challenge', async () => {
    const slack = defineWebhooks(events, {
      ...zoomHooks,
      handshake: (_request, rawBody) => {
        const body = JSON.parse(rawBody) as { type: string; challenge?: string }
        return body.type === 'url_verification' && body.challenge
          ? { contentType: 'text/plain', body: body.challenge }
          : null
      },
    })
    expect(
      await slack.handshake?.(
        request('https://app.example.com/a'),
        JSON.stringify({ type: 'url_verification', challenge: 'c-1' }),
        []
      )
    ).toEqual({ contentType: 'text/plain', body: 'c-1' })
  })
})

describe('typed events', () => {
  it('R1 toEvents names only declared events with payloads their contracts accept, and the verifier says why it refused', async () => {
    const graph = declare(graphStyle)
    const out = await graph.webhooks?.toEvents(
      { value: [{ resource: 'me/events/1', changeType: 'created' }] },
      { tenantId: 't', inboxId: 'i', deliveryId: 'd', connection: null, client: null }
    )
    expect(out).toEqual([
      { name: 'changed', payload: { resource: 'me/events/1', changeType: 'created' } },
    ])
    for (const event of out ?? []) {
      expect(graph.events?.[event.name]?.safeParse(event.payload).success).toBe(true)
    }
    const refused = await graph.webhooks?.verify?.(
      request('https://app.example.com/e/x'),
      JSON.stringify({ value: [{ clientState: 'wrong' }] }),
      ['right']
    )
    expect(refused).toEqual({ ok: false, reason: 'clientState does not match' })

    defineWebhooks(events, {
      mode: 'endpoint',
      // @ts-expect-error an event the integration does not declare does not compile
      toEvents: () => [{ name: 'undeclared', payload: {} }],
    })
    defineWebhooks(events, {
      mode: 'endpoint',
      // @ts-expect-error a payload its contract refuses does not compile
      toEvents: () => [{ name: 'meeting_started', payload: { meetingId: 7 } }],
    })
  })
})
