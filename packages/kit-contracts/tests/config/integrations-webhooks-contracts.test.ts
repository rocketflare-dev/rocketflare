/**
 * Inbound webhooks' contracts (`src/integrations.ts`, "Inbound webhooks", and their routes in
 * `src/routes/integrations.ts`): what an endpoint and a delivery look like on the wire, that no
 * answer but a rotation's carries a secret (and that one only once), what the admin's lists ask
 * for, and the audit rows' shapes. The tables' side is
 * `packages/kit-integrations/tests/api/integrations-webhook-tables.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { AUDIT_EVENT_TYPES } from '../../src/ai/audit'
import {
  INTEGRATION_INBOX_STATUSES,
  INTEGRATION_WEBHOOK_MAX_OVERLAP_MINUTES,
  INTEGRATION_WEBHOOK_MODES,
  integrationInboxDetailSchema,
  integrationInboxItemSchema,
  integrationInboxListQuerySchema,
  integrationWebhookAppPath,
  integrationWebhookEndpointIdSchema,
  integrationWebhookEndpointListQuerySchema,
  integrationWebhookEndpointPath,
  integrationWebhookEndpointSchema,
  integrationWebhookReplayedSchema,
  integrationWebhookSecretRotatedSchema,
  rotateIntegrationWebhookSecretRequestSchema,
  rotateIntegrationWebhookSecretResponseSchema,
} from '../../src/integrations'
import * as routes from '../../src/routes/integrations'

const ENDPOINT_ID = '00000000-0000-4000-8000-000000000005'
const CONNECTION = '00000000-0000-4000-8000-000000000001'
const INBOX = '00000000-0000-4000-8000-000000000002'
const EVENT = '00000000-0000-4000-8000-000000000003'
const RUN = '00000000-0000-4000-8000-000000000004'

const ENDPOINT = {
  id: ENDPOINT_ID,
  integrationId: 'graph',
  connectionId: CONNECTION,
  url: `https://app.example.com${integrationWebhookEndpointPath(ENDPOINT_ID)}`,
  subscriptionId: 'sub-1',
  subscriptionExpiresAt: '2026-12-25T00:00:00Z',
  previousSecretValidUntil: null,
  createdAt: '2026-12-22T00:00:00Z',
  rotatedAt: null,
}

const DELIVERY = {
  id: INBOX,
  integrationId: 'graph',
  connectionId: CONNECTION,
  endpointId: ENDPOINT_ID,
  deliveryId: 'evt-1',
  status: 'processed',
  failureReason: null,
  eventCount: 1,
  receivedAt: '2026-12-22T00:00:00Z',
  processedAt: '2026-12-22T00:00:01Z',
}

/** Every key of a parsed value, at any depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)])
  }
  return []
}

describe('modes and states', () => {
  it('R6 both routing modes are named, and each has its own path', () => {
    expect(INTEGRATION_WEBHOOK_MODES).toEqual(['endpoint', 'app'])
    expect(integrationWebhookEndpointPath(ENDPOINT_ID)).toBe(
      `/api/hooks/integrations/e/${ENDPOINT_ID}`
    )
    expect(integrationWebhookAppPath('zoom')).toBe('/api/hooks/integrations/a/zoom')
  })

  it('R2 a delivery is received, processed or failed, and a failure says why in words', () => {
    expect(INTEGRATION_INBOX_STATUSES).toEqual(['received', 'processed', 'failed'])
    const failed = integrationInboxItemSchema.parse({
      ...DELIVERY,
      status: 'failed',
      failureReason: 'The vendor said the meeting does not exist. Replay once it does.',
    })
    expect(failed.status).toBe('failed')
    expect(() => integrationInboxItemSchema.parse({ ...DELIVERY, status: 'lost' })).toThrow()
  })

  it('an endpoint id is a uuid', () => {
    expect(integrationWebhookEndpointIdSchema.parse(ENDPOINT_ID)).toBe(ENDPOINT_ID)
    for (const bad of ['1', 'abc', '../e/x']) {
      expect(() => integrationWebhookEndpointIdSchema.parse(bad)).toThrow()
    }
  })
})

describe('no stored secret on the wire', () => {
  it('R1 an endpoint answers its public URL and whether an overlap runs, never a secret', () => {
    const parsed = integrationWebhookEndpointSchema.parse({
      ...ENDPOINT,
      secretEnc: 'v1.sealed',
      previousSecretEnc: 'v1.old',
    })
    expect(parsed.url).toBe(`https://app.example.com/api/hooks/integrations/e/${ENDPOINT_ID}`)
    expect(keysOf(parsed).filter(k => /secret/i.test(k))).toEqual(['previousSecretValidUntil'])
  })

  it('R1 only a rotation answers a secret, beside the endpoint, and the overlap defaults to a day', () => {
    const answer = rotateIntegrationWebhookSecretResponseSchema.parse({
      endpoint: { ...ENDPOINT, previousSecretValidUntil: '2026-12-23T00:00:00Z' },
      secret: 'whsec_bmV3',
    })
    expect(answer.secret).toBe('whsec_bmV3')
    expect(rotateIntegrationWebhookSecretRequestSchema.parse({})).toEqual({ overlapMinutes: 1440 })
    expect(rotateIntegrationWebhookSecretRequestSchema.parse({ overlapMinutes: 0 })).toEqual({
      overlapMinutes: 0,
    })
    expect(() =>
      rotateIntegrationWebhookSecretRequestSchema.parse({
        overlapMinutes: INTEGRATION_WEBHOOK_MAX_OVERLAP_MINUTES + 1,
      })
    ).toThrow()
    expect(() =>
      rotateIntegrationWebhookSecretRequestSchema.parse({ secret: 'chosen-by-caller' })
    ).toThrow()
  })

  it('R2 a delivery’s detail carries the events and runs it led to, and never the vendor’s payload', () => {
    const detail = integrationInboxDetailSchema.parse({
      ...DELIVERY,
      eventIds: [EVENT],
      runIds: [RUN],
      payload: { subject: 'Board meeting' },
    })
    expect(detail.eventIds).toEqual([EVENT])
    expect(detail.runIds).toEqual([RUN])
    expect(keysOf(detail)).not.toContain('payload')
    expect(keysOf(integrationInboxItemSchema.parse({ ...DELIVERY, payload: {} }))).not.toContain(
      'payload'
    )
  })
})

describe('the admin’s lists', () => {
  it('R2 deliveries are listed per integration or per connection, paged, and one of the two is named', () => {
    expect(integrationInboxListQuerySchema.parse({ integrationId: 'graph' })).toEqual({
      integrationId: 'graph',
      page: 1,
      pageSize: 25,
    })
    expect(
      integrationInboxListQuerySchema.parse({
        connectionId: CONNECTION,
        status: 'failed',
        page: '2',
      })
    ).toMatchObject({ connectionId: CONNECTION, status: 'failed', page: 2 })
    expect(() => integrationInboxListQuerySchema.parse({})).toThrow()
    expect(() => integrationWebhookEndpointListQuerySchema.parse({})).toThrow()
    expect(integrationWebhookEndpointListQuerySchema.parse({ connectionId: CONNECTION })).toEqual({
      connectionId: CONNECTION,
    })
  })

  it('R2 the routes: list, detail, Replay (202, refused while in flight), endpoints and rotation', () => {
    const manage = [
      routes.listIntegrationDeliveriesRoute,
      routes.getIntegrationDeliveryRoute,
      routes.replayIntegrationDeliveryRoute,
      routes.listIntegrationWebhookEndpointsRoute,
      routes.rotateIntegrationWebhookSecretRoute,
    ]
    expect(manage.map(r => `${r.method} ${r.path}`)).toEqual([
      'GET /api/integrations/webhooks/deliveries',
      'GET /api/integrations/webhooks/deliveries/:id',
      'POST /api/integrations/webhooks/deliveries/:id/replay',
      'GET /api/integrations/webhooks/endpoints',
      'POST /api/integrations/webhooks/endpoints/:id/rotate',
    ])
    for (const route of manage) {
      expect(route.errors.map(e => `${e.status} ${e.code}`)).toEqual(
        expect.arrayContaining(['403 forbidden', '404 feature_disabled'])
      )
    }
    expect(routes.replayIntegrationDeliveryRoute.status).toEqual([202])
    expect(routes.replayIntegrationDeliveryRoute.errors.map(e => e.code)).toContain(
      'delivery_in_flight'
    )
  })
})

describe('audit rows', () => {
  it('R2 a replay and a rotation are audited, with ids and times and never a payload or a secret', () => {
    expect(AUDIT_EVENT_TYPES).toEqual(
      expect.arrayContaining(['integration.webhook_replayed', 'integration.webhook_secret_rotated'])
    )
    const replayed = integrationWebhookReplayedSchema.parse({
      inboxId: INBOX,
      integrationId: 'zoom',
      connectionId: null,
      endpointId: null,
      deliveryId: 'zoom-1',
      previousStatus: 'failed',
      payload: { leaked: true },
    })
    expect(keysOf(replayed)).not.toContain('payload')
    const rotated = integrationWebhookSecretRotatedSchema.parse({
      endpointId: ENDPOINT_ID,
      integrationId: 'graph',
      connectionId: CONNECTION,
      previousSecretValidUntil: '2026-12-23T00:00:00Z',
      secret: 'whsec_x',
    })
    expect(keysOf(rotated)).not.toContain('secret')
    expect(rotated.previousSecretValidUntil).toBeInstanceOf(Date)
  })
})
