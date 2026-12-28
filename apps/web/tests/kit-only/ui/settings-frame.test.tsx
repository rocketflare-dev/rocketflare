/**
 * Agents is a section of Settings that keeps its own addresses (`SettingsFrame`). Somebody who may
 * not open Settings still opens a run of theirs, without the settings around it.
 */
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '@/ui/App'
import { makeSession, makeTenant, rulesFor, stubFetch } from '../../ui/helpers/renderWithProviders'

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.pushState({}, '', '/')
})

const WAIT = { timeout: 5000 }

function open(role: 'owner' | 'member', path: string, over: Partial<SessionResponse> = {}) {
  const tenant = makeTenant({ role })
  const session = makeSession({
    tenant,
    tenants: [tenant],
    permissions: rulesFor(role, false, []),
    ...over,
  })
  stubFetch({
    '/auth/session': () => session,
    '/api/agents/interrupts/count': { count: 2 },
    '/api/agents/stats': { items: [] },
    '/api/agents': { items: [] },
  })
  vi.stubGlobal(
    'WebSocket',
    class {
      send() {}
      close() {}
    }
  )
  window.history.pushState({}, '', path)
  render(<App />)
  return userEvent.setup()
}

const sections = () => screen.findByRole('navigation', { name: 'Settings sections' }, WAIT)

describe('Agents inside Settings', () => {
  it.each(['/agents', '/agents/runs'])(
    '%s sits in the settings frame, Agents marked',
    async path => {
      open('owner', path)
      const tab = within(await sections()).getByRole('tab', { name: /^Agents/ })
      expect(tab).toHaveAttribute('aria-selected', 'true')
      const nav = screen.getByRole('navigation', { name: 'Main' })
      expect(within(nav).getByRole('link', { name: /^Settings/ })).toHaveAttribute(
        'aria-current',
        'page'
      )
      expect(await screen.findAllByRole('heading', { level: 1 }, WAIT)).toHaveLength(1)
      expect(window.location.pathname).toBe(path)
    }
  )

  it('choosing Agents opens its address, and another section leaves it', async () => {
    const user = open('owner', '/settings?tab=api-keys')
    await user.click(within(await sections()).getByRole('tab', { name: /^Agents/ }))
    await waitFor(() => expect(window.location.pathname).toBe('/agents'), WAIT)
    await user.click(within(await sections()).getByRole('tab', { name: 'People' }))
    await waitFor(
      () => expect(window.location.pathname + window.location.search).toBe('/settings?tab=people'),
      WAIT
    )
  })

  it('a member opens the page with no settings around it', async () => {
    open('member', '/agents')
    expect(await screen.findByRole('heading', { level: 1, name: 'Agents' }, WAIT)).toBeVisible()
    expect(window.location.pathname).toBe('/agents')
    expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull()
  })
})

describe('Facts in Settings', () => {
  it.each([
    ['off in Admin: hidden', {}, false],
    ['on: shown', { features: ['knowledge-facts'] }, true],
    [
      'turned off by the organisation itself: shown',
      { featuresOptedOut: ['knowledge-facts'] },
      true,
    ],
  ])('%s', async (_case, over, shown) => {
    open('owner', '/settings?tab=people', over)
    const nav = within(await sections())
    expect(nav.queryByRole('tab', { name: 'Facts' }) !== null).toBe(shown)
  })
})
