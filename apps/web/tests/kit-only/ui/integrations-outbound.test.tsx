/**
 * Settings → an integration → "Sends to <Vendor>", a visible section of its card: what the app tells
 * the vendor, one dense line each (title, a switch with On or Off beside it, when it last sent, a
 * plain status), "Recent sends" (the latest few, Show more) with Replay, and the one control an admin
 * has over a declared webhook: its switch.
 */

import { roleThatCan, roleThatCannot } from '@rocketflare/kit-testkit/fixtures/roles'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingsLayout from '@/ui/pages/settings/SettingsLayout'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = Date.now()
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const shop = (baseUrl: string | null = 'https://shop.example.test') => ({
  integration: {
    id: 'shop',
    unit: 'kit:integrations',
    title: 'Shop',
    description: 'Keeps your orders in step.',
    iconUrl: null,
    auth: ['api_key'],
    oauthFlows: [],
    ownership: 'org',
    many: false,
    credentialFields: [{ name: 'token', label: 'Key', secret: true }],
    permissions: [],
    available: true,
    baseUrl: { label: 'Shop address' },
    webhooks: null,
  },
  installation: {
    id: ID(900),
    integrationId: 'shop',
    enabled: true,
    appMode: 'operator',
    hasOwnAppSecret: false,
    ownAppClientId: null,
    ownAppSecretExpiresAt: null,
    externalTenantId: null,
    baseUrl,
    policy: { allowUserConnections: true, extraScopes: [] },
    settings: {},
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    updatedByUserId: null,
  },
  organisationConnections: [],
  myConnections: [],
})

const line = (key: string, over: Record<string, unknown> = {}) => ({
  integrationId: 'shop',
  key,
  title: 'When an order is placed',
  event: 'orders.placed',
  target: 'admin',
  enabled: false,
  consecutiveFailures: 0,
  disabledReason: null,
  disabledAt: null,
  lastSentAt: null,
  lastError: null,
  ...over,
})

const LINES = [
  line('placed', { enabled: true, lastSentAt: ago(5) }),
  line('shipped', {
    title: 'When an order ships',
    enabled: true,
    lastSentAt: ago(60),
    lastError: 'Shop did not answer',
  }),
  line('refunded', {
    title: 'When an order is refunded',
    disabledReason: 'Shop kept refusing the sends',
    disabledAt: ago(30),
  }),
  line('cancelled', { title: 'When an order is cancelled' }),
]

const send = (n: number, over: Record<string, unknown> = {}) => ({
  id: ID(500 + n),
  integrationId: 'shop',
  key: 'placed',
  connectionId: ID(1),
  eventId: ID(600 + n),
  status: 'sent',
  attempts: 1,
  lastStatusCode: 200,
  lastError: null,
  nextRetryAt: null,
  sentAt: ago(n * 10),
  createdAt: ago(n * 10),
  ...over,
})

const page = (items: unknown[], total = items.length) => ({
  items,
  pagination: { page: 1, pageSize: 10, total, totalPages: 1 },
})

function stub(
  extra: Record<string, unknown> = {},
  baseUrl: string | null = 'https://shop.example.test'
) {
  return stubFetch({
    '/api/integrations': { items: [shop(baseUrl)] },
    '/api/integrations/outbound/deliveries': page([
      send(1),
      send(2, { status: 'failed', attempts: 3, lastStatusCode: 503, sentAt: null }),
      send(3, { status: 'pending', attempts: 1, lastStatusCode: null, sentAt: null }),
    ]),
    '/api/integrations/outbound': { items: LINES },
    ...extra,
  })
}

function sessionFor(role: NonNullable<ReturnType<typeof roleThatCan>>) {
  return makeSession({
    tenant: makeTenant({ role }),
    features: ['integrations'],
    permissions: rulesFor(role, false, ['integrations']),
  })
}

const admin = () => roleThatCan('update', 'Integration')
const SKIP = 'no role of this app changes integrations'

async function renderShop(role: NonNullable<ReturnType<typeof roleThatCan>>) {
  renderWithProviders(<SettingsLayout />, {
    route: '/settings?tab=integration-shop',
    session: sessionFor(role),
  })
  await screen.findByRole('heading', { name: 'Shop' })
  return screen.findByRole('region', { name: 'Sends to Shop' })
}

const lineOf = (section: HTMLElement, title: string) =>
  within(section).getByRole('checkbox', { name: title }).closest('li') as HTMLElement

