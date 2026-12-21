/**
 * The domain's nav item through the app's real side nav: behind its flag, and behind the domain
 * gate the app's assembly adds — a reader whose session does not list `example-hr` never sees it,
 * a global admin included. Then the nav seams it shows: a section heading and a live count on its
 * item (its account-menu link is the kit's `userMenu`, pinned in kit-ui's `nav-model` test).
 */

import { EXAMPLE_HR_FLAG } from '@rocketflare/kit-examples/example-hr/shared'
import { SideNav } from '@rocketflare/kit-sdk/ui-kit'
import {
  makeSession,
  makeUser,
  renderWithProviders,
  stubFetch,
} from '@rocketflare/kit-testkit/integration'
import { screen, within } from '@testing-library/react'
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
  await within(nav).findAllByRole('link')
  return within(nav).queryByRole('link', { name: /^Leave/ })
}

afterEach(() => vi.unstubAllGlobals())

describe("example-hr's nav item", () => {
  it('shows with the flag on, in its own section above the Organisation group', async () => {
    show({ features: [EXAMPLE_HR_FLAG] })
    const item = await leave()
    expect(item).toBeInTheDocument()
    // Read from the rendered nav, not named: the app orders and labels its own items (`ui/nav.ts`).
    // The group names no anchor, so it lands above the group labelled "Organisation" (the kit's
    // default anchor), or at the end when the app's nav has none.
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING)
    const section = within(nav).getByRole('heading', { name: 'HR' })
    expect(follows(item as Node, section), 'Leave under its HR heading').toBe(true)
    const links = within(nav).getAllByRole('link')
    expect(links.indexOf(item as HTMLElement), 'Leave is not the first item').toBeGreaterThan(0)
    const organisation = within(nav).queryByRole('group', { name: 'Organisation' })
    if (organisation)
      expect(follows(organisation, item as Node), 'Leave above the Organisation group').toBe(true)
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
  it('puts the HR heading over the group and a live count of pending requests on Leave', async () => {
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
    expect(within(nav).getByRole('heading', { name: 'HR' })).toBeInTheDocument()
    expect(await within(nav).findByRole('link', { name: /^Leave.*2 items/ })).toBeInTheDocument()
  })
})
