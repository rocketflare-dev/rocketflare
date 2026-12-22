/**
 * The `outbound` slot of `defineIntegration` (`src/define.ts`): what a declaration must say, what is
 * refused at start-up (every problem at once, an unknown event at composition), and the defaults.
 * Sending is a later ticket; this proves only the declaration.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  defineIntegration,
  type IntegrationDefinition,
  IntegrationDefinitionError,
  integrationProblems,
  noAuth,
  on,
} from '../../src/define'
import { composeIntegrations, type IntegrationUnit } from '../../src/registry'

const send = async () => {}

const base = {
  id: 'vendor',
  title: 'Vendor',
  description: 'Hears from the app.',
  hosts: ['api.vendor.example.com'],
  auth: [noAuth],
  ownership: 'org' as const,
  events: { changed: z.object({ id: z.string() }) },
}

const problems = (over: Partial<IntegrationDefinition>) =>
  integrationProblems({ ...base, ...over } as IntegrationDefinition)

const unitOf = (...integrations: IntegrationDefinition[]) =>
  [{ id: 'vendor-unit', kind: 'plugin', integrations }] as unknown as readonly IntegrationUnit[]

describe('declaring an outbound webhook', () => {
  it('R1 one line per webhook: on(event, title, handler) is the whole declaration', () => {
    const def = defineIntegration({
      ...base,
      outbound: { changed: on('vendor.changed', 'When the vendor changes', send) },
    })
    expect(def.outbound?.changed).toEqual({
      on: 'vendor.changed',
      title: 'When the vendor changes',
      handler: send,
    })
    expect(() => composeIntegrations(unitOf(def))).not.toThrow()
  })

  it('R1 it sends to the integration hosts unless it says otherwise, and a declaration may say admin', () => {
    expect(on('vendor.changed', 'A', send).target).toBeUndefined()
    expect(on('vendor.changed', 'A', send, { target: 'admin' }).target).toBe('admin')
    expect(
      problems({
        baseUrl: { by: 'admin', label: 'Your address' },
        hosts: [],
        outbound: { changed: on('vendor.changed', 'A', send, { target: 'admin' }) },
      })
    ).toEqual([])
  })

  it('R1 a declaration with no title, no handler or a bad key is refused, every problem at once', () => {
    const found = problems({
      outbound: {
        'Bad Key': on('vendor.changed', 'A', send),
        missing: { on: 'vendor.changed' } as never,
      },
    })
    expect(found).toEqual(
      expect.arrayContaining([
        expect.stringContaining('outbound key "Bad Key" is not a valid key'),
        expect.stringContaining('outbound missing needs a title'),
        expect.stringContaining('outbound missing needs a handler'),
      ])
    )
    expect(() =>
      defineIntegration({ ...base, outbound: { missing: { on: 'vendor.changed' } as never } })
    ).toThrow(IntegrationDefinitionError)
  })

  it('R1 two keys that differ only in "-" or "_" are one key, and refused', () => {
    expect(
      problems({
        outbound: {
          'order-placed': on('vendor.changed', 'A', send),
          order_placed: on('vendor.changed', 'B', send),
        },
      })
    ).toEqual([expect.stringContaining('"order-placed" and "order_placed" are the same key')])
  })

  it('R1 target admin with no admin address declared is refused, and so is hosts with none', () => {
    expect(
      problems({ outbound: { changed: on('vendor.changed', 'A', send, { target: 'admin' }) } })
    ).toEqual([expect.stringContaining('declares no baseUrl')])
    expect(
      problems({
        hosts: [],
        baseUrl: { by: 'admin', label: 'Your address' },
        outbound: { changed: on('vendor.changed', 'A', send) },
      })
    ).toEqual([expect.stringContaining('sends to hosts, and the integration declares none')])
    expect(
      problems({
        outbound: { changed: { ...on('vendor.changed', 'A', send), target: 'anywhere' as never } },
      })
    ).toEqual([expect.stringContaining('is not hosts or admin')])
  })

  it('R1 an event the app does not declare is refused when the integrations compose', () => {
    const def = defineIntegration({
      ...base,
      outbound: { changed: on('vendor.nonsense', 'A', send) },
    })
    expect(() => composeIntegrations(unitOf(def))).toThrow(
      /outbound changed follows "vendor.nonsense", an event the app does not declare/
    )
  })

  it("R1 an integration may follow its own declared event or any other unit's", () => {
    const other = defineIntegration({
      ...base,
      id: 'other',
      outbound: { changed: on('vendor.changed', 'A', send) },
    })
    expect(() => composeIntegrations(unitOf(defineIntegration(base), other))).not.toThrow()
  })
})

describe('what an admin can change', () => {
  it("R6 the declaration has no field an admin sets: the webhook is the developer's, the address is the installation's", () => {
    const hook = on('vendor.changed', 'A', send)
    expect(Object.keys(hook).sort()).toEqual(['handler', 'on', 'title'])
    // No `enabled`, `url` or `headers`: the switch lives in `integration_outbound_state`, and the
    // only address is the installation's `baseUrl`, which `target: 'admin'` reuses.
    expect(Object.keys(on('vendor.changed', 'A', send, { target: 'admin' })).sort()).toEqual([
      'handler',
      'on',
      'target',
      'title',
    ])
  })
})
