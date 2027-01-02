/**
 * Settings → an integration → "Updates from <Vendor>": what the vendor sent, one dense
 * line each (when, a plain status, what it became), Replay for whoever may change the integration,
 * the address to give the vendor with Copy, and Rotate secret with its once-only answer. The main
 * lines carry no developer words; ids and the vendor's details sit in the card's "Technical details".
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
const ENDPOINT_URL = `https://app.example.test/api/hooks/integrations/e/${ID(700)}`

const calendar = (over: Record<string, unknown> = {}) => ({
  integration: {
    id: 'calendar',
    unit: 'kit:integrations',
    title: 'Calendar',
    description: 'Keeps your calendars up to date.',
    iconUrl: null,
    auth: ['oauth2'],
    oauthFlows: ['auth_code'],
    ownership: 'both',
    many: false,
    credentialFields: [],
    permissions: ['Can read calendars'],
    available: true,
    baseUrl: null,
    webhooks: { mode: 'endpoint', subscribes: true },
  },
  installation: {
    id: ID(900),
    integrationId: 'calendar',
    enabled: true,
    appMode: 'operator',
    hasOwnAppSecret: false,
    ownAppClientId: null,
    ownAppSecretExpiresAt: null,
    externalTenantId: null,
    baseUrl: null,
    policy: { allowUserConnections: true, extraScopes: [] },
    settings: {},
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    updatedByUserId: null,
  },
  organisationConnections: [
    {
      id: ID(1),
      integrationId: 'calendar',
      installationId: ID(900),
      ownerType: 'org',
      ownerUserId: null,
      label: 'Acme workspace',
      externalAccountId: 'acct-77',
      state: 'healthy',
      scopes: [],
      lastProblem: null,
      healthCheckedAt: ago(5),
      lastUsedAt: null,
      credentialExpiresAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      createdByUserId: null,
    },
  ],
  myConnections: [],
  ...over,
})

const delivery = (n: number, over: Record<string, unknown> = {}) => ({
  id: ID(100 + n),
  integrationId: 'calendar',
  connectionId: ID(1),
  endpointId: ID(700),
  deliveryId: `msg_${n}`,
  status: 'processed',
  failureReason: null,
  eventCount: 1,
  receivedAt: ago(n * 10),
  processedAt: ago(n * 10),
  ...over,
})

const page = (items: unknown[], total = items.length) => ({
  items,
  pagination: { page: 1, pageSize: 10, total, totalPages: 1 },
})

const endpoint = (over: Record<string, unknown> = {}) => ({
  id: ID(700),
  integrationId: 'calendar',
  connectionId: ID(1),
  url: ENDPOINT_URL,
  subscriptionId: 'sub-1',
  subscriptionExpiresAt: new Date(NOW + 3 * 86_400_000).toISOString(),
  previousSecretValidUntil: null,
  createdAt: '2026-12-01T00:00:00Z',
  rotatedAt: null,
  ...over,
})

function stub(extra: Record<string, unknown> = {}) {
  return stubFetch({
    '/api/integrations': { items: [calendar()] },
    '/api/integrations/webhooks/deliveries': page([
      delivery(1),
      delivery(2, {
        status: 'failed',
        failureReason: 'Calendar was unreachable. Replay it later.',
      }),
      delivery(3, { eventCount: 0 }),
      delivery(4, { status: 'received', processedAt: null, eventCount: 0 }),
    ]),
    [`/api/integrations/webhooks/deliveries/${ID(101)}`]: {
      ...delivery(1),
      eventIds: [ID(300)],
      runIds: [ID(400)],
    },
    '/api/integrations/webhooks/endpoints': { items: [endpoint()] },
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

/** An administrator: may manage the connection and change the integration (Replay, Rotate). */
const admin = () => roleThatCan('update', 'Integration')

async function renderCalendar(role: NonNullable<ReturnType<typeof roleThatCan>>) {
  renderWithProviders(<SettingsLayout />, {
    route: '/settings?tab=integration-calendar',
    session: sessionFor(role),
  })
  await screen.findByRole('heading', { name: 'Calendar' })
  return screen.findByRole('region', { name: 'Updates from Calendar' })
}

const SKIP = 'no role of this app changes integrations'