describe('Settings → an integration → Sends to', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R2: each declared send is one line: its title, a switch with On or Off, when it last sent, a plain status', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const section = await renderShop(role)
    const list = within(section).getByRole('list', { name: 'What is sent to Shop' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)

    const placed = lineOf(section, 'When an order is placed')
    expect(within(placed).getByRole('checkbox')).toBeChecked()
    expect(within(placed).getByText('On')).toBeInTheDocument()
    expect(within(placed).getByText(/^Last sent (5 minutes|5m) ago$/)).toBeInTheDocument()
    expect(within(placed).getByText('Working')).toBeInTheDocument()

    const shipped = lineOf(section, 'When an order ships')
    expect(within(shipped).getByText('Failing: Shop did not answer')).toBeInTheDocument()

    const refunded = lineOf(section, 'When an order is refunded')
    expect(within(refunded).getByRole('checkbox')).not.toBeChecked()
    expect(within(refunded).getByText('Off')).toBeInTheDocument()
    expect(within(refunded).getByText('Not sent yet')).toBeInTheDocument()
    expect(
      within(refunded).getByText('Turned off automatically: Shop kept refusing the sends')
    ).toBeInTheDocument()

    // Off by choice: nothing to report, no Turn on again.
    const cancelled = lineOf(section, 'When an order is cancelled')
    expect(within(cancelled).getByText('Off')).toBeInTheDocument()
    expect(within(cancelled).queryByRole('button', { name: 'Turn on again' })).toBeNull()
  })

  it("R2: the address a send goes to is in the card's Technical details, not on its line", async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const section = await renderShop(role)
    expect(section.textContent).not.toContain('https://shop.example.test')
    const card = screen.getByRole('listitem', { name: 'Shop' })
    const technical = within(card).getByRole('region', { name: 'Technical details' })
    await waitFor(() =>
      expect(technical.textContent).toMatch(
        /follows orders\.placed · sends to https:\/\/shop\.example\.test/
      )
    )
  })

  it('R2: the switch calls the route, on and off', async ({ skip }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      'PUT /api/integrations/outbound/shop/cancelled': line('cancelled', { enabled: true }),
      'PUT /api/integrations/outbound/shop/placed': line('placed', { enabled: false }),
    })
    const section = await renderShop(role)
    const put = (key: string) =>
      fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith(`/api/integrations/outbound/shop/${key}`) && init?.method === 'PUT'
      )
    fireEvent.click(within(lineOf(section, 'When an order is cancelled')).getByRole('checkbox'))
    await waitFor(() => expect(put('cancelled')).toBeTruthy())
    expect(JSON.parse(String(put('cancelled')?.[1]?.body))).toEqual({ enabled: true })
    fireEvent.click(within(lineOf(section, 'When an order is placed')).getByRole('checkbox'))
    await waitFor(() => expect(put('placed')).toBeTruthy())
    expect(JSON.parse(String(put('placed')?.[1]?.body))).toEqual({ enabled: false })
  })

  it('R2: a send the kit turned off offers Turn on again, which turns it on', async ({ skip }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      'PUT /api/integrations/outbound/shop/refunded': line('refunded', { enabled: true }),
    })
    const section = await renderShop(role)
    const refunded = lineOf(section, 'When an order is refunded')
    fireEvent.click(within(refunded).getByRole('button', { name: 'Turn on again' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/outbound/shop/refunded') &&
            init?.method === 'PUT' &&
            JSON.parse(String(init.body)).enabled === true
        )
      ).toBe(true)
    )
  })

  it('R2: turning one on with no address entered says Enter the address first and points at the field', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({}, null)
    const section = await renderShop(role)
    fireEvent.click(within(lineOf(section, 'When an order is cancelled')).getByRole('checkbox'))
    expect(await within(section).findByText(/Enter the address first/)).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
    fireEvent.click(within(section).getByRole('button', { name: 'Go to the address' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Shop address'))
  })

  it('R2: Recent sends: when, Sent or Failed with the code, tries, and Replay that asks first', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      [`POST /api/integrations/outbound/deliveries/${ID(502)}/replay`]: send(2, {
        status: 'pending',
      }),
    })
    const section = await renderShop(role)
    const list = await within(section).findByRole('list', { name: 'Recent sends to Shop' })
    const lines = within(list).getAllByRole('listitem')
    expect(lines).toHaveLength(3)
    expect(within(lines[0] as HTMLElement).getByText('Sent')).toBeInTheDocument()
    expect(within(lines[0] as HTMLElement).getByText('1 try')).toBeInTheDocument()
    expect(within(lines[1] as HTMLElement).getByText('Failed (503)')).toBeInTheDocument()
    expect(within(lines[1] as HTMLElement).getByText('3 tries')).toBeInTheDocument()
    // One still on its way offers no Replay.
    expect(within(lines[2] as HTMLElement).getByText('Sending')).toBeInTheDocument()
    expect(within(list).getAllByRole('button', { name: /^Replay/ })).toHaveLength(2)

    fireEvent.click(within(lines[1] as HTMLElement).getByRole('button', { name: /^Replay/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Send this again?')).toBeInTheDocument()
    const posted = () =>
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).endsWith('/replay') && init?.method === 'POST'
      )
    expect(posted()).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replay' }))
    await waitFor(() => expect(posted()).toBe(true))
  })

  it('R2: Recent sends shows the latest five; Show more shows the page, then reads the next ten; Show less folds it', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      '/api/integrations/outbound/deliveries': (_init: unknown, url: URL) =>
        page(
          Array.from({ length: Number(url.searchParams.get('pageSize')) }, (_, i) =>
            send(i + 1)
          ).slice(0, 12),
          12
        ),
    })
    const section = await renderShop(role)
    const rows = () =>
      within(within(section).getByRole('list', { name: 'Recent sends to Shop' })).getAllByRole(
        'listitem'
      )
    const askedNextTen = () =>
      fetchMock.mock.calls.some(([url]) =>
        /\/outbound\/deliveries\?.*pageSize=20$/.test(String(url))
      )
    // The button says how many more it brings: the rest of the page, then the next page's.
    const more = await within(section).findByRole('button', { name: 'Show 5 more recent sends' })
    expect(rows()).toHaveLength(5)
    // The first click shows the rest of the page it has, and asks the server for nothing.
    fireEvent.click(more)
    expect(rows()).toHaveLength(10)
    expect(askedNextTen()).toBe(false)
    // The next reads the next ten; once everything is shown, Show more goes.
    fireEvent.click(within(section).getByRole('button', { name: 'Show 2 more recent sends' }))
    await waitFor(() => expect(askedNextTen()).toBe(true))
    await waitFor(() => expect(rows()).toHaveLength(12))
    expect(
      within(section).queryByRole('button', { name: /^Show \d* ?more recent sends/ })
    ).toBeNull()
    fireEvent.click(within(section).getByRole('button', { name: 'Show less recent sends' }))
    expect(rows()).toHaveLength(5)
  })

  it('R2: a member sees none of it and the routes are not asked', async ({ skip }) => {
    const role = roleThatCannot('update', 'Integration')
    if (!role) return skip('every role of this app changes integrations')
    const fetchMock = stub()
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=integration-shop',
      session: sessionFor(role),
    })
    await screen.findAllByRole('tablist')
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 50)))
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/integrations/outbound'))
    ).toBe(false)
    expect(screen.queryByRole('region', { name: 'Sends to Shop' })).toBeNull()
    expect(screen.queryByText('Recent sends')).toBeNull()
  })

  it('R5: the main lines say nothing a person who is not technical must look up', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const section = await renderShop(role)
    await within(section).findByRole('list', { name: 'Recent sends to Shop' })
    const words = section.textContent ?? ''
    expect(words).toMatch(/Sends to Shop/)
    expect(words).toMatch(/Recent sends/)
    expect(words).not.toMatch(/webhook|payload|endpoint|hmac|digest|signature|\bid\b/i)
    // The ids and the event are in the card's "Technical details", the one place for them.
    const card = screen.getByRole('listitem', { name: 'Shop' })
    expect(within(card).getByRole('region', { name: 'Technical details' }).textContent).toMatch(
      /orders\.placed/
    )
  })

  it('R6: the only control over a send is its switch: no field to edit, add or point it elsewhere', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const section = await renderShop(role)
    await within(section).findByRole('list', { name: 'Recent sends to Shop' })
    // Four lines, four switches, and no other field: no text box, no select, no text area.
    expect(within(section).getAllByRole('checkbox')).toHaveLength(4)
    expect(section.querySelectorAll('input:not([type=checkbox]), select, textarea')).toHaveLength(0)
    expect(section.querySelector('[contenteditable=true]')).toBeNull()
    expect(
      within(section).queryByRole('button', { name: /^(Add|Edit|Delete|Remove|Rename)/ })
    ).toBeNull()
  })
})
