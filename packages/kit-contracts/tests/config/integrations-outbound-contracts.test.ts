/**
 * Outbound webhooks' contracts (`src/integrations.ts`, "Outbound webhooks", and their routes in
 * `src/routes/integrations.ts`): what a declared webhook and a delivery look like on the wire, that
 * the admin can set one thing (the switch), that no route adds a webhook or names a URL, and the
 * audit row's shape. The tables' side is
 * `packages/kit-integrations/tests/api/integrations-outbound-tables.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { AUDIT_EVENT_TYPES } from '../../src/ai/audit'
import {
  INTEGRATION_OUTBOUND_STATUSES,
  INTEGRATION_OUTBOUND_TARGETS,
  integrationOutboundDeliveryListQuerySchema,
  integrationOutboundDeliverySchema,
  integrationOutboundSchema,
  integrationOutboundToggledSchema,
  updateIntegrationOutboundRequestSchema,
} from '../../src/integrations'
import * as routes from '../../src/routes/integrations'

const ID = '00000000-0000-4000-8000-000000000001'

const declared = {
  integrationId: 'shop',
  key: 'order_placed',
  title: 'When an order is placed',
  event: 'shop.order_placed',
  target: 'hosts',
  enabled: false,
  consecutiveFailures: 0,
  disabledReason: null,
  disabledAt: null,
  lastSentAt: null,
  lastError: null,
}

describe('what an admin sees and sets', () => {
  it('R6 an admin may set one thing, the switch, and nothing else is accepted', () => {
    expect(updateIntegrationOutboundRequestSchema.parse({ enabled: true })).toEqual({
      enabled: true,
    })
    for (const body of [
      { enabled: true, url: 'https://evil.example.com/hook' },
      { enabled: true, event: 'shop.order_placed' },
      { url: 'https://evil.example.com/hook' },
      {},
    ]) {
      expect(updateIntegrationOutboundRequestSchema.safeParse(body).success).toBe(false)
    }
  })

  it('R6 there is no route that adds a webhook or names an address: only list, switch, log and Replay', () => {
    const outbound = Object.values(routes)
      .filter(r => typeof r === 'object' && r !== null && 'path' in r)
      .map(r => r as { method: string; path: string })
      .filter(r => r.path.startsWith('/api/integrations/outbound'))
      .map(r => `${r.method} ${r.path}`)
    expect(outbound.sort()).toEqual([
      'GET /api/integrations/outbound',
      'GET /api/integrations/outbound/deliveries',
      'POST /api/integrations/outbound/deliveries/:id/replay',
      'PUT /api/integrations/outbound/:integrationId/:key',
    ])
    // The one write that takes a body is the switch.
    expect(routes.updateIntegrationOutboundRoute.body).toBe(updateIntegrationOutboundRequestSchema)
  })

  it('R6 a declared webhook is shown with its title, event, target and switch, and starts off', () => {
    expect(integrationOutboundSchema.parse(declared).enabled).toBe(false)
    expect(INTEGRATION_OUTBOUND_TARGETS).toEqual(['hosts', 'admin'])
    expect(integrationOutboundSchema.safeParse({ ...declared, target: 'anywhere' }).success).toBe(
      false
    )
    expect(integrationOutboundSchema.safeParse({ ...declared, key: 'Order Placed' }).success).toBe(
      false
    )
  })
})

describe('the log and the routes', () => {
  it('R2 a delivery carries its thread and state, never the payload or a body', () => {
    const item = integrationOutboundDeliverySchema.parse({
      id: ID,
      integrationId: 'shop',
      key: 'order_placed',
      connectionId: ID,
      eventId: ID,
      status: 'failed',
      attempts: 3,
      lastStatusCode: 502,
      lastError: 'The target answered 502 three times.',
      nextRetryAt: null,
      sentAt: null,
      createdAt: '2026-12-22T10:00:00.000Z',
      // Not part of the contract; parsing drops it.
      digest: 'abc',
      payload: { secret: 'x' },
    })
    expect(Object.keys(item).sort()).toEqual([
      'attempts',
      'connectionId',
      'createdAt',
      'eventId',
      'id',
      'integrationId',
      'key',
      'lastError',
      'lastStatusCode',
      'nextRetryAt',
      'sentAt',
      'status',
    ])
    expect(INTEGRATION_OUTBOUND_STATUSES).toEqual(['pending', 'sent', 'failed'])
  })

  it('R2 the log is paged, filtered and strict', () => {
    expect(integrationOutboundDeliveryListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 25 })
    expect(
      integrationOutboundDeliveryListQuerySchema.parse({ status: 'failed', key: 'order_placed' })
    ).toMatchObject({ status: 'failed', key: 'order_placed' })
    expect(integrationOutboundDeliveryListQuerySchema.safeParse({ pageSize: 500 }).success).toBe(
      false
    )
    expect(integrationOutboundDeliveryListQuerySchema.safeParse({ url: 'x' }).success).toBe(false)
  })

  it('R2 Replay answers 202 and is refused while the delivery is in flight; every route is dark without integrations', () => {
    expect(routes.replayIntegrationOutboundDeliveryRoute.status).toEqual([202])
    expect(routes.replayIntegrationOutboundDeliveryRoute.errors.map(e => e.code)).toContain(
      'delivery_in_flight'
    )
    for (const route of [
      routes.listIntegrationOutboundRoute,
      routes.updateIntegrationOutboundRoute,
      routes.listIntegrationOutboundDeliveriesRoute,
      routes.replayIntegrationOutboundDeliveryRoute,
    ]) {
      expect(route.errors.map(e => `${e.status} ${e.code}`)).toEqual(
        expect.arrayContaining(['403 forbidden', '404 feature_disabled'])
      )
    }
  })

  it('R2 turning a webhook on or off is audited, with ids and the switch before', () => {
    expect(AUDIT_EVENT_TYPES).toContain('integration.outbound_toggled')
    expect(
      integrationOutboundToggledSchema.parse({
        integrationId: 'shop',
        key: 'order_placed',
        enabled: true,
        previousEnabled: false,
      })
    ).toEqual({ integrationId: 'shop', key: 'order_placed', enabled: true, previousEnabled: false })
    expect(
      integrationOutboundToggledSchema.safeParse({
        integrationId: 'shop',
        key: 'order_placed',
        enabled: true,
      }).success
    ).toBe(false)
  })
})