describe('Settings → an integration → Updates', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R2: the updates are one line each, newest first: when, a plain status, what it became', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const section = await renderCalendar(role)
    const list = await within(section).findByRole('list', { name: 'Recent updates from Calendar' })
    const lines = within(list).getAllByRole('listitem')
    expect(lines).toHaveLength(4)
    expect(within(lines[0] as HTMLElement).getByText('Done')).toBeInTheDocument()
    expect(
      await within(lines[0] as HTMLElement).findByRole('link', { name: 'Started 1 run' })
    ).toHaveAttribute('href', `/agents/runs/${ID(400)}`)
    expect(
      within(lines[1] as HTMLElement).getByText(
        'Failed: Calendar was unreachable. Replay it later.'
      )
    ).toBeInTheDocument()
    expect(within(lines[2] as HTMLElement).getByText('Done')).toBeInTheDocument()
    expect(within(lines[2] as HTMLElement).getByText('No action')).toBeInTheDocument()
    expect(within(lines[3] as HTMLElement).getByText('Received')).toBeInTheDocument()
    expect(within(lines[3] as HTMLElement).getByText('Working on it')).toBeInTheDocument()
    // A received one is being worked on: no Replay beside it, one beside each finished one.
    expect(within(list).getAllByRole('button', { name: /^Replay/ })).toHaveLength(3)
  })

  it('R2: Replay asks first, then runs that update again', async ({ skip }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      [`POST /api/integrations/webhooks/deliveries/${ID(102)}/replay`]: delivery(2, {
        status: 'received',
        failureReason: null,
      }),
    })
    const section = await renderCalendar(role)
    const list = await within(section).findByRole('list', { name: 'Recent updates from Calendar' })
    const failed = within(list).getAllByRole('listitem')[1] as HTMLElement
    fireEvent.click(within(failed).getByRole('button', { name: /^Replay/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Run this update again?')).toBeInTheDocument()
    const posted = () =>
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).endsWith('/replay') && init?.method === 'POST'
      )
    expect(posted()).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replay' }))
    await waitFor(() => expect(posted()).toBe(true))
  })

  it('R2: a member sees no Replay', async ({ skip }) => {
    const role = roleThatCannot('update', 'Integration')
    if (!role) return skip('every role of this app changes integrations')
    const fetchMock = stub()
    renderWithProviders(<SettingsLayout />, {
      route: '/settings?tab=integration-calendar',
      session: sessionFor(role),
    })
    // Let the settings load (the member may not even be offered the integration): whatever shows,
    // nothing offers Replay or a new secret, and the list of updates is not even asked for.
    await screen.findAllByRole('tablist')
    await act(() => new Promise<void>(resolve => setTimeout(resolve, 50)))
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/webhooks/deliveries'))).toBe(
      false
    )
    expect(screen.queryByRole('button', { name: /^Replay/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Rotate secret' })).toBeNull()
  })

  it('R2: Copy puts the address in the clipboard', async ({ skip }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    stub()
    const section = await renderCalendar(role)
    expect(await within(section).findByText(ENDPOINT_URL)).toBeInTheDocument()
    fireEvent.click(within(section).getByRole('button', { name: 'Copy the address for Calendar' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ENDPOINT_URL))
    expect(await within(section).findByText('Copied')).toBeInTheDocument()
  })

  it('R2: Rotate secret asks first and explains the overlap, then shows a new secret once', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      [`POST /api/integrations/webhooks/endpoints/${ID(700)}/rotate`]: {
        endpoint: endpoint({ rotatedAt: ago(0) }),
        secret: 'whsec_brandnew',
      },
    })
    const section = await renderCalendar(role)
    fireEvent.click(await within(section).findByRole('button', { name: 'Rotate secret' }))
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(/The old secret keeps working for 24 hours/)
    ).toBeInTheDocument()
    const rotated = () =>
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).endsWith('/rotate') && init?.method === 'POST'
      )
    expect(rotated()).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotate secret' }))
    expect(await within(section).findByText('whsec_brandnew')).toBeInTheDocument()
    expect(within(section).getByText(/You won't see this again/)).toBeInTheDocument()
    expect(within(section).getByRole('button', { name: 'Copy the new secret' })).toBeInTheDocument()
    // Done puts it away for good: it is in no list the screen can read again.
    fireEvent.click(within(section).getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('whsec_brandnew')).toBeNull()
    expect(document.body.textContent).not.toContain('whsec_brandnew')
  })

  it('R2: the state of the updates is said in plain words, with the fix when they are off', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const on = await renderCalendar(role)
    expect(await within(on).findByText('Updates on, renews automatically')).toBeInTheDocument()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
    stub({
      '/api/integrations/webhooks/endpoints': {
        items: [endpoint({ subscriptionId: null, subscriptionExpiresAt: null })],
      },
    })
    const off = await renderCalendar(role)
    expect(
      await within(off).findByText(/^Not sending updates yet\. Use Test connection/)
    ).toBeInTheDocument()
  })

  it('R2: Show more reads the next ten and goes once everything is shown', async ({ skip }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    const fetchMock = stub({
      '/api/integrations/webhooks/deliveries': (_init: unknown, url: URL) =>
        page(
          Array.from({ length: Number(url.searchParams.get('pageSize')) }, (_, i) =>
            delivery(i + 1, { eventCount: 0 })
          ).slice(0, 12),
          12
        ),
    })
    const section = await renderCalendar(role)
    const name = /^Show \d* ?more recent updates/
    // The first click shows the rest of the page it has; the next reads the next ten (two are left).
    fireEvent.click(
      await within(section).findByRole('button', { name: 'Show 5 more recent updates' })
    )
    fireEvent.click(within(section).getByRole('button', { name: 'Show 2 more recent updates' }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('pageSize=20'))).toBe(true)
    )
    await waitFor(() => expect(within(section).queryByRole('button', { name })).toBeNull())
  })

  it('R5: the main lines say nothing a person who is not technical must look up', async ({
    skip,
  }) => {
    const role = admin()
    if (!role) return skip(SKIP)
    stub()
    const section = await renderCalendar(role)
    await within(section).findByRole('list', { name: 'Recent updates from Calendar' })
    await within(section).findByText('Updates on, renews automatically')
    const words = section.textContent ?? ''
    expect(words).toMatch(/Updates from Calendar/)
    expect(words).not.toMatch(/webhook|endpoint|payload|hmac|signature|subscription|\bid\b/i)
    // Ids and the vendor's own details are in the card's "Technical details", the one place for them.
    const card = screen.getByRole('listitem', { name: 'Calendar' })
    expect(within(card).getByRole('region', { name: 'Technical details' }).textContent).toMatch(
      /msg_1/
    )
  })
})
