/**
 * The domain's nav item through the app's real side nav: behind its flag, and behind the domain
 * gate the app's assembly adds — a reader whose session does not list `example-hr` never sees it,
 * a global admin included. Then the nav seams it shows: a section heading and a live count on its
 * item (its account-menu link is the kit's `userMenu`, pinned in kit-ui's `nav-model` test).
 */

import { SideNav } from '@rocketflare/kit-sdk/ui-kit'
import { EXAMPLE_HR_FLAG } from '@rocketflare/shared/example-hr/index'
import { screen, within } from '@testing-library/react'
import { makeSession, makeUser, renderWithProviders, stubFetch } from '@testkit/integration'
import { afterEach, describe, expect, it, vi } from 'vitest'

function show(opts: { features?: string[]; domains?: string[]; globalAdmin?: boolean }) {
  stubFetch()
  renderWithProviders(<SideNav />, {
    session: {
      ...makeSession({
        user: makeUser({ isGlobalAdmin: opts.globalAdmin ?? false }),
        features: opts.features ?? [],
      }),
      ...(opts.domains ? { domains: opts.domains } : {}),
    },
  })
}

const leave = async () => {
  const nav = await screen.findByRole('navigation', { name: 'Main' })
  await within(nav).findByRole('link', { name: /^Home/ })
  return within(nav).queryByRole('link', { name: /^Leave/ })
}

afterEach(() => vi.unstubAllGlobals())

describe("example-hr's nav item", () => {
  it('shows with the flag on, after the kit’s first-group items', async () => {
    show({ features: [EXAMPLE_HR_FLAG] })
    expect(await leave()).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const labels = within(nav)
      .getAllByRole('link')
      .map(a => a.textContent)
    expect(labels.indexOf('Leave')).toBeGreaterThan(labels.indexOf('Search'))
    expect(labels.indexOf('Leave')).toBeLessThan(labels.indexOf('Settings'))
  })

  it('hides with the flag off', async () => {
    show({})
    expect(await leave()).toBeNull()
  })

  it('hides from a reader whose session does not list the domain, a global admin too', async () => {
    show({ features: [EXAMPLE_HR_FLAG], domains: ['example-sales'], globalAdmin: true })
    expect(await leave()).toBeNull()
  })

  it('shows to one whose session lists it', async () => {
    show({ features: [EXAMPLE_HR_FLAG], domains: ['example-hr'] })
    expect(await leave()).toBeInTheDocument()
  })
})

describe("example-hr's nav seams", () => {
  it('puts the Examples heading over the group and a live count of pending requests on Leave', async () => {
    stubFetch({
      '/api/example-hr/leave-requests': (_init: RequestInit | undefined, url: URL) => {
        expect(url.searchParams.get('status')).toBe('pending')
        return { items: [], pagination: { page: 1, pageSize: 1, total: 2, totalPages: 2 } }
      },
    })
    renderWithProviders(<SideNav />, {
      session: makeSession({ features: [EXAMPLE_HR_FLAG] }),
    })
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('heading', { name: 'Examples' })).toBeInTheDocument()
    expect(await within(nav).findByRole('link', { name: /^Leave.*2 items/ })).toBeInTheDocument()
  })
})
