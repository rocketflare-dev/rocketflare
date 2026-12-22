/**
 * Home's "Connect your accounts": a line for each account the reader's agents would use for them
 * that they have not connected (or that stopped working), with the logo, the name, a plain reason
 * and Connect or Reconnect, which starts their OWN connection and brings them back to Home; nothing
 * on the page when none is outstanding; and the count beside My connections in the account menu.
 * It renders the section and the menu by themselves over one cached Home summary, so a plugin an
 * app installs adds nothing to it.
 */
import type { HomeConnectItem } from '@rocketflare/kit-contracts/home'
import { roleThatCan } from '@rocketflare/kit-testkit/fixtures/roles'
import { UserMenu } from '@rocketflare/kit-ui/components/shell/UserMenu'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomeConnections } from '@/ui/pages/home/HomeConnections'
import {
  makeSession,
  makeTenant,
  requestBody,
  rulesFor,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'
import { renderSection, summary } from './helpers/home-summary'

const SERVER = '77777777-7777-4777-8777-777777777777'
const CONNECTION = '88888888-8888-4888-8888-888888888888'
const LOGO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const zed: HomeConnectItem = {
  key: 'zed',
  integrationId: 'zed',
  mcpServerId: null,
  title: 'Zed',
  iconUrl: null,
  status: 'not_connected',
  reason: 'Agents use Zed for you',
  action: 'Connect',
  method: 'oauth2',
  connectionId: null,
}
const fling: HomeConnectItem = {
  key: `mcp:${SERVER}`,
  integrationId: 'mcp',
  mcpServerId: SERVER,
  title: 'Fling',
  iconUrl: LOGO,
  status: 'reconnect_needed',
  reason: 'Reconnect Fling: it stopped accepting your sign-in',
  action: 'Reconnect',
  method: 'oauth2',
  connectionId: CONNECTION,
}
const notes: HomeConnectItem = {
  ...zed,
  key: 'notes',
  integrationId: 'notes',
  title: 'Notes',
  reason: 'Agents use Notes for you',
  method: 'api_key',
}

const part = (...items: HomeConnectItem[]) => ({ items, total: items.length })

/** Words that mean nothing to someone who has never heard of how a sign-in works. */
const JARGON = /oauth|token|scope|webhook|endpoint|tenant|payload|api key|\bmcp\b|server|\bid\b/i

describe('Home: Connect your accounts', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('R6: shows each account with its logo or letter tile, its name, a plain reason and one button, with no jargon', async () => {
    renderSection(<HomeConnections />, summary({ connections: part(zed, fling) }))
    expect(
      await screen.findByRole('heading', { name: 'Connect your accounts' })
    ).toBeInTheDocument()
    const lines = screen.getAllByRole('listitem')
    expect(lines).toHaveLength(2)
    const [first, second] = lines as [HTMLElement, HTMLElement]
    expect(within(first).getByText('Zed')).toBeInTheDocument()
    expect(within(first).getByText('Agents use Zed for you')).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: 'Connect' })).toBeInTheDocument()
    // No logo stored: the letter tile.
    expect(first.querySelector('img')).toBeNull()
    expect(within(first).getByText('Z')).toBeInTheDocument()
    expect(within(second).getByText('Fling')).toBeInTheDocument()
    expect(
      within(second).getByText('Reconnect Fling: it stopped accepting your sign-in')
    ).toBeInTheDocument()
    expect(within(second).getByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
    // The stored logo is shown from its data URL, never fetched from the service.
    expect(second.querySelector('img')?.getAttribute('src')).toBe(LOGO)
    expect(screen.getAllByRole('button')).toHaveLength(2)
    expect(document.body.textContent).not.toMatch(JARGON)
  })

  it('R2: Connect starts the person’s own sign-in and brings them back to Home; Reconnect renews their own connection', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    const data = summary({ connections: part(zed, fling) })
    renderSection(<HomeConnections />, data)
    const fetchMock = stubFetch({
      'GET /api/home/summary': data,
      'POST /api/integrations/zed/connections': {
        kind: 'redirect',
        url: 'https://login.example.test/go',
      },
      [`POST /api/integrations/mcp/servers/${SERVER}/connections`]: {
        kind: 'redirect',
        url: 'https://auth.example.test/go',
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.example.test/go'))
    expect(requestBody(fetchMock, 'POST /api/integrations/zed/connections')).toEqual({
      method: 'oauth2',
      owner: 'user',
      returnTo: '/',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://auth.example.test/go'))
    expect(
      requestBody(fetchMock, `POST /api/integrations/mcp/servers/${SERVER}/connections`)
    ).toEqual({ owner: 'user', connectionId: CONNECTION, returnTo: '/' })
  })

  it('R2: an account that needs a key typed in goes to My connections, where the form is, and the rest is a count', async () => {
    renderSection(<HomeConnections />, summary({ connections: { items: [notes], total: 3 } }))
    expect(await screen.findByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '/my-connections'
    )
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
    expect(screen.getByRole('link', { name: '2 more to connect' })).toHaveAttribute(
      'href',
      '/my-connections'
    )
  })

  it('is not on the page when nothing is outstanding', () => {
    for (const connections of [null, undefined]) {
      const view = renderSection(<HomeConnections />, summary({ connections }))
      expect(screen.queryByText('Connect your accounts')).toBeNull()
      expect(view.container.textContent).toBe('')
      view.unmount()
    }
  })
})

describe('the account menu', () => {
  afterEach(() => vi.unstubAllGlobals())

  function menu(
    connections: ReturnType<typeof part> | null,
    role: NonNullable<ReturnType<typeof roleThatCan>>
  ) {
    const session = makeSession({
      tenant: makeTenant({ role }),
      features: ['integrations'],
      permissions: rulesFor(role, false, ['integrations']),
    })
    return renderSection(<UserMenu />, summary({ connections }), session)
  }
  const open = () => {
    const details = document.querySelector('details') as HTMLDetailsElement
    details.open = true
    fireEvent(details, new Event('toggle'))
  }

  it('R2: My connections carries a count of the accounts still to connect, once the menu is opened', async ({
    skip,
  }) => {
    const role = roleThatCan('manage', 'IntegrationConnection')
    if (!role) return skip('no role of this app manages its own connections')
    menu(part(zed, fling), role)
    open()
    const link = await screen.findByRole('link', { name: /My connections/ })
    expect(within(link).getByRole('status')).toHaveTextContent('2')
    expect(within(link).getByLabelText('2 accounts to connect')).toBeInTheDocument()
  })

  it('R6: shows no count when nothing is outstanding', async ({ skip }) => {
    const role = roleThatCan('manage', 'IntegrationConnection')
    if (!role) return skip('no role of this app manages its own connections')
    menu(null, role)
    open()
    const link = await screen.findByRole('link', { name: /My connections/ })
    expect(within(link).queryByRole('status')).toBeNull()
  })
})
