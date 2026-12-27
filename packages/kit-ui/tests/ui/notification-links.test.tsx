/**
 * A unit's `notificationLinks`: where a notification of one of its own types goes when clicked.
 * `notificationLink(n, links)` reads the units' map first and falls back to the kit's switch;
 * `useNotificationLink()` (the bell and `/notifications`) passes every unit's map; `createKitUi`
 * refuses a key outside the unit's namespace. With no unit links the kit's answers are today's.
 */
import { renderWithProviders, testKitUi } from '@rocketflare/kit-testkit/integration'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createKitUi, type KitUiUnit, NavSourceError } from '../../src/kit-ui'
import {
  type NotificationLinks,
  notificationLink,
  useNotificationLink,
} from '../../src/navigation/notificationLink'

const RUN = '11111111-1111-4111-8111-111111111111'
const INVOICE = '22222222-2222-4222-8222-222222222222'

const billing: NotificationLinks = {
  'billing.invoice_due': data =>
    typeof data.invoiceId === 'string' ? `/billing/invoices/${data.invoiceId}` : null,
  'billing.offsite': () => 'https://example.com/phish',
  'billing.protocol_relative': () => '//example.com/phish',
  'billing.backslash': () => '/\\example.com',
}

const unit = (id: string, links?: NotificationLinks): KitUiUnit => ({
  id,
  shared: { id },
  routes: [],
  ...(links && { notificationLinks: links }),
})

describe('notificationLink', () => {
  it("answers the kit's own types as before, with or without unit links", () => {
    const awaiting = { type: 'agent_run_awaiting_input', data: { runId: RUN } }
    expect(notificationLink(awaiting)).toBe(`/agents/runs/${RUN}`)
    expect(notificationLink(awaiting, billing)).toBe(`/agents/runs/${RUN}`)
    expect(notificationLink({ type: 'agent_run_awaiting_input', data: { runId: 'x' } })).toBeNull()
    expect(notificationLink({ type: 'access_request_decided', data: {} }, billing)).toBeNull()
    expect(
      notificationLink({ type: 'billing.invoice_due', data: { invoiceId: INVOICE } })
    ).toBeNull()
  })

  it('opens where the agent says its question is answered, and the run page for anything off the site', () => {
    const awaiting = (link: unknown) =>
      notificationLink({ type: 'agent_run_awaiting_input', data: { runId: RUN, link } })
    expect(awaiting('/channels/1?thread=2')).toBe('/channels/1?thread=2')
    for (const link of ['//example.com', 'https://example.com', '/\\example.com', 7, null])
      expect(awaiting(link)).toBe(`/agents/runs/${RUN}`)
  })

  it("answers a unit's own type from its map", () => {
    expect(
      notificationLink({ type: 'billing.invoice_due', data: { invoiceId: INVOICE } }, billing)
    ).toBe(`/billing/invoices/${INVOICE}`)
    expect(notificationLink({ type: 'billing.invoice_due', data: {} }, billing)).toBeNull()
  })

  it('never links off the site: a URL, a protocol-relative or a backslashed path reads as none', () => {
    for (const type of ['billing.offsite', 'billing.protocol_relative', 'billing.backslash']) {
      expect(notificationLink({ type, data: {} }, billing)).toBeNull()
    }
  })

  it('never links off the site through a character a browser strips or folds', () => {
    // Browsers drop tab, CR and LF while parsing a URL and read a backslash as `/`, so each of these
    // navigates to `https://evil.com/` although its second character is not `/`.
    for (const path of [
      '/\t/evil.com',
      '/\n/evil.com',
      '/\r\\evil.com',
      '/./\t/evil.com',
      '/\t\\evil.com',
      '/a/\u0000b',
      '/a\u007f',
      '/a\\b',
    ]) {
      expect(
        notificationLink({ type: 'billing.any', data: {} }, { 'billing.any': () => path })
      ).toBeNull()
    }
  })

  it('keeps a same-origin path, an encoded slash included', () => {
    for (const path of ['/billing', '/a/b?c=d#e', '/%2F%2Fevil.com', '/ /x']) {
      expect(
        notificationLink({ type: 'billing.any', data: {} }, { 'billing.any': () => path })
      ).toBe(path)
    }
  })

  it('reads only own keys of the map, never its prototype', () => {
    expect(notificationLink({ type: 'toString', data: {} }, billing)).toBeNull()
  })
})

describe('createKitUi and notificationLinks', () => {
  it("merges every unit's map", () => {
    const kitUi = createKitUi({
      ...testKitUiInput(),
      units: [unit('billing', billing), unit('crm', { 'crm.lead_assigned': () => '/crm/leads' })],
    })
    expect(Object.keys(kitUi.notificationLinks).sort()).toEqual([
      'billing.backslash',
      'billing.invoice_due',
      'billing.offsite',
      'billing.protocol_relative',
      'crm.lead_assigned',
    ])
  })

  it("refuses a unit linking a type outside its namespace: the kit's or another unit's", () => {
    for (const type of ['agent_run_awaiting_input', 'crm.lead_assigned', 'billing', 'billing.']) {
      expect(() =>
        createKitUi({ ...testKitUiInput(), units: [unit('billing', { [type]: () => '/x' })] })
      ).toThrow(NavSourceError)
    }
  })

  it('is empty with no unit links', () => {
    expect(testKitUi().notificationLinks).toEqual({})
  })
})

function LinkProbe({ type, data }: { type: string; data: Record<string, unknown> }) {
  const link = useNotificationLink()
  return <span>{link({ type, data }) ?? 'none'}</span>
}

describe('useNotificationLink', () => {
  it("links a unit's type through the mounted assembly, and the kit's types as before", () => {
    const kitUi = createKitUi({ ...testKitUiInput(), units: [unit('billing', billing)] })
    renderWithProviders(
      <>
        <LinkProbe type="billing.invoice_due" data={{ invoiceId: INVOICE }} />
        <LinkProbe type="agent_run_awaiting_input" data={{ runId: RUN }} />
        <LinkProbe type="crm.lead_assigned" data={{}} />
      </>,
      { kitUi }
    )
    expect(screen.getByText(`/billing/invoices/${INVOICE}`)).toBeInTheDocument()
    expect(screen.getByText(`/agents/runs/${RUN}`)).toBeInTheDocument()
    expect(screen.getByText('none')).toBeInTheDocument()
  })
})

/** `testKitUi`'s input, for a `createKitUi` call of the test's own. */
function testKitUiInput() {
  const fixture = testKitUi()
  return {
    nav: fixture.appNav,
    quickLinks: fixture.quickLinks,
    settings: fixture.settings,
    contracts: fixture.contracts,
  }
}
