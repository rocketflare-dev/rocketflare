/**
 * `/select-tenant` offers "Create organisation" only when the session's `canCreateTenant` says the
 * server would allow it — never under IdP-managed tenancy or while access is pending, including
 * through the `?create=1` deep link the org switcher uses.
 */
import * as navigation from '@rocketflare/kit-ui/navigation/navigation'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SelectTenant from '@/ui/pages/SelectTenant'
import {
  makeSession,
  makeTenant,
  renderWithProviders,
  stubFetch,
} from '../../ui/helpers/renderWithProviders'

describe('SelectTenant and creating an organisation', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('offers to create one when the server allows it', () => {
    stubFetch()
    renderWithProviders(<SelectTenant />, { session: makeSession(), route: '/select-tenant' })
    expect(screen.getByRole('button', { name: /Create organisation/ })).toBeInTheDocument()
  })

  it('lists memberships without the create button when the server would refuse it', () => {
    stubFetch()
    renderWithProviders(<SelectTenant />, {
      session: makeSession({ canCreateTenant: false, tenants: [makeTenant()] }),
      route: '/select-tenant',
    })
    expect(screen.getByText('Choose an organisation')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Create organisation/ })).not.toBeInTheDocument()
  })

  it('?create=1 does not open the form when creation is refused', () => {
    stubFetch()
    renderWithProviders(<SelectTenant />, {
      session: makeSession({ canCreateTenant: false, tenant: null, tenants: [] }),
      route: '/select-tenant?create=1',
    })
    expect(screen.queryByLabelText(/Organisation name|Name/)).not.toBeInTheDocument()
    expect(screen.getByText('Ask an administrator to add you to one.')).toBeInTheDocument()
  })
})

describe('SelectTenant with a return path', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ['/auth/native?state=x', '/auth/native?state=x'],
    ['https://evil.test/', null],
  ])('%s: goes to %s once an organisation is chosen', async (returnUrl, target) => {
    const hardNavigate = vi.spyOn(navigation, 'hardNavigate').mockImplementation(() => {})
    const tenant = makeTenant()
    stubFetch({ 'POST /auth/select-tenant': makeSession({ tenant }) })
    renderWithProviders(<SelectTenant />, {
      session: makeSession({ tenant: null, tenants: [tenant] }),
      route: `/select-tenant?${new URLSearchParams({ returnUrl })}`,
    })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(tenant.name) }))
    if (target) {
      await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith(target))
    } else {
      await waitFor(() => expect(navigation.currentPath()).toBe('/'))
      expect(hardNavigate).not.toHaveBeenCalled()
    }
  })
})

describe('SelectTenant when the selected organisation is suspended', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('says so, marks it unselectable and offers the others', () => {
    stubFetch()
    const suspended = makeTenant({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Halted Ltd',
      slug: 'halted',
    })
    const active = makeTenant({
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Running Ltd',
      slug: 'running',
    })
    renderWithProviders(<SelectTenant />, {
      session: makeSession({
        tenant: null,
        tenants: [suspended, active],
        suspendedTenant: suspended,
      }),
      route: '/select-tenant',
    })
    expect(screen.getByRole('alert')).toHaveTextContent(/Halted Ltd is suspended/)
    expect(screen.getByRole('alert')).toHaveTextContent(/Choose another organisation/)
    expect(screen.getByRole('button', { name: /Halted Ltd/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Running Ltd/ })).toBeEnabled()
  })

  it('in single mode shows the notice rather than sending the reader home', () => {
    stubFetch()
    const suspended = makeTenant({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Halted Ltd',
      slug: 'halted',
    })
    renderWithProviders(<SelectTenant />, {
      session: makeSession({
        tenancyMode: 'single',
        tenant: null,
        tenants: [suspended],
        suspendedTenant: suspended,
      }),
      route: '/select-tenant',
    })
    expect(screen.getByRole('alert')).toHaveTextContent(/Halted Ltd is suspended/)
    expect(screen.queryByRole('alert')).not.toHaveTextContent(/Choose another/)
  })
})
